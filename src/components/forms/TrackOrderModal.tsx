"use client";
import { ArrowRight, CreditCard, Loader2, MapPin, Upload } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Timeline } from "@/components/checkout/Timeline";
import { useOtpStep } from "@/components/checkout/useOtpStep";
import { Button } from "@/components/ui/Button";
import { Field, Input } from "@/components/ui/Field";
import { Modal } from "@/components/ui/Modal";
import { StorePhones } from "@/components/ui/StorePhones";
import type { TrackStatus } from "@/lib/orderDto";
import { useUi } from "@/stores/ui";

/** Track Order: Order ID + mobile -> status only. The order's own pages open after a code sent to that mobile. */
export function TrackOrderModal() {
  const { trackOpen, closeTrack } = useUi();
  const [ref, setRef] = useState("");
  const [mobile, setMobile] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [res, setRes] = useState<{ order: TrackStatus; mobile: string; canOpen: boolean } | null>(null);
  const otp = useOtpStep();
  const router = useRouter();

  const close = () => {
    closeTrack();
    setTimeout(() => {
      setRes(null);
      setErr(null);
    }, 200);
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    if (!ref.trim()) return setErr("Enter your Order ID");
    if (!/^[6-9]\d{9}$/.test(mobile)) return setErr("Enter the 10-digit mobile number used for the order");
    setBusy(true);
    try {
      const r = await fetch("/api/track", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ref: ref.trim(), mobile }) });
      const j = await r.json().catch(() => null);
      if (!r.ok) setErr(j?.error?.message ?? "We couldn't find that order.");
      else setRes({ order: j.order, mobile, canOpen: j.can_open });
    } catch {
      setErr("Network error - please try again.");
    } finally {
      setBusy(false);
    }
  };

  /** Verify the number, get the order's key and go to the page. */
  const openPage = async (page: "" | "/pay" | "/kyc") => {
    if (!res) return;
    setErr(null);
    const proof = await otp.verify(`+91${res.mobile}`, "track", res.order.ref);
    if (!proof) return;
    try {
      const r = await fetch("/api/track/open", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ref: res.order.ref, mobile: res.mobile, otp: proof }) });
      const j = await r.json().catch(() => null);
      otp.finish({ usable: false }); // each proof opens one order
      if (!r.ok) return setErr(j?.error?.message ?? "We could not open the order. Please try again.");
      router.push(`/order/${res.order.ref}${page}?t=${encodeURIComponent(j.token)}`);
      close();
    } catch {
      otp.finish({ usable: true });
      setErr("Network error - please try again.");
    }
  };

  return (
    <Modal open={trackOpen} onOpenChange={(o) => !o && close()} title="Track your order" description={res ? `Order ${res.order.ref}` : "Enter your Order ID and mobile number."} size="md">
      <div className="px-5 py-5" data-testid="track-modal">
        {!res ? (
          <form onSubmit={submit} noValidate className="space-y-4">
            <Field label="Order ID" required>
              {({ id }) => (
                <Input id={id} value={ref} onChange={(e) => setRef(e.target.value.toUpperCase())} placeholder="APB-261115-0042" autoComplete="off" className="uppercase" data-testid="track-ref" />
              )}
            </Field>
            <Field label="Mobile number" required>
              {({ id }) => (
                <div className="relative">
                  <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[15px] text-ink-muted">+91</span>
                  <Input
                    id={id}
                    value={mobile}
                    inputMode="numeric"
                    maxLength={10}
                    onChange={(e) => setMobile(e.target.value.replace(/\D/g, "").slice(0, 10))}
                    className="pl-12"
                    autoComplete="tel-national"
                    data-testid="track-mobile"
                  />
                </div>
              )}
            </Field>
            <p aria-live="assertive" role="alert" className={err ? "text-sm text-danger" : "sr-only"} data-testid="track-error">
              {err ?? ""}
            </p>
            <Button type="submit" className="w-full" disabled={busy} data-testid="track-submit">
              {busy && <Loader2 className="h-4 w-4 animate-spin" />} Track order
            </Button>
          </form>
        ) : (
          <div className="space-y-5" data-testid="track-result">
            <p className="rounded-xl bg-accent-soft p-3 text-sm text-ink">{res.order.nextStep}</p>
            {res.order.hasMessage && (
              <p className="rounded-xl bg-warn-soft p-3 text-sm text-ink" data-testid="track-message">
                There is a message about this order. {res.canOpen ? "Open the order details to read it." : "Please call the store."}
              </p>
            )}
            <Timeline steps={res.order.timeline} />
            {res.canOpen ? (
              <>
                <div className="flex flex-wrap gap-2">
                  {res.order.canPay && (
                    <Button onClick={() => void openPage("/pay")} data-testid="track-pay-now">
                      <CreditCard className="h-4 w-4" /> {res.order.paymentReported ? "Check your payment" : "Pay now"}
                    </Button>
                  )}
                  {res.order.needsAddress && (
                    <Button onClick={() => void openPage("")} data-testid="track-add-address">
                      <MapPin className="h-4 w-4" /> Add delivery address
                    </Button>
                  )}
                  {res.order.needsKyc && (
                    <Button variant="secondary" onClick={() => void openPage("/kyc")} data-testid="track-upload">
                      <Upload className="h-4 w-4" /> {res.order.kycRejected ? "Upload again" : "Upload documents"}
                    </Button>
                  )}
                  <Button variant="ghost" onClick={() => void openPage("")} data-testid="track-details">
                    Order details <ArrowRight className="h-4 w-4" />
                  </Button>
                </div>
                <p className="text-xs text-ink-muted">To protect your details, we ask for a code sent to your mobile number before we open the order.</p>
                <p aria-live="assertive" role="alert" className={err ? "text-sm text-danger" : "sr-only"} data-testid="track-open-error">
                  {err ?? ""}
                </p>
              </>
            ) : (
              <p className="rounded-xl border border-line p-3 text-sm text-ink" data-testid="track-status-only">
                Only the status is shown here. To pay, send documents or see the details, use the order page that opened when you placed the order, or call the
                store: <StorePhones />
              </p>
            )}
            <button type="button" className="text-sm text-ink-muted underline" onClick={() => {
                setRes(null);
                setErr(null);
              }}
            >
              Track another order
            </button>
          </div>
        )}
      </div>
      {otp.dialog}
    </Modal>
  );
}
