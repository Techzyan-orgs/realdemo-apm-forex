"use client";
/**
 * KYC form shared by /checkout/kyc (customer), the re-upload page (customer re-submission)
 * and the admin KYC page (staff-entry mode). Requiredness is computed live from
 * src/lib/compliance.ts via src/lib/kycValidation.ts, and re-checked on the server.
 */
import { AlertCircle, Info, Loader2 } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { Button } from "@/components/ui/Button";
import { Field, Input, NativeSelect } from "@/components/ui/Field";
import { StorePhones } from "@/components/ui/StorePhones";
import { COMPLIANCE } from "@/config/compliance";
import { COUNTRIES } from "@/data/countries";
import { cashPayoutAllowed, cashPayoutLimitUsd, DOCUMENTS, istDateKey, maxFilesFor, residencyFromLabel, type DocumentCode } from "@/lib/compliance";
import { amountLines, type PaidMoney } from "@/lib/amountLines";
import { addressColumns, addressFields, sameAddress, type StoredAddress } from "@/lib/deliveryAddress";
import { cn } from "@/lib/format";
import type { MaskedOnFile } from "@/lib/kycPrefill";
import { requiredDocsFor, requiredFieldsFor, validateKyc, validateSkip, type KycValues } from "@/lib/kycValidation";
import { matchesMask, OTHER_TRAVELLER_DOC } from "@/lib/identity";
import { emptyPersonal, fillPersonal, formIdentity, numberBox, PERSONAL, sentValues } from "@/lib/kycFormState";
import { isKycName } from "@/lib/payIdentity";
import { addressProofIsOld, isTripDoc, passportKey, tripAllows, uploadAgainReason, type Changed, type SavedDetails } from "@/lib/savedRules";
import { SITE } from "@/lib/site";
import { GENDERS, RESIDENTIAL_STATUSES, SOURCES_OF_FUNDS, VISA_STATUSES } from "@/lib/schemas";
import { AmountLines } from "./AmountLines";
import { DocumentTile } from "./DocumentTile";
import { FormA2Declaration } from "./FormA2Declaration";
import { SavedDetailsBox } from "./SavedDetailsBox";
import { MAX_TOTAL_UPLOAD_BYTES } from "@/lib/prepareImage";

export type StoreOpt = { id: string; name: string; address: string };
export type KycFormOrder = {
  side: "BUY" | "SELL";
  purpose: string;
  destinationCountry: string | null;
  /** E.164 or 10 digits */
  mobile: string;
  fulfilment: "COURIER" | "STORE_PICKUP";
  grossInr: number;
  usdEquivalent: number;
  totalInr?: number;
  /** set once the order is paid: the form then shows what was paid, not an amount payable */
  paid?: PaidMoney | null;
  travelDate?: string | null;
  /** given at payment; staff entry shows them once its route returns them */
  returnDate?: string | null;
  ticketNumber?: string | null;
  /** delivery address on file; staff entry shows it once its route returns it */
  address?: StoredAddress | null;
  storeId?: string | null;
  pickupDate?: string | null;
};
export type SubmitResult = { ok: true } | { ok: false; message: string; fields?: Record<string, string>; ruleId?: string; code?: string };
/** null = the customer closed the OTP dialog */
export type UnlockResult = { ok: true; details: SavedDetails | null } | { ok: false; message: string } | null;
export type KycFormMode = "checkout" | "resubmit" | "staff";

const SORTED_COUNTRIES = [...COUNTRIES].sort((a, b) => a.name.localeCompare(b.name));
const DAY = 86400000;
const addDays = (key: string, n: number) => new Date(Date.parse(`${key}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const tenDigits = (m: string) => m.replace(/^\+91/, "");

const passportOf = (v: Partial<KycValues>) => ({ issued: v.passport_issue_date, expires: v.passport_expiry_date, place: v.passport_place_of_issue, born: v.date_of_birth });

const SECTION = "rounded-[20px] border border-line bg-surface p-5 sm:p-6";
const H2 = "font-display text-lg font-semibold text-ink";

export function KycForm({
  mode,
  order,
  stores,
  existingDocs = [],
  initialValues,
  onValuesChange,
  submit,
  skipRef,
  onFile = {},
  panLocked = false,
  panFromSaved = false,
  own = null,
  addressLocked = false,
  unlockSaved,
}: {
  mode: KycFormMode;
  order: KycFormOrder;
  stores: StoreOpt[];
  /** types on file, one entry per file */
  existingDocs?: string[];
  initialValues?: Partial<KycValues>;
  /** `untouched`: fields still exactly as filled in from saved details */
  onValuesChange?: (v: KycValues, untouched: string[]) => void;
  submit: (fd: FormData, kind: "FULL" | "SKIP") => Promise<SubmitResult>;
  /** checkout: lets the page banner trigger "Skip and place order"; `from` gets focus back if no order is placed */
  skipRef?: React.RefObject<((from: HTMLElement) => void) | null>;
  /** masked stored numbers: shown read-only with "Change", and kept when nothing else is typed */
  onFile?: MaskedOnFile;
  /** no "Change" for the PAN */
  panLocked?: boolean;
  /** that PAN was a saved one, used at payment: a KYC for another name needs its own */
  panFromSaved?: boolean;
  /** a KYC that was sent before and rejected: whose it is, and which of its documents came from an earlier order */
  own?: { name: string; reusedDocs: string[] } | null;
  /** the order is on its way to this address */
  addressLocked?: boolean;
  /** returning customers: verifies the mobile number, then loads the saved details; absent = not offered */
  unlockSaved?: () => Promise<UnlockResult>;
}) {
  const staff = mode === "staff";
  const today = istDateKey(new Date());
  const { register, control, setValue, setFocus, getValues } = useForm<KycValues>({
    defaultValues: {
      nationality: "Indian",
      residential_status: "Resident Indian",
      mobile: tenDigits(order.mobile),
      destination_country: order.destinationCountry ?? "",
      travel_date: order.travelDate ?? "",
      return_date: order.returnDate ?? "",
      ticket_pnr_or_number: order.ticketNumber ?? "",
      store_id: order.storeId ?? (stores.length === 1 ? stores[0].id : ""),
      pickup_date: order.pickupDate ?? "",
      prior_lrs_inr: "0",
      ...(order.address ? addressFields(order.address) : {}),
      ...initialValues,
    },
  });
  const values = useWatch({ control }) as KycValues;
  const [files, setFiles] = useState<Partial<Record<DocumentCode, File[]>>>({});
  const [attempt, setAttempt] = useState<"none" | "full" | "skip">("none");
  const [serverErr, setServerErr] = useState<{ message: string; fields: Record<string, string> } | null>(null);
  const [busy, setBusy] = useState<"FULL" | "SKIP" | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const submitBtn = useRef<HTMLButtonElement>(null);

  const ctx = useMemo(
    () => ({ side: order.side, fulfilment: order.fulfilment, purpose: order.purpose, grossInr: order.grossInr, usdEquivalent: order.usdEquivalent }),
    [order.side, order.fulfilment, order.purpose, order.grossInr, order.usdEquivalent],
  );
  const [saved, setSaved] = useState<SavedDetails | null>(null);
  /** saved documents the customer does not want to use */
  const [dropped, setDropped] = useState<DocumentCode[]>([]);
  const [panReleased, setPanReleased] = useState(false);
  // whose KYC is this? src/lib/kycFormState.ts, with the same rules as the server (src/lib/identity.ts)
  const { savedOther, again, ownMasks, masks, wantOut } = formIdentity({ values, saved, onFile, own, panFromSaved, panReleased });
  const ownOther = again === "OTHER";
  /** the PAN is asked first, whether or not the KYC follows now */
  const placesOrder = mode === "checkout";
  const kycOptions = { staff, placesOrder, onFile: Object.keys(masks), bookedPickupDate: order.pickupDate };
  const [changing, setChanging] = useState<Partial<Record<keyof MaskedOnFile, boolean>>>({});
  const buy = order.side === "BUY";
  const courier = order.fulfilment === "COURIER";
  const store = order.fulfilment === "STORE_PICKUP";
  const required = requiredFieldsFor(values, ctx);
  if (placesOrder) required.add("pan");
  for (const k of Object.keys(masks)) required.delete(k); // empty keeps the one on file
  const reqDocs = requiredDocsFor(values, ctx);
  /** personal details on this form that came from a stored KYC, and not from the customer's typing */
  const base: Partial<KycValues> | null = saved ? saved.values : own ? (initialValues ?? {}) : null;
  const numberChanged = (k: keyof MaskedOnFile, mask: string | undefined) => !!values[k]?.trim() && !matchesMask(values[k], mask);
  const changed: Changed | null = base && {
    name: savedOther || ownOther,
    passport: !!saved?.passportExpired || numberChanged("passport_number", (saved?.masks ?? onFile).passport_number) || passportKey(passportOf(values)) !== passportKey(passportOf(base)),
    pan: numberChanged("pan", (saved?.masks ?? onFile).pan),
    address: !sameAddress(addressColumns(values), addressColumns(base)),
  };
  const trip = { destination: values.destination_country || null, date: values.travel_date || null };
  const savedDocs = (saved?.docs ?? []).filter((d) => tripAllows(d, trip));
  /** documents of the rejected KYC that do not count any more (the server decides the same way) */
  const staleReason = (code: DocumentCode): string | null => {
    if (!own || !changed || !existingDocs.includes(code)) return null;
    if (ownOther) return OTHER_TRAVELLER_DOC;
    if (!own.reusedDocs.includes(code)) return null;
    const newTrip = isTripDoc(code) && (values.travel_date !== base?.travel_date || values.destination_country !== base?.destination_country);
    return uploadAgainReason(code, changed) ?? (newTrip ? "Please upload this again: it was for another trip." : null);
  };
  const onFileNow = existingDocs.filter((t) => !staleReason(t as DocumentCode));
  const againReason = (code: DocumentCode) => (changed && savedDocs.some((d) => d.type === code) ? uploadAgainReason(code, changed) : staleReason(code));
  /** stored documents this form will use: still valid, wanted, and no new file for them */
  const reused = savedDocs.filter((d) => (!isTripDoc(d.type) || reqDocs.includes(d.type)) && !againReason(d.type) && !dropped.includes(d.type) && !existingDocs.includes(d.type));
  const reusedNow = reused.filter((d) => !files[d.type]?.length).map((d) => d.type);
  const present = new Set<string>([...onFileNow, ...reusedNow, ...Object.keys(files).filter((k) => files[k as DocumentCode]?.length)]);

  const optionalDocs: DocumentCode[] = ["PASSPORT_FRONT", "PASSPORT_BACK", "PAN_CARD", "ADDRESS_PROOF", "OTHER"];
  const docsToShow = DOCUMENTS.filter((d) => reqDocs.includes(d.code) || optionalDocs.includes(d.code) || reused.some((x) => x.type === d.code));
  const live = attempt === "full" ? validateKyc(values, ctx, present, kycOptions) : null;
  const skipErr = attempt === "skip" ? validateSkip(values, ctx) : null;
  const fieldErr: Record<string, string> = { ...(serverErr?.fields ?? {}), ...(live?.fields ?? {}), ...(skipErr ?? {}) };
  const docErr = (code: string) => (live?.docs as Record<string, string> | undefined)?.[code] ?? serverErr?.fields[`doc.${code}`];

  /** which of those personal details were filled in for the customer; starts with what a rejected KYC brought */
  const filled = useRef<ReadonlySet<string>>(new Set(own ? PERSONAL.filter((k) => initialValues?.[k]) : []));
  const valuesKey = JSON.stringify(values);
  useEffect(() => {
    const v = JSON.parse(valuesKey) as KycValues;
    onValuesChange?.(v, saved ? [...filled.current].filter((k) => v[k as keyof KycValues] === saved.values[k as keyof KycValues]) : []);
  }, [valuesKey, onValuesChange, saved]);

  const residency = residencyFromLabel(values.residential_status);
  const cashOk = cashPayoutAllowed(order.usdEquivalent, residency);
  useEffect(() => {
    if (!buy && values.payout_mode === "CASH_PAYOUT" && !cashOk) setValue("payout_mode", "");
  }, [buy, cashOk, values.payout_mode, setValue]);

  const focusFirstError = (keys: string[]) => {
    const order = [...(formRef.current?.querySelectorAll<HTMLElement>("[name],[data-testid^='doc-input-']") ?? [])];
    const el = order.find((e) => keys.includes(e.getAttribute("name") ?? "") || keys.includes(`doc.${(e.dataset.testid ?? "").replace("doc-input-", "")}`));
    if (el) {
      el.closest("[data-field],[data-testid^='doc-']")?.scrollIntoView({ behavior: "smooth", block: "center" });
      el.focus({ preventScroll: true });
    }
  };

  const clean = (v: KycValues) =>
    Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined && x !== "" && x !== null)) as KycValues;

  /** only what is on the page: a file picked for a tile that has gone since is not sent */
  const shownFiles = () => docsToShow.flatMap((d): [DocumentCode, File[]][] => (files[d.code]?.length ? [[d.code, files[d.code]!]] : []));

  const run = async (kind: "FULL" | "SKIP", from: HTMLElement | null) => {
    setServerErr(null);
    const v = { ...values, mobile: values.mobile ? `+91${tenDigits(values.mobile)}` : undefined };
    if (kind === "FULL") {
      setAttempt("full");
      const e = validateKyc(values, ctx, present, kycOptions);
      const keys = [...Object.keys(e.fields), ...Object.keys(e.docs).map((d) => `doc.${d}`)];
      if (keys.length) return setTimeout(() => focusFirstError(keys), 0);
    } else {
      setAttempt("skip");
      const e = validateSkip(values, ctx);
      // "Skip" sends no saved details, so a masked PAN has to be typed: open its box
      if (e.pan && masks.pan) setChanging((c) => ({ ...c, pan: true }));
      if (Object.keys(e).length) return setTimeout(() => focusFirstError(Object.keys(e)), 0);
    }
    if (kind === "FULL") {
      const total = shownFiles().flatMap(([, list]) => list).reduce((n, f) => n + f.size, 0);
      if (total > MAX_TOTAL_UPLOAD_BYTES)
        return setServerErr({
          message: `Your documents add up to ${(total / 1048576).toFixed(1)} MB; the limit is 4 MB in total. Please remove pages that are not needed.`,
          fields: {},
        });
    }
    const fd = new FormData();
    if (kind === "FULL") {
      fd.set("kyc", JSON.stringify(clean(sentValues(v as KycValues))));
      if (saved && !savedOther) fd.set("saved", JSON.stringify({ version: saved.version, reuse: reusedNow }));
      for (const [code, list] of shownFiles()) for (const f of list) fd.append(`doc_${code}`, f, f.name);
    } else {
      fd.set(
        "kyc",
        JSON.stringify(clean({ pan: v.pan?.trim().toUpperCase(), store_id: v.store_id, pickup_date: v.pickup_date, destination_country: v.destination_country })),
      );
    }
    setBusy(kind);
    try {
      const r = await submit(fd, kind);
      if (!r.ok) {
        setServerErr({ message: r.message, fields: r.fields ?? {} });
        if (r.code === "SAVED_CHANGED") clearSaved();
        if (r.code === "PAN_OTHER_NAME") setPanReleased(true);
        if (r.code === "PAN_ON_FILE") {
          setPanReleased(false); // back to the locked one, so nothing else may stay in the box
          setValue("pan", "");
        }
        // after the re-render: the button is enabled again and the OTP dialog is gone
        setTimeout(() => (r.fields ? focusFirstError(Object.keys(r.fields)) : from?.focus()), 0);
      }
    } finally {
      setBusy(null);
    }
  };

  useEffect(() => {
    if (skipRef) skipRef.current = (from) => void run("SKIP", from);
  });

  const put = (set: Partial<KycValues>) => {
    for (const [k, v] of Object.entries(set)) setValue(k as keyof KycValues, v as never);
  };
  const fillFrom = (d: Partial<KycValues>) => {
    const set = fillPersonal(getValues(), d);
    put(set);
    filled.current = new Set(Object.keys(set));
  };
  const takeOut = (d: Partial<KycValues>) => {
    put(emptyPersonal(getValues(), d, filled.current, addressLocked));
    filled.current = new Set();
  };
  /** are the stored personal details out of the form at the moment? */
  const out = useRef(false);
  const applySaved = (d: SavedDetails) => {
    const name = getValues().full_name;
    // another name is already typed: this form is for somebody else, so fill in nothing
    out.current = !!name && !isKycName(name, d.values.full_name);
    if (!out.current) fillFrom(d.values);
    setDropped([]);
    setServerErr(null);
    setSaved(d);
  };
  const clearSaved = () => {
    if (saved) {
      if (isKycName(getValues().full_name ?? "", saved.values.full_name) && filled.current.has("full_name")) setValue("full_name", "");
      takeOut(saved.values);
    }
    setChanging({});
    setDropped([]);
    setSaved(null);
  };
  // another person now, or the same one again: take the stored details out, or put them back
  useEffect(() => {
    if (!base || wantOut === null || wantOut === out.current) return;
    out.current = wantOut;
    if (wantOut) takeOut(base);
    else fillFrom(base);
  });

  /* ---------- small render helpers ---------- */
  const text = (name: keyof KycValues & string, label: string, opts: { type?: string; hint?: React.ReactNode; placeholder?: string; upper?: boolean; inputMode?: "numeric" | "text" | "email"; min?: string; max?: string; autoComplete?: string; readOnly?: boolean; className?: string } = {}) => (
    <Field label={label} required={required.has(name)} optional={!required.has(name)} error={fieldErr[name]} hint={opts.hint} className={opts.className}>
      {({ id, describedBy, invalid }) => (
        <div data-field={name}>
          <Input
            id={id}
            type={opts.type ?? "text"}
            aria-describedby={describedBy}
            aria-invalid={invalid}
            placeholder={opts.placeholder}
            inputMode={opts.inputMode}
            min={opts.min}
            max={opts.max}
            autoComplete={opts.autoComplete ?? "off"}
            readOnly={opts.readOnly}
            className={cn(opts.upper && "uppercase", opts.readOnly && "bg-bg text-ink-muted")}
            {...register(name, opts.upper ? { setValueAs: (x: string) => (typeof x === "string" ? x.toUpperCase() : x) } : undefined)}
          />
        </div>
      )}
    </Field>
  );
  /** A number that may be on file: masked and read-only, with "Change" unless `lockedHint` is given. */
  const stored = (name: keyof MaskedOnFile, label: string, opts: Parameters<typeof text>[2], lockedHint?: string) => {
    const mask = masks[name];
    if (!mask) return text(name, label, opts);
    const id = name.replace(/_/g, "-");
    const toggle = (open: boolean) => {
      setValue(name, "");
      setServerErr((e) => (e ? { ...e, fields: Object.fromEntries(Object.entries(e.fields).filter(([k]) => k !== name)) } : e));
      setChanging((c) => ({ ...c, [name]: open }));
    };
    // a number typed earlier stays on the page (with the way back), also when a mask becomes available again
    if (numberBox(values[name], mask, changing[name]) === "TYPE_OR_KEEP")
      return (
        <div>
          {text(name, `New ${label === "PAN" ? label : label.toLowerCase()}`, { ...opts, hint: `Leave empty to keep ${mask}.` })}
          <button type="button" className="mt-1 text-xs font-medium text-accent underline underline-offset-2" onClick={() => toggle(false)} data-testid={`kyc-${id}-keep`}>
            Keep {mask}
          </button>
        </div>
      );
    return (
      // keyed: the masked box and the one for typing are different inputs
      <Field key={`${id}-on-file`} label={label} error={fieldErr[name]} hint={lockedHint ?? (ownMasks[name] ? "On file. It stays as it is unless you change it." : "From your saved details. It stays as it is unless you change it.")}>
        {({ id: inputId, describedBy, invalid }) => (
          <div className="flex gap-2" data-field={name}>
            {/* named so that a server error can bring the customer here; the value is only the mask and is never submitted */}
            <Input id={inputId} name={name} aria-describedby={describedBy} aria-invalid={invalid} value={mask} readOnly className="bg-bg tracking-wide text-ink-muted" data-testid={`kyc-${id}-on-file`} />
            {!lockedHint && (
              <Button
                variant="secondary"
                onClick={() => {
                  toggle(true);
                  setTimeout(() => setFocus(name), 0);
                }}
                aria-label={`Change ${label}`}
                data-testid={`kyc-${id}-change`}
              >
                Change
              </Button>
            )}
          </div>
        )}
      </Field>
    );
  };
  const select = (name: keyof KycValues & string, label: string, options: readonly string[] | { v: string; l: string }[], opts: { hint?: React.ReactNode; className?: string; placeholder?: string } = {}) => (
    <Field label={label} required={required.has(name)} optional={!required.has(name)} error={fieldErr[name]} hint={opts.hint} className={opts.className}>
      {({ id, describedBy, invalid }) => (
        <div data-field={name}>
          <NativeSelect id={id} aria-describedby={describedBy} aria-invalid={invalid} {...register(name)}>
            <option value="">{opts.placeholder ?? "Select"}</option>
            {options.map((o) => (typeof o === "string" ? <option key={o} value={o}>{o}</option> : <option key={o.v} value={o.v}>{o.l}</option>))}
          </NativeSelect>
        </div>
      )}
    </Field>
  );
  const check = (name: "lrs_declaration" | "self_use" | "privacy_consent" | "address_differs_from_passport" | "funded_by_education_loan", label: React.ReactNode, isRequired: boolean) => (
    <div data-field={name}>
      <label className="flex cursor-pointer items-start gap-3 text-sm text-ink">
        <input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0 rounded border-line accent-[var(--accent)]" aria-invalid={!!fieldErr[name]} {...register(name)} />
        <span>
          {label}
          {isRequired && <span className="ml-0.5 text-danger" aria-hidden="true" data-required-marker>*</span>}
        </span>
      </label>
      <p aria-live="polite" className={cn("ml-8 mt-1 text-xs text-danger", !fieldErr[name] && "sr-only")}>
        {fieldErr[name] ?? ""}
      </p>
    </div>
  );

  const savedTile = (code: DocumentCode) => {
    const d = reused.find((x) => x.type === code);
    if (!d) return null;
    const check =
      code === "ADDRESS_PROOF" && addressProofIsOld(d.uploadedOn)
        ? `This is more than ${COMPLIANCE.kyc.addressProofMonths} months old. Please check that it is still valid; a utility bill must be newer, so replace it.`
        : undefined;
    return { names: d.names, uploadedOn: d.uploadedOn, check, onDrop: () => setDropped((x) => [...x, code]) };
  };

  const submitLabel = staff ? courier ? "Save KYC (door check)" : "Save KYC (recorded at counter)" : mode === "resubmit" ? "Submit KYC" : "Submit KYC & Place Order";

  return (
    <form
      ref={formRef}
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void run("FULL", submitBtn.current);
      }}
      className="space-y-5"
      data-testid="kyc-form"
    >
      {unlockSaved && (
        <SavedDetailsBox unlock={unlockSaved} saved={saved} nameChanged={savedOther} onFill={applySaved} onClear={clearSaved} className={SECTION} />
      )}
      {placesOrder && (
        <section className={SECTION} aria-labelledby="sec-pan" data-testid="order-pan">
          <h2 id="sec-pan" className={H2}>
            Your PAN
          </h2>
          <p className="mt-1 text-sm text-ink-muted">
            Needed for every order, also if you skip the documents now. We keep it with your order and use it for your KYC. See our{" "}
            <Link href="/privacy" target="_blank" className="font-medium text-accent underline underline-offset-2">
              Privacy Policy
            </Link>
            .
          </p>
          <div className="mt-4 sm:max-w-sm">{stored("pan", "PAN", { upper: true, placeholder: "ABCDE1234F" })}</div>
          <p className="mt-3 text-sm text-ink-muted" data-testid="order-no-pan">
            No PAN, for example as an NRI or foreign national? We are sorry, you cannot order online without one. Please call our store: <StorePhones />.
          </p>
        </section>
      )}
      {store && (
        <section className={SECTION} aria-labelledby="sec-pickup">
          <h2 id="sec-pickup" className={H2}>
            Pickup slot
          </h2>
          <p className="mt-1 text-sm text-ink-muted">Collect in person with your original passport{buy ? ", visa and ticket" : " and the currency you are selling"}.</p>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <fieldset className="sm:col-span-2" data-field="store_id">
              <legend className="mb-1.5 text-sm font-medium">
                Store<span className="ml-0.5 text-danger" aria-hidden="true" data-required-marker>*</span>
              </legend>
              <div className="grid gap-2">
                {stores.map((s) => (
                  <label key={s.id} className={cn("flex cursor-pointer items-start gap-3 rounded-xl border p-3 text-sm", values.store_id === s.id ? "border-accent bg-accent-soft" : "border-line")}>
                    <input type="radio" value={s.id} className="mt-1 accent-[var(--accent)]" {...register("store_id")} />
                    <span>
                      <span className="block font-medium">{s.name}</span>
                      <span className="block text-ink-muted">{s.address}</span>
                      {SITE.hours && <span className="block text-xs text-ink-muted">{SITE.hours}</span>}
                    </span>
                  </label>
                ))}
              </div>
              <p aria-live="polite" className={cn("mt-1 text-xs text-danger", !fieldErr.store_id && "sr-only")}>{fieldErr.store_id ?? ""}</p>
            </fieldset>
            {text("pickup_date", "Pickup date", { type: "date", min: today, max: buy && values.travel_date ? values.travel_date : addDays(today, COMPLIANCE.maxDaysBeforeTravel) })}
          </div>
        </section>
      )}

      {buy ? (
        <section className={SECTION} aria-labelledby="sec-travel">
          <h2 id="sec-travel" className={H2}>
            Travel details
          </h2>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <Field label="Destination country" required error={fieldErr.destination_country} hint="Foreign exchange is not released for travel to Nepal or Bhutan." className="sm:col-span-2">
              {({ id, describedBy, invalid }) => (
                <div data-field="destination_country">
                  <NativeSelect id={id} aria-describedby={describedBy} aria-invalid={invalid} {...register("destination_country")}>
                    <option value="">Select destination</option>
                    {SORTED_COUNTRIES.map((c) => (
                      <option key={c.iso2} value={c.iso2}>
                        {c.name}
                      </option>
                    ))}
                  </NativeSelect>
                </div>
              )}
            </Field>
            {text("travel_date", "Departure date", { type: "date", min: today, max: addDays(today, COMPLIANCE.maxDaysBeforeTravel), hint: `Forex can be bought within ${COMPLIANCE.maxDaysBeforeTravel} days of departure.` })}
            {text("return_date", "Return date", { type: "date", min: values.travel_date || today })}
            {text("ticket_pnr_or_number", "Ticket PNR / number", { upper: true })}
            {select("visa_status", "Visa status", VISA_STATUSES)}
          </div>
        </section>
      ) : (
        <section className={SECTION} aria-labelledby="sec-sell">
          <h2 id="sec-sell" className={H2}>
            About your foreign currency
          </h2>
          <div className="mt-3 flex gap-2.5 rounded-xl bg-accent-soft p-3 text-sm text-ink">
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
            <p>
              Returning residents should surrender unspent forex within {COMPLIANCE.sell.surrenderWithinDays} days of return and may retain up to USD{" "}
              {COMPLIANCE.sell.residentRetainLimitUsd.toLocaleString("en-IN")} in notes. Notes above USD {COMPLIANCE.sell.cdfRequiredAboveUsd.toLocaleString("en-IN")} must have been
              declared to Customs on a Currency Declaration Form (CDF).
            </p>
          </div>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">{text("sell_return_date", "Date you returned to India", { type: "date", max: today })}</div>
        </section>
      )}

      <section className={SECTION} aria-labelledby="sec-personal">
        <h2 id="sec-personal" className={H2}>
          Personal details
        </h2>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          {text("full_name", "Full name (as on passport)", { autoComplete: staff ? "off" : "name", className: "sm:col-span-2" })}
          {text("date_of_birth", "Date of birth", { type: "date", max: today, autoComplete: staff ? "off" : "bday" })}
          {select("gender", "Gender", GENDERS)}
          {text("nationality", "Nationality")}
          {select("residential_status", "Residential status", RESIDENTIAL_STATUSES)}
          <Field label="Mobile" required error={fieldErr.mobile}>
            {({ id, describedBy, invalid }) => (
              <div className="relative" data-field="mobile">
                <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[15px] text-ink-muted">+91</span>
                <Input id={id} aria-describedby={describedBy} aria-invalid={invalid} readOnly={!staff} className={cn("pl-12", !staff && "bg-bg text-ink-muted")} {...register("mobile")} />
              </div>
            )}
          </Field>
          {text("email", "Email", { type: "email", inputMode: "email", autoComplete: staff ? "off" : "email" })}
          {text("occupation", "Occupation", { className: "sm:col-span-2" })}
          {own && again !== "SAME" && (
            <p role="status" className="rounded-xl bg-warn-soft p-3 text-sm text-ink sm:col-span-2" data-testid="kyc-name-differs">
              {again === "OTHER"
                ? "The numbers are not those of the earlier KYC, so this is for another traveller. Please enter all details of this traveller and upload their documents."
                : again === "CORRECTED"
                  ? "These look like the same numbers as before, so we treat this as a corrected name and the documents you sent stay."
                  : `The name is different from before. Please enter the ${onFile.pan ? "PAN and passport number" : "passport number"} again below. If they are the same as before, we treat this as a corrected name and your documents stay.`}
            </p>
          )}
        </div>
      </section>

      <section className={SECTION} aria-labelledby="sec-identity">
        <h2 id="sec-identity" className={H2}>
          Identity
        </h2>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          {!placesOrder && stored("pan", "PAN", { upper: true, placeholder: "ABCDE1234F", hint: buy ? "Required for resident Indians (LRS)." : `Required at INR ${COMPLIANCE.kyc.sellPanThresholdInr.toLocaleString("en-IN")} and above.` }, panLocked ? "Given earlier for this order. Contact us if it is wrong." : undefined)}
          {stored("passport_number", "Passport number", { upper: true, placeholder: "A1234567" })}
          {text("passport_issue_date", "Passport issue date", { type: "date", max: today })}
          {text("passport_expiry_date", "Passport expiry date", { type: "date", min: today, hint: buy ? "Must be valid beyond your travel date." : undefined })}
          {text("passport_place_of_issue", "Place of issue", { className: "sm:col-span-2" })}
        </div>
      </section>

      <section className={SECTION} aria-labelledby="sec-address">
        <h2 id="sec-address" className={H2}>
          {courier ? "Residential & delivery address" : "Residential address"}
        </h2>
        {courier && (
          <p className="mt-1 text-sm text-ink-muted">
            {addressLocked ? "Your order is on its way to this address. Please contact us if it is wrong." : "Your forex is delivered only to this address, which must match your address proof."}
          </p>
        )}
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          {text("address_line1", "Address line 1", { readOnly: addressLocked, autoComplete: staff ? "off" : "address-line1", className: "sm:col-span-2" })}
          {text("address_line2", "Address line 2", { readOnly: addressLocked, autoComplete: staff ? "off" : "address-line2", className: "sm:col-span-2" })}
          {text("city", "City", { readOnly: addressLocked, autoComplete: staff ? "off" : "address-level2" })}
          {text("state", "State", { readOnly: addressLocked, autoComplete: staff ? "off" : "address-level1" })}
          {text("pincode", "PIN code", { readOnly: addressLocked, inputMode: "numeric", autoComplete: staff ? "off" : "postal-code" })}
          <div className="sm:col-span-2">{check("address_differs_from_passport", "My current address is different from the address in my passport", false)}</div>
        </div>
      </section>

      {buy ? (
        <section className={SECTION} aria-labelledby="sec-funds">
          <h2 id="sec-funds" className={H2}>
            Source of funds (LRS)
          </h2>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            {select("source_of_funds", "Source of funds", SOURCES_OF_FUNDS)}
            {text("prior_lrs_inr", "Forex / foreign remittances already availed this financial year (INR)", {
              inputMode: "numeric",
              hint: `Across all banks and dealers since 1 April. The LRS limit is USD ${COMPLIANCE.lrsLimitUsd.toLocaleString("en-IN")} per financial year.`,
            })}
            {order.purpose === "EDUCATION" && <div className="sm:col-span-2">{check("funded_by_education_loan", "This education is financed by a loan from a financial institution", false)}</div>}
          </div>
        </section>
      ) : (
        <section className={SECTION} aria-labelledby="sec-payout">
          <h2 id="sec-payout" className={H2}>
            How should we pay you?
          </h2>
          <p className="mt-1 text-sm text-ink-muted">
            Cash payout is limited to USD {cashPayoutLimitUsd(residency).toLocaleString("en-IN")} equivalent per transaction for {residency === "RESIDENT" ? "residents" : "NRIs / foreign visitors"}. An encashment certificate is issued.
          </p>
          <fieldset className="mt-4 grid gap-2 sm:grid-cols-3" data-field="payout_mode">
            <legend className="sr-only">Payout mode</legend>
            {[
              { v: "CASH_PAYOUT", l: "Cash at the store", disabled: !cashOk, sub: cashOk ? "Within the cash limit" : "Not available for this amount" },
              { v: "BANK_TRANSFER_PAYOUT", l: "Bank transfer", disabled: false, sub: "To your own account" },
              { v: "CHEQUE_DD", l: "Cheque / DD", disabled: false, sub: "Account-payee" },
            ].map((o) => (
              <label key={o.v} className={cn("flex cursor-pointer items-start gap-2.5 rounded-xl border p-3 text-sm", values.payout_mode === o.v ? "border-accent bg-accent-soft" : "border-line", o.disabled && "cursor-not-allowed opacity-50")}>
                <input type="radio" value={o.v} disabled={o.disabled} className="mt-1 accent-[var(--accent)]" {...register("payout_mode")} />
                <span>
                  <span className="block font-medium">{o.l}</span>
                  <span className="block text-xs text-ink-muted">{o.sub}</span>
                </span>
              </label>
            ))}
          </fieldset>
          <p aria-live="polite" className={cn("mt-1 text-xs text-danger", !fieldErr.payout_mode && "sr-only")}>{fieldErr.payout_mode ?? ""}</p>
          {values.payout_mode === "BANK_TRANSFER_PAYOUT" && (
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              {text("payout_bank_account_name", "Account holder name", { className: "sm:col-span-2" })}
              {stored("payout_account_number", "Account number", { inputMode: "numeric" })}
              {text("payout_ifsc", "IFSC", { upper: true, placeholder: "HDFC0001234" })}
            </div>
          )}
        </section>
      )}

      <section className={SECTION} aria-labelledby="sec-docs">
        <h2 id="sec-docs" className={H2}>
          Documents
        </h2>
        <p className="mt-1 text-sm text-ink-muted">
          Upload clear photos or PDFs. We make the files small for you. {staff ? courier ? "Scan the photocopies the courier collected at the door." : "Scan the originals presented at the counter." : "Originals are checked at hand-over."}
        </p>
        <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
          {docsToShow.map((d) => (
            <DocumentTile
              key={d.code}
              code={d.code}
              label={d.label}
              hint={d.hint ?? (d.code === "ADDRESS_PROOF" && courier ? "Must match your delivery address." : undefined)}
              required={reqDocs.includes(d.code)}
              files={files[d.code] ?? []}
              maxFiles={maxFilesFor(d.code)}
              onFileCount={onFileNow.filter((t) => t === d.code).length}
              error={docErr(d.code)}
              saved={savedTile(d.code)}
              againReason={againReason(d.code)}
              onFiles={(list) => {
                setFiles((s) => ({ ...s, [d.code]: list }));
                setServerErr((e) => (e ? { ...e, fields: Object.fromEntries(Object.entries(e.fields).filter(([k]) => k !== `doc.${d.code}`)) } : e));
              }}
            />
          ))}
        </div>
      </section>

      <section className={SECTION} aria-labelledby="sec-decl">
        <h2 id="sec-decl" className={H2}>
          Declarations
        </h2>
        {staff && <p className="mt-1 text-sm text-ink-muted">Record the declarations the applicant signed {courier ? "at the door" : "at the counter"}.</p>}
        <div className="mt-4 space-y-4">
          {buy && (
            <>
              <FormA2Declaration purposeCode={order.purpose} />
              {check("lrs_declaration", "I have read and agree to the Form A2 cum LRS declaration above", true)}
            </>
          )}
          {check(
            "self_use",
            buy ? "I am the traveller and the forex is for my own use. It will be delivered to / collected by me in person." : "I am the owner of this foreign currency and I am selling it in person.",
            true,
          )}
          {check(
            "privacy_consent",
            <>
              I consent to APB Forex Pvt. Ltd. processing my personal data and documents for KYC and regulatory record-keeping as described in the{" "}
              <Link href="/privacy" target="_blank" className="font-medium text-accent underline underline-offset-2">
                Privacy Policy
              </Link>{" "}
              (DPDP Act 2023).
            </>,
            true,
          )}
          {text("declaration_name", staff ? "Applicant's name as signed" : "Type your full name to sign", { hint: "Must match your full name above.", autoComplete: "off" })}
        </div>
      </section>

      {serverErr?.message && (
        <div role="alert" className="flex gap-2.5 rounded-xl border border-danger/20 bg-danger/5 p-4 text-sm text-danger">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <p>{serverErr.message}</p>
        </div>
      )}
      {attempt === "full" && live && (Object.keys(live.fields).length > 0 || Object.keys(live.docs).length > 0) && (
        <p role="alert" className="text-sm text-danger" data-testid="kyc-incomplete">
          Please complete the {Object.keys(live.fields).length + Object.keys(live.docs).length} highlighted item(s).
        </p>
      )}

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-end">
        {mode === "checkout" && (
          <Button variant="secondary" size="lg" onClick={(e) => void run("SKIP", e.currentTarget)} disabled={!!busy} data-testid="skip-place-order">
            {busy === "SKIP" && <Loader2 className="h-4 w-4 animate-spin" />}
            Skip and place order
          </Button>
        )}
        <Button ref={submitBtn} type="submit" size="lg" disabled={!!busy} data-testid="kyc-submit">
          {busy === "FULL" && <Loader2 className="h-4 w-4 animate-spin" />}
          {submitLabel}
        </Button>
      </div>
      {order.totalInr !== undefined && (
        <AmountLines lines={amountLines({ side: order.side, totalInr: order.totalInr, paid: order.paid })} />
      )}
    </form>
  );
}
