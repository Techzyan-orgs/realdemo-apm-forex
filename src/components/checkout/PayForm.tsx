"use client";
import { Loader2, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useSyncExternalStore } from "react";
import { Button } from "@/components/ui/Button";
import { Field, Input } from "@/components/ui/Field";
import { COMPLIANCE } from "@/config/compliance";
import { OWN_ACCOUNT } from "@/config/ownAccount";
import { istDateKey, type Fulfilment } from "@/lib/compliance";
import { ADDRESS_KEYS, addressErrors, type AddressErrors, type AddressInput } from "@/lib/deliveryAddress";
import { documentsHowTo } from "@/lib/documentsCopy";
import { cn, formatInr } from "@/lib/format";
import { parseKycDraft, readKycDraftRaw } from "@/lib/kycDraft";
import { isFullName, isKycName, isValidPan, normalizePan, type PanStep } from "@/lib/payIdentity";
import { travelErrors, type TravelErrors, type TravelInput } from "@/lib/travelDetails";
import { AddressFields } from "./AddressFields";

type Err = { message: string; field?: "pan" | "payer" | "confirm" | "travel" | "address"; travel?: TravelErrors; address?: AddressErrors };
const noop = () => () => {};

/**
 * Last step before payment: travel details and, for Courier, the delivery address (only if the order
 * has none) -> PAN (only if none is on file) -> full name -> "Proceed to pay". Can come before KYC.
 * By UPI the page then shows the QR code of the order (UpiPayment.tsx).
 * PAY-2: a name that differs from the KYC is not blocked (spellings differ), but staff check it before hand-over.
 */
export function PayForm({
  orderRef,
  token,
  amountInr,
  kycName,
  provider,
  payerName,
  showUpiHref,
  panStep,
  kycHref,
  fulfilment,
  travel,
  askAddress,
  savedPan,
  savedAddress,
}: {
  orderRef: string;
  token: string;
  amountInr: number;
  /** empty before KYC */
  kycName: string;
  provider: string;
  /** given on this page before; empty the first time */
  payerName: string;
  /** this page without "edit": shows the QR code once the details are saved */
  showUpiHref: string;
  panStep: PanStep;
  /** set while the KYC is still to be submitted */
  kycHref: string | null;
  fulfilment: Fulfilment;
  /** set when the travel details must be given first; destination is only shown */
  travel: { destination: string; pickupDate: string | null } | null;
  /** courier order without a delivery address */
  askAddress: boolean;
  /** from an earlier order on the same number: shown masked, with "Change" */
  savedPan: { masked: string; version: string } | null;
  savedAddress: AddressInput | null;
}) {
  const router = useRouter();
  const [pan, setPan] = useState("");
  const [panTouched, setPanTouched] = useState(false);
  const [payer, setPayer] = useState(payerName);
  const [payerTouched, setPayerTouched] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Err | null>(null);

  // typed at checkout before "Skip", if this is the same tab
  const draftRaw = useSyncExternalStore(noop, () => (travel || askAddress ? readKycDraftRaw(orderRef) : null), () => null);
  const draft = parseKycDraft(draftRaw);
  const [trip, setTrip] = useState<TravelInput>({});
  const [tripTouched, setTripTouched] = useState<Partial<Record<keyof TravelInput, boolean>>>({});
  const tripNow: Required<{ [k in keyof TravelInput]: string }> = {
    travel_date: trip.travel_date ?? draft?.travel_date ?? "",
    return_date: trip.return_date ?? draft?.return_date ?? "",
    ticket_number: trip.ticket_number ?? draft?.ticket_pnr_or_number ?? "",
  };
  const tripErrors = travel ? travelErrors(tripNow, travel.pickupDate) : {};
  const travelReady = Object.keys(tripErrors).length === 0;
  const tripErr = (k: keyof TravelInput) => err?.travel?.[k] ?? (tripTouched[k] || trip[k] !== undefined || tripNow[k] ? tripErrors[k] : undefined);

  const [addressEdit, setAddressEdit] = useState<AddressInput | null>(null);
  // typed at checkout first, then the saved one; never a mix of the two
  const typedAddress = ADDRESS_KEYS.some((k) => draft?.[k]);
  const fromSaved = !addressEdit && !typedAddress && !!savedAddress;
  const address: AddressInput = addressEdit ?? (fromSaved ? savedAddress! : Object.fromEntries(ADDRESS_KEYS.map((k) => [k, draft?.[k] ?? ""])));
  const addressReady = !askAddress || Object.keys(addressErrors(address)).length === 0;

  const [ownPan, setOwnPan] = useState(false);
  /** the server said the saved PAN is another person's: do not offer it again */
  const [panRefused, setPanRefused] = useState(false);
  const useSavedPan = !!savedPan && !ownPan;
  /** nothing usable on file for this payer: the PAN must be typed */
  const askPan = panStep.kind === "ASK" || panRefused;
  const panReady = !askPan || useSavedPan || isValidPan(pan);
  const nameReady = isFullName(payer);
  const nameDiffers = nameReady && !!kycName && !isKycName(payer, kycName);
  const panErr =
    err?.field === "pan" ? err.message : (panTouched || pan.length === 10) && !panReady ? (pan ? "PAN must look like ABCDE1234F" : "Enter your PAN") : undefined;
  const payerErr =
    err?.field === "payer" ? err.message : payerTouched && !nameReady ? "Enter your full name" : undefined;

  const pay = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!travelReady || !addressReady || !panReady || !nameReady) return;
    if (!confirmed) return setErr({ message: OWN_ACCOUNT.checkboxMissing, field: "confirm" });
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch(`/api/orders/${orderRef}/pay`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token, payer_name: payer, amount_inr: amountInr, payer_confirmed: true, ...(askPan ? (useSavedPan ? { saved_pan: savedPan.version } : { pan }) : {}), ...(travel ? tripNow : {}), ...(askAddress ? address : {}) }),
      });
      const j = await res.json().catch(() => null);
      if (!res.ok) {
        const f = j?.error?.fields;
        if (j?.error?.code === "PAN_OTHER_NAME") {
          setOwnPan(true);
          setPanRefused(true);
        }
        setErr(
          f?.travel_date || f?.return_date || f?.ticket_number ? { message: j.error.message, field: "travel", travel: f }
          : ADDRESS_KEYS.some((k) => f?.[k]) ? { message: j.error.message, field: "address", address: f }
          : f?.pan ? { message: f.pan, field: "pan" }
          : f?.payer_name ? { message: f.payer_name, field: "payer" }
          : { message: j?.error?.message ?? "Payment could not be started." },
        );
        return;
      }
      if (j.status === "REDIRECT" && j.redirectUrl) {
        window.location.assign(j.redirectUrl);
        return;
      }
      if (j.status === "SHOW_UPI") {
        router.replace(showUpiHref);
        router.refresh();
        return;
      }
      router.push(`/order/${orderRef}?t=${encodeURIComponent(token)}`);
      router.refresh();
    } catch {
      setErr({ message: "Network error - please try again." });
    } finally {
      setBusy(false);
    }
  };

  const today = istDateKey(new Date());
  const lastDay = new Date(Date.parse(`${today}T00:00:00Z`) + COMPLIANCE.maxDaysBeforeTravel * 86400000).toISOString().slice(0, 10);
  const tripField = (k: keyof TravelInput, label: string, o: { required?: boolean; min?: string; max?: string; hint?: string; text?: boolean; className?: string }) => (
    <Field label={label} required={o.required} optional={!o.required} error={tripErr(k)} hint={o.hint} className={cn("min-w-0", o.className)}>
      {({ id, describedBy, invalid }) => (
        <Input
          id={id}
          type={o.text ? "text" : "date"}
          aria-describedby={describedBy}
          aria-invalid={invalid}
          min={o.min}
          max={o.max}
          maxLength={o.text ? 60 : undefined}
          value={tripNow[k]}
          onChange={(e) => {
            setTrip((t) => ({ ...t, [k]: o.text ? e.target.value.toUpperCase() : e.target.value }));
            setErr(null);
          }}
          onBlur={() => setTripTouched((t) => ({ ...t, [k]: true }))}
          autoComplete="off"
          data-testid={`pay-${k.replace(/_/g, "-")}`}
        />
      )}
    </Field>
  );

  return (
    <form onSubmit={pay} noValidate className="space-y-5" data-testid="pay-form">
      <div className="rounded-2xl bg-accent-soft p-5">
        <p className="text-sm text-accent">Amount payable</p>
        <p className="num font-display text-3xl font-semibold text-ink" data-testid="pay-amount">
          {formatInr(amountInr, 0)}
        </p>
      </div>
      {kycName && (
        <div className="rounded-xl border border-line p-4 text-sm">
          <p className="text-ink-muted">Applicant (as per KYC)</p>
          <p className="font-medium text-ink">{kycName}</p>
        </div>
      )}
      {kycHref && (
        <p className="rounded-xl border border-line p-4 text-sm text-ink" data-testid="pay-before-kyc">
          {documentsHowTo(fulfilment)} If you have bought forex earlier this financial year, the tax (TCS) can change.
        </p>
      )}
      {travel && (
        <fieldset className="min-w-0 rounded-2xl border border-line p-4" data-testid="pay-travel">
          <legend className="px-1 text-sm font-semibold text-ink">Travel details</legend>
          <p className="text-sm text-ink-muted">
            Destination: <span className="font-medium text-ink">{travel.destination}</span>
          </p>
          <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2">
            {tripField("travel_date", "Departure date", { required: true, min: today, max: lastDay, hint: `Within ${COMPLIANCE.maxDaysBeforeTravel} days from today.` })}
            {tripField("return_date", "Return date", { min: tripNow.travel_date || today })}
            {tripField("ticket_number", "Ticket PNR / number", { text: true, className: "sm:col-span-2" })}
          </div>
        </fieldset>
      )}
      {askAddress && (
        <AddressFields
          note={fromSaved ? "Filled in from your last order. Please check it, and change it if you want the delivery somewhere else." : undefined}
          value={address}
          onChange={(v) => {
            setAddressEdit(v);
            setErr(null);
          }}
          serverErrors={err?.address}
        />
      )}
      <div>
        <label className="flex items-start gap-3 text-sm">
          <input
            type="checkbox"
            checked={confirmed}
            onChange={(e) => {
              setConfirmed(e.target.checked);
              setErr(null);
            }}
            className="mt-0.5 h-5 w-5 shrink-0 accent-[var(--accent)]"
            aria-invalid={err?.field === "confirm"}
            aria-describedby="pay-confirm-rule pay-confirm-err"
            data-testid="pay-confirm"
          />
          <span>
            {OWN_ACCOUNT.checkbox}
            <span className="text-danger">*</span>
          </span>
        </label>
        <p id="pay-confirm-rule" className="ml-8 mt-1 text-sm font-medium text-ink" data-testid="pay-own-account">
          {OWN_ACCOUNT.short}
        </p>
        <p id="pay-confirm-err" aria-live="polite" className={err?.field === "confirm" ? "ml-8 mt-1 text-xs text-danger" : "sr-only"}>
          {err?.field === "confirm" ? err.message : ""}
        </p>
      </div>

      {panStep.kind === "ON_FILE" && !panRefused && (
        <Field label="PAN" hint="On file for this order.">
          {({ id, describedBy }) => (
            <Input id={id} aria-describedby={describedBy} value={panStep.masked} readOnly className="bg-bg tracking-wide text-ink-muted" data-testid="pay-pan-on-file" />
          )}
        </Field>
      )}
      {panStep.kind === "ASK" && useSavedPan && (
        <Field label="PAN" hint="From your last order.">
          {({ id, describedBy }) => (
            <div className="flex gap-2">
              <Input id={id} aria-describedby={describedBy} value={savedPan.masked} readOnly className="bg-bg tracking-wide text-ink-muted" data-testid="pay-pan-saved" />
              <Button variant="secondary" onClick={() => setOwnPan(true)} aria-label="Change PAN" data-testid="pay-pan-change">
                Change
              </Button>
            </div>
          )}
        </Field>
      )}
      {askPan && !useSavedPan && (
        <Field label="PAN" required error={panErr} hint={panStep.kind !== "ASK" || panStep.beforeKyc ? "Needed to pay before KYC. It will be added to your KYC." : "Mandatory for resident Indians. It will be added to your KYC."}>
          {({ id, describedBy, invalid }) => (
            <Input
              id={id}
              aria-describedby={describedBy}
              aria-invalid={invalid}
              value={pan}
              onChange={(e) => {
                setPan(normalizePan(e.target.value).slice(0, 10));
                setErr(null);
              }}
              onBlur={() => setPanTouched(true)}
              placeholder="ABCDE1234F"
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              className="uppercase tracking-wide placeholder:normal-case"
              data-testid="pay-pan"
            />
          )}
        </Field>
      )}
      {savedPan && ownPan && !panRefused && (
        <button
          type="button"
          className="text-xs font-medium text-accent underline underline-offset-2"
          onClick={() => {
            setOwnPan(false);
            setPan("");
            setErr(null);
          }}
          data-testid="pay-pan-keep"
        >
          Use {savedPan.masked}
        </button>
      )}
      {panStep.kind === "ASK" && panStep.beforeKyc && kycHref && !panReady && (
        <p className="text-sm text-ink-muted" data-testid="pay-no-pan">
          No PAN (NRI or foreign national)?{" "}
          <Link href={kycHref} className="font-medium text-accent underline underline-offset-2">
            Complete your KYC first
          </Link>
          , then you can pay without one.
        </p>
      )}
      {panReady && (
        <Field label={panStep.kind === "NOT_NEEDED" ? "Full name as per passport" : "Full name as per PAN"} required error={payerErr} hint={kycName ? "As it appears on your KYC." : "Use the traveller's name; it is compared with your KYC."}>
          {({ id, describedBy, invalid }) => (
            <Input
              id={id}
              aria-describedby={describedBy}
              aria-invalid={invalid}
              value={payer}
              onChange={(e) => {
                setPayer(e.target.value);
                setErr(null);
              }}
              onBlur={() => setPayerTouched(true)}
              autoComplete="name"
              data-testid="pay-name"
            />
          )}
        </Field>
      )}
      {nameDiffers && (
        <p role="status" className="rounded-xl bg-warn-soft p-3 text-sm text-ink" data-testid="pay-name-differs">
          {OWN_ACCOUNT.nameDiffers}
        </p>
      )}
      {err && !err.field && (
        <p role="alert" className="text-sm text-danger">
          {err.message}
        </p>
      )}
      <Button type="submit" size="lg" className="w-full" disabled={busy || !travelReady || !addressReady || !panReady || !nameReady} data-testid="pay-submit">
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />}
        {provider === "upi" ? "Continue to UPI payment" : "Proceed to pay"}
      </Button>
      {provider === "mock" && <p className="text-center text-xs text-ink-muted">Local test mode: the order is marked as paid without a payment.</p>}
    </form>
  );
}
