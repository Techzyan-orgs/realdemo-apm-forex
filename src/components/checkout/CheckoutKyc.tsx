"use client";
import { AlertCircle, Loader2, ShoppingBag, Store, Truck } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useRef, useState, useSyncExternalStore } from "react";
import { useQuote, type QuoteParams } from "@/components/calculator/hooks";
import { Button } from "@/components/ui/Button";
import type { KycValues } from "@/lib/kycValidation";
import { cn } from "@/lib/format";
import { documentsHowTo } from "@/lib/documentsCopy";
import { saveKycDraft } from "@/lib/kycDraft";
import { useOrderDraft } from "@/stores/orderDraft";
import { useUi } from "@/stores/ui";
import { DocumentsLaterList } from "./DocumentsLater";
import { KycForm, type StoreOpt, type SubmitResult, type UnlockResult } from "./KycForm";
import { loadSavedDetails } from "./loadSavedDetails";
import { OrderSummary } from "./OrderSummary";
import { useOrderCheck } from "./useOrderCheck";
import { useOtpStep } from "./useOtpStep";

const noop = () => () => {};
const useIsClient = () => useSyncExternalStore(noop, () => true, () => false);

type Watched = Pick<
  KycValues,
  | "destination_country"
  | "prior_lrs_inr"
  | "funded_by_education_loan"
  | "travel_date"
  | "residential_status"
  | "visa_status"
  | "address_differs_from_passport"
>;

export function CheckoutKyc({ stores, otpOn, savedDetails, turnstileSiteKey }: { stores: StoreOpt[]; /** is the mobile number verified with a code? The server decides, and checks it again with the order */ otpOn: boolean; /** offer returning customers their saved details */ savedDetails: boolean; /** bot check before a code is sent, or without codes when the order is placed; undefined: off */ turnstileSiteKey?: string }) {
  const isClient = useIsClient();
  const router = useRouter();
  const draft = useOrderDraft();
  const openCalculator = useUi((s) => s.openCalculator);
  const [watched, setWatched] = useState<Watched>({});
  const [placed, setPlaced] = useState(false);
  const skipRef = useRef<((from: HTMLElement) => void) | null>(null);
  /** why the order was not placed, when "Skip" in the banner was used: shown there, not at the end of the form */
  const [bannerErr, setBannerErr] = useState<string | null>(null);
  const fromBanner = useRef(false);
  /** everything typed so far; kept in this tab if the customer skips KYC */
  const typedRef = useRef<KycValues>({});
  const otp = useOtpStep(turnstileSiteKey);
  const check = useOrderCheck(turnstileSiteKey);

  const fulfilment = draft.side === "SELL" ? "STORE_PICKUP" : (draft.fulfilment ?? "COURIER");
  const lines = draft.lines.filter((l) => l.amount && l.amount > 0).map((l) => ({ currency: l.currency, amount: l.amount as number }));
  const purpose = draft.purpose ?? "LEISURE";
  const destination = draft.side === "BUY" ? watched.destination_country || draft.destinationCountry : null;

  // price inputs only: PAN and passport number stay in the browser until the KYC is submitted
  const params: QuoteParams | null = !lines.length
    ? null
    : {
      side: draft.side,
      purpose,
      destination_country: destination || null,
      lines: lines.map((l) => ({ currency: l.currency, forex_amount: l.amount })),
      prior_lrs_inr: draft.side === "BUY" ? Number(watched.prior_lrs_inr) || 0 : undefined,
      funded_by_education_loan: purpose === "EDUCATION" ? !!watched.funded_by_education_loan : undefined,
    };
  const { result, loading } = useQuote(isClient && !placed ? params : null);

  const onValuesChange = useCallback((v: KycValues, untouched: string[]) => {
    // saved details are not kept in the tab: they can be opened again, and might be another traveller's
    typedRef.current = Object.fromEntries(Object.entries(v).filter(([k]) => !untouched.includes(k)));
    setWatched((w) => {
      const n: Watched = {
        destination_country: v.destination_country,
        prior_lrs_inr: v.prior_lrs_inr,
        funded_by_education_loan: v.funded_by_education_loan,
        travel_date: v.travel_date,
        residential_status: v.residential_status,
        visa_status: v.visa_status,
        address_differs_from_passport: v.address_differs_from_passport,
      };
      return JSON.stringify(n) === JSON.stringify(w) ? w : n;
    });
  }, []);

  if (!isClient) return <div className="h-96" aria-busy="true" />;

  if (placed)
    return (
      <div className="grid min-h-[50vh] place-items-center text-ink-muted" role="status">
        <span className="inline-flex items-center gap-2">
          <Loader2 className="h-5 w-5 animate-spin" /> Placing your order…
        </span>
      </div>
    );

  if (!lines.length || !draft.purpose || !draft.mobile)
    return (
      <div className="mx-auto max-w-md rounded-[20px] border border-line bg-surface p-8 text-center" data-testid="checkout-empty">
        <ShoppingBag className="mx-auto h-10 w-10 text-accent" />
        <h1 className="mt-4 font-display text-xl font-semibold">Your order is empty</h1>
        <p className="mt-2 text-sm text-ink-muted">Choose the currencies you need and we&apos;ll bring you back here for KYC.</p>
        <Button className="mt-6" onClick={() => openCalculator({ screen: draft.lines.length ? "list" : "select", fromHeader: true })}>
          Open currency converter
        </Button>
      </div>
    );

  const skipFromBanner = (e: React.MouseEvent<HTMLButtonElement>) => {
    setBannerErr(null);
    fromBanner.current = true;
    skipRef.current?.(e.currentTarget); // calls submit() before it returns, unless a field is missing
    fromBanner.current = false;
  };
  const submit = async (fd: FormData, kind: "FULL" | "SKIP"): Promise<SubmitResult> => {
    const banner = fromBanner.current;
    setBannerErr(null);
    const r = await placeOrder(fd, kind);
    if (r.ok || !banner) return r;
    setBannerErr(r.message);
    return { ...r, message: "" };
  };

  const unlockSaved = async (): Promise<UnlockResult> => {
    const proof = await otp.verify(draft.mobile, "saved");
    if (!proof) return null;
    const { result: r, proofUsable } = await loadSavedDetails(draft.mobile, proof);
    otp.finish({ usable: proofUsable });
    return r;
  };

  /** Called once KycForm's own validation has passed: the code or the bot check first, then the order. */
  const placeOrder = async (fd: FormData, kind: "FULL" | "SKIP"): Promise<SubmitResult> => {
    const blocked = loading ? undefined : result?.compliance.results.find((r) => r.status === "fail");
    if (blocked) return { ok: false, message: blocked.message, ruleId: blocked.ruleId };
    if (otpOn) {
      const proof = await otp.verify(draft.mobile);
      if (!proof) return { ok: false, message: "Your order has not been placed. Verify your mobile number to place it." };
      fd.set("otp", proof);
    } else {
      const passed = await check.run();
      if (!passed) return { ok: false, message: "Your order has not been placed. You can place it again whenever you are ready." };
      if (passed.token) fd.set("turnstile_token", passed.token);
    }
    const finish = (usable: boolean) => (otpOn ? otp.finish({ usable }) : check.finish());
    fd.set(
      "draft",
      JSON.stringify({
        side: draft.side,
        purpose,
        destination_country: draft.side === "BUY" ? destination : null,
        mobile: draft.mobile,
        fulfilment,
        lines: lines.map((l) => ({ currency: l.currency, forex_amount: l.amount })),
      }),
    );
    fd.set("mode", kind);
    try {
      const res = await fetch("/api/orders", { method: "POST", body: fd });
      const j = await res.json().catch(() => null);
      if (!res.ok) {
        finish(!String(j?.error?.code ?? "").startsWith("OTP_"));
        // codes were switched on after this page was opened
        if (!otpOn && j?.error?.code === "OTP_REQUIRED") return { ok: false, message: "Your order has not been placed. Please reload the page and place it again." };
        return { ok: false, message: j?.error?.message ?? "Could not place the order.", fields: j?.error?.fields, ruleId: j?.error?.rule_id, code: j?.error?.code };
      }
      if (kind === "SKIP") saveKycDraft(j.ref, typedRef.current);
      setPlaced(true);
      useOrderDraft.getState().reset();
      router.push(j.redirect);
      return { ok: true };
    } catch {
      finish(true);
      return { ok: false, message: "Network error - please try again." };
    }
  };

  const bannerAlert = (
    <p role="alert" className={bannerErr ? "mt-3 flex gap-2 text-sm text-danger" : "sr-only"} data-testid="banner-error">
      {bannerErr && <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />}
      {bannerErr}
    </p>
  );
  const setFulfilment = (f: "COURIER" | "STORE_PICKUP") => draft.setFields({ fulfilment: f });
  const sell = draft.side === "SELL";

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_380px] lg:items-start">
      <div className="min-w-0 space-y-5">
        <div className="space-y-4">
          <div>
            <h1 className="font-display text-2xl font-semibold sm:text-3xl">Complete your KYC</h1>
            <p className="mt-1 text-sm text-ink-muted">RBI rules ask us to check the documents of every customer. You can upload them now, or skip this step. Your PAN is needed either way.</p>
          </div>
          <div className="inline-flex w-full rounded-2xl border border-line bg-surface p-1 sm:w-auto" role="radiogroup" aria-label="Fulfilment">
            {(
              [
                { v: "COURIER", l: "Courier", icon: Truck },
                { v: "STORE_PICKUP", l: "Store Pickup", icon: Store },
              ] as const
            ).map((o) => {
              const Icon = o.icon;
              const disabled = sell && o.v === "COURIER";
              return (
                <button
                  key={o.v}
                  type="button"
                  role="radio"
                  aria-checked={fulfilment === o.v}
                  disabled={disabled}
                  onClick={() => setFulfilment(o.v)}
                  data-testid={`switch-${o.v}`}
                  className={cn(
                    "inline-flex h-11 flex-1 items-center justify-center gap-2 rounded-xl px-5 text-sm font-medium transition sm:flex-none",
                    fulfilment === o.v ? "bg-accent text-accent-ink shadow-sm" : "text-ink-muted hover:text-ink",
                    disabled && "cursor-not-allowed opacity-40",
                  )}
                >
                  <Icon className="h-4 w-4" /> {o.l}
                </button>
              );
            })}
          </div>
          {fulfilment === "COURIER" ? (
            <div role="status" data-testid="notice-courier" className="rounded-2xl border border-line bg-surface p-4 text-sm">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                <div className="flex flex-1 gap-3">
                  <span className="h-fit shrink-0 rounded-full bg-accent-soft px-2 py-0.5 text-xs font-semibold text-accent">Optional</span>
                  <p className="text-ink">
                    {documentsHowTo("COURIER")} If you skip now, you can still upload them later from your order page.
                  </p>
                </div>
                <Button variant="secondary" onClick={skipFromBanner} data-testid="skip-banner">
                  Skip and place order
                </Button>
              </div>
              {bannerAlert}
              <div className="mt-3 border-t border-line pt-3">
                <p className="font-medium text-ink">Documents you will need</p>
                <DocumentsLaterList
                  order={{ side: draft.side, purpose, fulfilment, grossInr: result?.quote.grossInr ?? 0, usdEquivalent: result?.quote.usdEquivalent ?? 0 }}
                  values={watched}
                />
              </div>
            </div>
          ) : (
            <div role="status" data-testid="notice-store" className="rounded-2xl border border-line bg-surface p-4 text-sm">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                <div className="flex flex-1 gap-3">
                  <span className="h-fit shrink-0 rounded-full bg-accent-soft px-2 py-0.5 text-xs font-semibold text-accent">Optional</span>
                  <p className="text-ink">
                    {documentsHowTo("STORE_PICKUP")} Uploading now saves you time at the counter. {sell ? "Bring your foreign currency with you." : "You can pay online or at the store."}
                  </p>
                </div>
                <Button variant="secondary" onClick={skipFromBanner} data-testid="skip-banner">
                  Skip and place order
                </Button>
              </div>
              {bannerAlert}
              <div className="mt-3 border-t border-line pt-3">
                <p className="font-medium text-ink">Documents you will need</p>
                <DocumentsLaterList
                  order={{ side: draft.side, purpose, fulfilment, grossInr: result?.quote.grossInr ?? 0, usdEquivalent: result?.quote.usdEquivalent ?? 0 }}
                  values={watched}
                />
              </div>
            </div>
          )}
        </div>

        <KycForm
          key={draft.side}
          mode="checkout"
          order={{
            side: draft.side,
            purpose,
            destinationCountry: draft.destinationCountry,
            mobile: draft.mobile,
            fulfilment,
            grossInr: result?.quote.grossInr ?? 0,
            usdEquivalent: result?.quote.usdEquivalent ?? 0,
            totalInr: result?.quote.totalInr,
          }}
          stores={stores}
          onValuesChange={onValuesChange}
          submit={submit}
          skipRef={skipRef}
          unlockSaved={savedDetails ? unlockSaved : undefined}
        />
        {result?.compliance.results
          .filter((r) => r.status === "fail")
          .map((r) => (
            <p key={r.ruleId} role="alert" className="rounded-xl border border-danger/20 bg-danger/5 p-3 text-sm text-danger">
              {r.message}
            </p>
          ))}
      </div>
      <OrderSummary
        side={draft.side}
        lines={lines}
        quote={result?.quote ?? null}
        loading={loading}
        purpose={purpose}
        mobile={draft.mobile}
        fulfilment={fulfilment}
        destination={destination}
        onEdit={() => openCalculator({ screen: "list" })}
      />
      {otpOn ? otp.dialog : check.dialog}
    </div>
  );
}
