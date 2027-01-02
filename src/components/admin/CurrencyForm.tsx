"use client";
/* eslint-disable @next/next/no-img-element */
import { Trash2, Upload, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { CurrencyImage } from "@/components/calculator/CurrencyImage";
import { Button, buttonClass } from "@/components/ui/Button";
import { Field, Input } from "@/components/ui/Field";
import { Flag } from "@/components/ui/Flag";
import { Modal } from "@/components/ui/Modal";
import { useToast } from "@/components/ui/Toast";
import { COMPLIANCE } from "@/config/compliance";
import { BUNDLED_IMAGES, FLAGS, isIsoCurrency, isoCountry } from "@/data/isoCurrencies";
import type { AdminCurrencyDTO, FeedRate } from "@/lib/adminCurrencies";
import { currencyOptions, fillFromCountry, flagOptions } from "@/lib/currencyPicker";
import { cn, formatRate } from "@/lib/format";
import { SearchPicker } from "./SearchPicker";

const MAX_MB = COMPLIANCE.uploads.currencyMaxBytes / 1024 / 1024;
const flagName = (iso2: string) => FLAGS.find((f) => f.iso2 === iso2)?.name ?? iso2;

type Values = { code: string; name: string; symbol: string; flag: string; countries: string[]; imagePath: string; position: string; manual: boolean; buy: string; sell: string };
type Feed = { code: string; feed: FeedRate; message: string | null };

const start = (c: AdminCurrencyDTO | null, all: AdminCurrencyDTO[]): Values =>
  c
    ? { code: c.code, name: c.name, symbol: c.symbol, flag: c.flag ?? "", countries: c.countries.map((k) => k.iso2), imagePath: c.imagePath, position: String(all.indexOf(c) + 1), manual: c.manualOverride, buy: "", sell: "" }
    : { code: "", name: "", symbol: "", flag: "", countries: [], imagePath: "", position: "", manual: false, buy: "", sell: "" };

/** Add a currency (currency = null) or change the details of one. Its rates are changed in the rates table. */
export function CurrencyForm({ currency, all, onClose, onSaved }: { currency: AdminCurrencyDTO | null; all: AdminCurrencyDTO[]; onClose: () => void; onSaved: (all: AdminCurrencyDTO[]) => void }) {
  const toast = useToast();
  const adding = !currency;
  const [v, setV] = useState<Values>(() => start(currency, all));
  const [file, setFile] = useState<{ file: File; url: string } | null>(null);
  const [feed, setFeed] = useState<Feed | null>(null);
  const [retry, setRetry] = useState(0);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const set = (p: Partial<Values>) => setV((o) => ({ ...o, ...p }));

  const pickOptions = useMemo(() => currencyOptions(all.map((c) => c.code)), [all]);
  const flags = useMemo(() => flagOptions(), []);
  const freeCountries = useMemo(() => flags.filter((f) => isoCountry(f.key) && !v.countries.includes(f.key)), [flags, v.countries]);

  const lookup = adding && isIsoCurrency(v.code) ? v.code : null;
  useEffect(() => {
    if (!lookup) return;
    const stop = new AbortController();
    fetch(`/api/admin/currencies/feed?code=${lookup}`, { signal: stop.signal })
      .then(async (r) => (r.ok ? ((await r.json()) as Omit<Feed, "code">) : Promise.reject(new Error())))
      .catch(() => ({ feed: { status: "unreachable" as const }, message: "The rate feed cannot be reached right now. Enter the buy and sell rates yourself, or try again later." }))
      .then((f) => !stop.signal.aborted && setFeed({ code: lookup, ...f }));
    return () => stop.abort();
  }, [lookup, retry]);
  useEffect(() => () => void (file && URL.revokeObjectURL(file.url)), [file]);

  const known = feed && feed.code === v.code ? feed : null;
  const forced = !!known && known.feed.status !== "available";
  const manual = v.manual || forced;

  function chooseFile(f: File | undefined) {
    if (!f) return;
    if (f.size > COMPLIANCE.uploads.currencyMaxBytes) return setErrors((e) => ({ ...e, file: `Image is larger than ${MAX_MB} MB.` }));
    setErrors((e) => Object.fromEntries(Object.entries(e).filter(([k]) => k !== "file")));
    setFile({ file: f, url: URL.createObjectURL(f) });
  }

  async function send(method: string, body?: FormData) {
    setBusy(true);
    setProblem(null);
    setErrors({});
    const res = await fetch(`/api/admin/currencies${adding ? "" : `/${currency.code}`}`, { method, body }).catch(() => null);
    const b = await res?.json().catch(() => null);
    setBusy(false);
    if (res?.ok && b) return b as { currencies: AdminCurrencyDTO[] };
    setProblem(b?.error?.message ?? "Could not save. Check your connection and try again.");
    setErrors(Object.fromEntries(Object.entries((b?.error?.fields ?? {}) as Record<string, string>).map(([k, m]) => [k.split(".")[0], m])));
    return null;
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const number = (s: string) => (s.trim() ? Number(s.replace(/,/g, "")) : undefined);
    const body = new FormData();
    body.set(
      "data",
      JSON.stringify({
        name: v.name,
        symbol: v.symbol,
        flag: v.flag,
        countries: v.countries,
        ...(file ? {} : { image_path: v.imagePath }),
        position: number(v.position),
        ...(adding ? { code: v.code, manual_override: manual, ...(manual ? { buy_rate: number(v.buy), sell_rate: number(v.sell) } : {}) } : {}),
      }),
    );
    if (file) body.set("file", file.file);
    const b = await send(adding ? "POST" : "PATCH", body);
    if (!b) return;
    toast(adding ? { title: `${v.code} added, not enabled yet`, description: "Check its rates in the table, then tick Enabled to show it to customers.", tone: "success" } : { title: `${v.code} saved`, tone: "success" });
    onSaved(b.currencies);
  }

  async function remove() {
    const b = await send("DELETE");
    setConfirming(false);
    if (!b) return;
    toast({ title: `${currency!.code} deleted`, tone: "success" });
    onSaved(b.currencies);
  }

  const image = file?.url ?? v.imagePath;
  return (
    <Modal open onOpenChange={(o) => !o && !busy && onClose()} title={adding ? "Add a currency" : `Edit ${currency.code}`} size="lg" description={adding ? "It starts switched off, so customers do not see it until you enable it." : undefined} onInteractOutside={(e) => e.preventDefault()} onOpenAutoFocus={(e) => e.preventDefault()}>
      <form onSubmit={save} noValidate className="flex flex-col gap-5 px-5 py-5" data-testid="currency-form">
        {adding && (
          <Field label="Find the currency" hint="Search by country, code or currency name. Picking one fills in the rest.">
            {({ id, describedBy }) => (
              <SearchPicker
                id={id}
                describedBy={describedBy}
                label="Find the currency"
                placeholder="For example Japan, JPY or yen"
                options={pickOptions}
                testId="currency-picker"
                onPick={(o) => {
                  const f = fillFromCountry(o.key);
                  set({ ...f, imagePath: BUNDLED_IMAGES.find((i) => i.code === f.code)?.path ?? "", manual: false, buy: "", sell: "" });
                  setErrors({});
                  setProblem(null);
                }}
              />
            )}
          </Field>
        )}

        <div className="grid grid-cols-2 gap-4 sm:grid-cols-[6rem_minmax(0,1fr)_6rem]">
          <Field label="Code" required error={errors.code}>
            {({ id, describedBy, invalid }) => (
              <Input id={id} aria-describedby={describedBy} aria-invalid={invalid} disabled={!adding} maxLength={3} autoComplete="off" value={v.code} onChange={(e) => set({ code: e.target.value.toUpperCase().replace(/[^A-Z]/g, "") })} />
            )}
          </Field>
          <Field label="Name" required error={errors.name} className="order-last col-span-2 sm:order-none sm:col-span-1">
            {({ id, describedBy, invalid }) => <Input id={id} aria-describedby={describedBy} aria-invalid={invalid} maxLength={60} value={v.name} onChange={(e) => set({ name: e.target.value })} />}
          </Field>
          <Field label="Symbol" required error={errors.symbol}>
            {({ id, describedBy, invalid }) => <Input id={id} aria-describedby={describedBy} aria-invalid={invalid} maxLength={8} value={v.symbol} onChange={(e) => set({ symbol: e.target.value })} />}
          </Field>
        </div>

        <Field label="Flag" required error={errors.flag}>
          {({ id, describedBy }) => (
            <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] sm:items-start">
              <p className="flex h-11 items-center gap-2.5 rounded-xl bg-bg px-3 text-sm" data-testid="currency-flag">
                {v.flag ? (
                  <>
                    <Flag iso2={v.flag} className="h-[18px] w-6" /> <span className="truncate">{flagName(v.flag)}</span>
                  </>
                ) : (
                  <span className="text-ink-muted">No flag chosen</span>
                )}
              </p>
              <SearchPicker id={id} describedBy={describedBy} label="Choose another flag" placeholder="Choose another flag" options={flags} onPick={(o) => set({ flag: o.key })} />
            </div>
          )}
        </Field>

        <Field label={`Countries${v.countries.length ? ` (${v.countries.length})` : ""}`} required error={errors.countries} hint="Customers find the currency by these countries.">
          {({ id, describedBy }) => (
            <div className="flex flex-col gap-2">
              {v.countries.length > 0 && (
                <ul className="flex max-h-32 flex-wrap gap-1.5 overflow-y-auto" data-testid="currency-countries">
                  {v.countries.map((iso2) => (
                    <li key={iso2} className="flex items-center gap-1.5 rounded-lg bg-bg py-1 pl-2 pr-1 text-xs">
                      <Flag iso2={iso2} className="h-3 w-4" /> {flagName(iso2)}
                      <button type="button" aria-label={`Remove ${flagName(iso2)}`} onClick={() => set({ countries: v.countries.filter((c) => c !== iso2) })} className="grid h-5 w-5 place-items-center rounded text-ink-muted hover:bg-ink/10 hover:text-ink">
                        <X className="h-3 w-3" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <SearchPicker id={id} describedBy={describedBy} label="Add a country" placeholder="Add a country" options={freeCountries} keepOpen onPick={(o) => set({ countries: [...v.countries, o.key] })} />
            </div>
          )}
        </Field>

        <Field label="Banknote image" optional error={errors.file ?? errors.image_path} hint={`JPG, PNG or WEBP up to ${MAX_MB} MB. Use your own photo, or one you have the right to publish.`}>
          {({ id, describedBy }) => (
            <div className="flex flex-col gap-2 sm:flex-row sm:gap-4">
              <div className="w-40 shrink-0">
                <div className="overflow-hidden rounded-xl ring-1 ring-line" data-testid="currency-image">
                  <CurrencyImage code={v.code || "···"} src={image} symbol={v.symbol || undefined} className="w-full" />
                </div>
                <p className="mt-1 text-xs text-ink-muted">{image ? "As customers see it" : "No image: customers see this"}</p>
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap gap-2">
                  <input
                    ref={fileInput}
                    id={id}
                    aria-describedby={describedBy}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    className="peer sr-only"
                    onChange={(e) => {
                      chooseFile(e.target.files?.[0]);
                      e.target.value = "";
                    }}
                  />
                  <button type="button" onClick={() => fileInput.current?.click()} className={buttonClass("secondary", "sm")}>
                    <Upload className="h-3.5 w-3.5" /> Upload an image
                  </button>
                  {image && (
                    <Button size="sm" variant="ghost" onClick={() => (file ? setFile(null) : set({ imagePath: "" }))}>
                      {file ? "Undo upload" : "No image"}
                    </Button>
                  )}
                </div>
                <p className="mb-1 mt-3 text-xs text-ink-muted">Or choose one that is already on the site:</p>
                <ul className="flex max-h-28 flex-wrap gap-1.5 overflow-y-auto p-0.5">
                  {BUNDLED_IMAGES.map((i) => (
                    <li key={i.code}>
                      <button
                        type="button"
                        aria-label={`Use the ${i.code} image`}
                        aria-pressed={!file && v.imagePath === i.path}
                        onClick={() => {
                          setFile(null);
                          set({ imagePath: i.path });
                        }}
                        className={cn("block overflow-hidden rounded-md ring-1 ring-line hover:ring-accent", !file && v.imagePath === i.path && "ring-2 ring-accent")}
                      >
                        <img src={i.path} alt="" loading="lazy" width={48} height={32} className="h-8 w-12 object-cover" />
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          )}
        </Field>

        {adding && lookup && (
          <fieldset className="rounded-xl border border-line p-4" data-testid="currency-rates">
            <legend className="px-1 text-sm font-medium">Rates (INR per 1 {v.code})</legend>
            {!known && <p className="text-sm text-ink-muted">Checking the rate feed…</p>}
            {known?.message && (
              <p role="status" className="rounded-lg bg-warn-soft px-3 py-2 text-sm text-warn">
                {known.message}{" "}
                {known.feed.status === "unreachable" && (
                  <button type="button" className="font-medium underline underline-offset-2" onClick={() => (setFeed(null), setRetry((n) => n + 1))}>
                    Try again
                  </button>
                )}
              </p>
            )}
            {known?.feed.status === "available" && (
              <>
                <p className="num text-sm">
                  From the feed, with your margins: we buy at <strong>₹{formatRate(known.feed.buyRate)}</strong>, we sell at <strong>₹{formatRate(known.feed.sellRate)}</strong>
                </p>
                <label className="mt-2 inline-flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={v.manual} onChange={(e) => set({ manual: e.target.checked })} /> Set the rates myself
                </label>
              </>
            )}
            {known && manual && (
              <div className="mt-3 grid grid-cols-2 gap-4">
                <Field label="We buy at ₹" required error={errors.buy_rate}>
                  {({ id, describedBy, invalid }) => <Input id={id} aria-describedby={describedBy} aria-invalid={invalid} inputMode="decimal" className="num" value={v.buy} onChange={(e) => set({ buy: e.target.value })} />}
                </Field>
                <Field label="We sell at ₹" required error={errors.sell_rate}>
                  {({ id, describedBy, invalid }) => <Input id={id} aria-describedby={describedBy} aria-invalid={invalid} inputMode="decimal" className="num" value={v.sell} onChange={(e) => set({ sell: e.target.value })} />}
                </Field>
              </div>
            )}
          </fieldset>
        )}

        <Field label="Place in the list" optional={adding} error={errors.position} hint={adding ? "1 is first. Leave empty to add it at the end." : "1 is first."} className="max-w-56">
          {({ id, describedBy, invalid }) => <Input id={id} aria-describedby={describedBy} aria-invalid={invalid} inputMode="numeric" maxLength={3} value={v.position} onChange={(e) => set({ position: e.target.value.replace(/\D/g, "") })} />}
        </Field>

        {problem && (
          <p role="alert" className="rounded-xl border border-danger/20 bg-danger/5 p-3 text-sm text-danger">
            {problem}
          </p>
        )}

        <div className="flex flex-wrap items-center gap-2 border-t border-line pt-4">
          {currency && !currency.deletable && (
            <p className="w-full text-xs text-ink-muted">{currency.hasOrders ? `Orders use ${currency.code}, so it cannot be deleted. To hide it from customers, untick Enabled in the table.` : "USD cannot be deleted: its rate is used for the limits on every order."}</p>
          )}
          {currency?.deletable &&
            (confirming ? (
              <span className="flex flex-wrap items-center gap-2 text-sm">
                Delete {currency.code} for good?
                <Button size="sm" variant="danger" disabled={busy} onClick={remove}>
                  Yes, delete
                </Button>
                <Button size="sm" variant="secondary" disabled={busy} onClick={() => setConfirming(false)}>
                  Keep it
                </Button>
              </span>
            ) : (
              <Button size="sm" variant="ghost" className="text-danger" disabled={busy} onClick={() => setConfirming(true)}>
                <Trash2 className="h-3.5 w-3.5" /> Delete
              </Button>
            ))}
          <Button type="submit" className="ml-auto" disabled={busy || (adding && (!lookup || !known))}>
            {busy ? "Saving…" : adding ? "Add currency" : "Save"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
