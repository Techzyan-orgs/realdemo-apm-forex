"use client";
import { CheckCheck, Clock, Download, Loader2, Smartphone, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { Button, buttonClass } from "@/components/ui/Button";
import { CopyButton } from "@/components/ui/CopyButton";
import { Field, Input } from "@/components/ui/Field";
import { StorePhones } from "@/components/ui/StorePhones";
import { OWN_ACCOUNT } from "@/config/ownAccount";
import { formatInr } from "@/lib/format";
import { isKycName } from "@/lib/payIdentity";
import type { QrShape } from "@/lib/qr";
import { cleanUpiReference, upiReferenceError } from "@/lib/upi";
import { useEarlierAmounts } from "./upiAmounts";

type Props = {
  orderRef: string;
  token: string;
  /** the order total now */
  amountInr: number;
  /** the try to pay that this page shows; a new one, with a new payment ID, after "not found" */
  attempt: number;
  payerName: string;
  /** from the KYC; empty before it */
  kycName: string;
  /** opens the details form again */
  editHref: string;
  /** null: the order cannot be paid online now, but money may already be on its way. `closedNote` says why. */
  upi: { upiId: string; payeeName: string; link: string; qr: QrShape } | null;
  closedNote: string | null;
  /** what the customer told us; reportedAt is already formatted for display */
  report: Report | null;
};
/** differenceInr: amountInr minus the order total now */
type Report = { state: "CHECKING" | "NOT_FOUND"; reportedAt: string; amountInr: number; differenceInr: number; reference: string | null };

/**
 * Paying by UPI: the QR code of this order, then "Done". The site cannot see the money, so "Done" only tells the
 * staff to look. While they do, the page shows no QR code, so that nobody pays twice.
 */
export function UpiPayment(p: Props) {
  const checking = p.report?.state === "CHECKING";
  const router = useRouter();
  const heading = useRef<HTMLHeadingElement>(null);
  const was = useRef(checking);
  const earlier = useEarlierAmounts(p.orderRef, p.attempt, p.upi ? p.amountInr : null).filter((a) => a !== p.amountInr);
  // back from the UPI app, or to a tab left open: the total, or the answer of our team, may have changed
  useEffect(() => {
    const look = () => document.visibilityState === "visible" && router.refresh();
    document.addEventListener("visibilitychange", look);
    return () => document.removeEventListener("visibilitychange", look);
  }, [router]);
  useEffect(() => {
    if (checking && !was.current) {
      heading.current?.focus();
      heading.current?.scrollIntoView({ block: "center" });
    }
    was.current = checking;
  }, [checking]);

  if (checking)
    return (
      <div className="space-y-5" data-testid="upi-checking">
        <div className="rounded-2xl bg-accent-soft p-5">
          <h2 ref={heading} tabIndex={-1} className="flex items-center gap-2 font-display text-lg font-semibold text-ink focus:outline-none">
            <Clock className="h-5 w-5 shrink-0 text-accent" /> We are checking your payment
          </h2>
          <p className="mt-2 text-sm text-ink">
            You told us on <span data-testid="upi-reported-at">{p.report!.reportedAt}</span> that you paid <strong className="num">{formatInr(p.report!.amountInr, 0)}</strong>.
          </p>
          <p className="mt-2 text-sm font-semibold text-ink">Please do not pay again.</p>
          {p.report!.differenceInr !== 0 && (
            <p className="mt-2 text-sm text-ink" data-testid="upi-total-changed">
              The order total is now <strong className="num">{formatInr(p.amountInr, 0)}</strong>. Our team will contact you about the difference.
            </p>
          )}
          <p className="mt-2 text-sm text-ink">
            Our team looks for the payment in our bank account. Your order page shows &quot;Payment received&quot; once we have found it. Open it again later to see the result.
          </p>
        </div>
        <ReportForm key={p.report!.reference ?? ""} {...p} mode="REFERENCE" amountInr={p.report!.amountInr} />
        <p className="text-sm text-ink-muted">
          Pressed Done by mistake, or have a question? Call us on <StorePhones />.
        </p>
      </div>
    );

  return (
    <div className="space-y-5">
      {p.closedNote && (
        <p className="text-sm text-ink-muted" data-testid="pay-unavailable">
          {p.closedNote}
        </p>
      )}
      {p.report && (
        <div className="rounded-2xl bg-warn-soft p-4 text-sm text-ink" role="status" data-testid="upi-not-found">
          <p className="font-semibold">We could not find your payment of {formatInr(p.report.amountInr, 0)}</p>
          <p className="mt-1">
            If the money left your account, <strong>do not pay again</strong>. Enter the UPI reference number below and press Done, or call us on <StorePhones />.
          </p>
          {p.upi && <p className="mt-1">If your UPI app shows that the payment failed, you can pay again now.</p>}
        </div>
      )}
      {p.upi && earlier.length > 0 && (
        <div className="rounded-2xl bg-warn-soft p-4 text-sm text-ink" role="status" data-testid="upi-amount-changed">
          <p className="font-semibold">
            The amount of this order has changed to <span className="num">{formatInr(p.amountInr, 0)}</span>
          </p>
          <p className="mt-1">
            This page showed <span className="num">{earlier.map((a) => formatInr(a, 0)).join(" and ")}</span> before. If you have already paid that, <strong>do not pay again</strong>: choose that amount below and press Done. If not, use the new QR code.
          </p>
        </div>
      )}
      {p.upi && <PayByUpi {...p} upi={p.upi} />}
      <section aria-labelledby="upi-done" className="rounded-2xl border border-line p-4">
        <h2 id="upi-done" className="font-display text-base font-semibold text-ink">
          {p.upi ? "2. After you have paid" : "Already paid by UPI for this order?"}
        </h2>
        <p className="mt-1 text-sm text-ink-muted">Press Done only when your UPI app shows that the payment was successful. We then check it and confirm your order.</p>
        <div className="mt-4">
          <ReportForm
            {...p}
            mode="DONE"
            amountInr={p.upi ? p.amountInr : (p.report?.amountInr ?? earlier.at(-1) ?? p.amountInr)}
            amounts={p.upi && earlier.length ? [p.amountInr, ...earlier] : undefined}
          />
        </div>
      </section>
      {p.upi && (
        <p className="text-sm text-ink-muted" data-testid="upi-refused-help">
          <strong className="font-semibold text-ink">Does your UPI app refuse the amount?</strong> Banks and apps have different limits. Do not split the payment. Call us on <StorePhones />, or pay at our store.
        </p>
      )}
    </div>
  );
}

function PayByUpi({ orderRef, amountInr, payerName, kycName, editHref, upi }: Props & { upi: NonNullable<Props["upi"]> }) {
  const [saveFailed, setSaveFailed] = useState(false);
  const nameDiffers = !!kycName && !isKycName(payerName, kycName);
  const row = (label: string, value: string, copy?: { value: string; label: string; testid: string }) => (
    <div className="flex items-center justify-between gap-3 py-2">
      <div className="min-w-0">
        <dt className="text-xs text-ink-muted">{label}</dt>
        <dd className="num text-sm font-semibold text-ink [overflow-wrap:anywhere]">{value}</dd>
      </div>
      {copy && <CopyButton value={copy.value} label={copy.label} data-testid={copy.testid} />}
    </div>
  );
  return (
    <section aria-labelledby="upi-pay" className="rounded-2xl border border-line p-4">
      <h2 id="upi-pay" className="font-display text-base font-semibold text-ink">
        1. Pay with any UPI app
      </h2>
      <p className="mt-1 text-sm text-ink-muted">The amount and the order ID are filled in. Check that your app shows the name below before you pay.</p>

      <div role="note" aria-labelledby="own-account" className="mt-4 rounded-xl border-2 border-warn bg-warn-soft p-4 text-sm text-ink" data-testid="upi-own-account">
        <h3 id="own-account" className="flex items-start gap-2 text-base font-bold leading-snug">
          <TriangleAlert className="mt-0.5 h-5 w-5 shrink-0 text-warn" aria-hidden /> {OWN_ACCOUNT.heading}
        </h3>
        <p className="mt-2">{OWN_ACCOUNT.body}</p>
        <p className="mt-2 [overflow-wrap:anywhere]">
          Traveller: <strong data-testid="upi-traveller">{kycName || payerName}</strong>
        </p>
        {nameDiffers && (
          <p className="mt-2 [overflow-wrap:anywhere]" data-testid="upi-name-differs">
            Name given for this payment: <strong>{payerName}</strong>. {OWN_ACCOUNT.nameDiffers}
          </p>
        )}
      </div>

      {/* always black on white, so that every camera can read it */}
      <svg viewBox={`0 0 ${upi.qr.size} ${upi.qr.size}`} role="img" aria-label={`UPI QR code to pay ${formatInr(amountInr, 0)} for order ${orderRef}`} shapeRendering="crispEdges" className="mx-auto mt-4 w-full max-w-64 rounded-xl border border-line" data-testid="upi-qr">
        <rect width="100%" height="100%" fill="#fff" />
        <path d={upi.qr.path} fill="#000" />
      </svg>

      <div className="mt-4 grid gap-2">
        {/* only useful on a phone: a computer has no UPI app to open. Hidden by the wrapper, as a button sets its own display */}
        <div className="hidden pointer-coarse:grid">
          <a href={upi.link} className={buttonClass("primary", "md")} data-testid="upi-open">
            <Smartphone className="h-4 w-4" /> Open UPI app
          </a>
        </div>
        <Button variant="secondary" onClick={() => void saveQr(upi.qr, [`${formatInr(amountInr, 0)} · ${orderRef}`, upi.payeeName, upi.upiId], `${orderRef}-UPI.png`).then((ok) => setSaveFailed(!ok))} data-testid="upi-save-qr">
          <Download className="h-4 w-4" /> Save QR code
        </Button>
        <p aria-live="polite" className={saveFailed ? "text-xs text-danger" : "sr-only"}>
          {saveFailed ? "The image could not be saved. Take a screenshot instead." : ""}
        </p>
      </div>
      <p className="mt-2 hidden text-xs text-ink-muted pointer-coarse:block">
        If nothing opens, or your app refuses: save the QR code and scan it from your photos in the UPI app, or copy the UPI ID and the amount below.
      </p>

      <dl className="mt-3 divide-y divide-line border-t border-line">
        {row("Paying to", upi.payeeName)}
        {row("UPI ID", upi.upiId, { value: upi.upiId, label: "Copy UPI ID", testid: "upi-copy-id" })}
        {row("Amount", formatInr(amountInr, 0), { value: String(amountInr), label: "Copy amount", testid: "upi-copy-amount" })}
        {row("Note / message", orderRef, { value: orderRef, label: "Copy order ID", testid: "upi-copy-note" })}
      </dl>
      <p className="border-t border-line pt-3 text-sm text-ink-muted">
        Name given for this payment: <strong className="font-semibold text-ink" data-testid="upi-payer">{payerName}</strong>.{" "}
        <Link href={editHref} className="font-medium text-accent underline underline-offset-2" data-testid="upi-edit">
          Change
        </Link>
      </p>
    </section>
  );
}

/** The order is paid: what we do about another payment the customer reported, or a way to report one. */
export function AnotherPayment({ report, ...p }: Pick<Props, "orderRef" | "token" | "attempt" | "report">) {
  const checking = report?.state === "CHECKING";
  return (
    <section aria-labelledby="other-payment" className={checking ? "rounded-2xl bg-accent-soft p-5" : "rounded-2xl border border-line p-4"} data-testid={checking ? "extra-checking" : "extra-report"}>
      <h2 id="other-payment" className="flex items-center gap-2 font-display text-base font-semibold text-ink">
        {checking && <Clock className="h-5 w-5 shrink-0 text-accent" aria-hidden />} {checking ? "We are checking your other payment" : report ? "We could not find your other payment" : "Did you pay more than once?"}
      </h2>
      <p className="mt-1 text-sm text-ink">
        {checking ? (
          <>
            You told us on {report.reportedAt} that you also paid <strong className="num">{formatInr(report.amountInr, 0)}</strong>. Our team is looking for it in our bank account.
          </>
        ) : report ? (
          <>
            You told us on {report.reportedAt} about another payment of <strong className="num">{formatInr(report.amountInr, 0)}</strong>. If that money left your account as well, check its UPI reference number and send it again, or call us on <StorePhones />.
          </>
        ) : (
          "If your UPI app shows a second payment for this order, tell us here and we will check it."
        )}
      </p>
      <div className="mt-4">
        <ReportForm key={`${report?.state}${report?.reference}`} {...p} report={report} mode={checking ? "REFERENCE" : "EXTRA"} amountInr={report?.amountInr ?? 0} />
      </div>
    </section>
  );
}

const parseInr = (t: string) => (/^\d+(\.\d{1,2})?$/.test(t.replace(/[\s,₹]/g, "")) ? Number(t.replace(/[\s,₹]/g, "")) : 0);

/**
 * DONE: reports the payment, with the reference if given. REFERENCE: adds or corrects it while we check.
 * EXTRA: another payment on a paid order; amount and reference are both needed to tell it from the first.
 * `amounts`: all amounts this page has shown, if there is more than one. The customer says which one they paid.
 */
function ReportForm({ orderRef, token, attempt, report, mode, amountInr, amounts }: Pick<Props, "orderRef" | "token" | "attempt" | "report"> & { mode: "DONE" | "REFERENCE" | "EXTRA"; amountInr: number; amounts?: number[] }) {
  const router = useRouter();
  const known = report?.reference ?? "";
  const [reference, setReference] = useState(known);
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [chosen, setChosen] = useState<number | null>(null);
  const [typed, setTyped] = useState(amountInr ? String(amountInr) : "");
  const [pressed, setPressed] = useState(false);
  const [alreadyHave, setAlreadyHave] = useState(false);
  const group = useId();
  const extra = mode === "EXTRA";
  const referenceError = (v: string) => (extra && !cleanUpiReference(v) ? "Enter the UPI reference number of this payment." : upiReferenceError(v));
  const fieldErr = touched ? referenceError(reference) : null;
  const paid = extra ? parseInr(typed) : amounts ? (chosen !== null && amounts.includes(chosen) ? chosen : 0) : amountInr;
  const changed = cleanUpiReference(reference) !== known;

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    setTouched(true);
    setPressed(true);
    if (busy || referenceError(reference) || !paid) return;
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch(`/api/orders/${orderRef}/pay/report`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token, amount_inr: paid, attempt, reference: cleanUpiReference(reference) || undefined }),
      });
      const j = await res.json().catch(() => null);
      if (!res.ok) return setErr(j?.error?.fields?.reference ?? j?.error?.message ?? "This could not be sent. Please try again. Do not pay again.");
      setAlreadyHave(extra && j?.status === "PAID");
      router.refresh();
    } catch {
      setErr("You seem to be offline. Your payment is not affected: please press the button again. Do not pay again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={send} noValidate className="space-y-4" data-testid="upi-report-form">
      {amounts && (
        <fieldset data-testid="upi-amount-choice" aria-describedby={pressed && !paid ? `${group}-error` : undefined}>
          <legend className="text-sm font-medium text-ink">Which amount did you pay?</legend>
          <div className="mt-2 space-y-2">
            {amounts.map((a, i) => (
              <label key={a} className="flex cursor-pointer items-center gap-3 rounded-xl border border-line px-3 py-2.5 text-sm text-ink has-checked:border-accent">
                <input type="radio" name={group} checked={chosen === a} onChange={() => setChosen(a)} className="h-4 w-4 accent-accent" />
                <span>
                  <span className="num font-semibold">{formatInr(a, 0)}</span> {i === 0 ? "(the amount now)" : "(shown here before)"}
                </span>
              </label>
            ))}
          </div>
          {pressed && !paid && (
            <p id={`${group}-error`} role="alert" className="mt-1 text-sm text-danger">
              Choose the amount you paid.
            </p>
          )}
        </fieldset>
      )}
      {extra && (
        <Field label="Amount of that payment (₹)" required error={pressed && !paid ? "Enter the amount, for example 47604." : undefined}>
          {({ id, describedBy, invalid }) => (
            <Input id={id} aria-describedby={describedBy} aria-invalid={invalid} inputMode="decimal" autoComplete="off" maxLength={14} value={typed} onChange={(e) => setTyped(e.target.value)} className="num" data-testid="extra-amount" />
          )}
        </Field>
      )}
      <Field
        label="UPI reference number"
        {...(extra ? { required: true } : { optional: true })}
        error={fieldErr ?? undefined}
        hint={extra ? "12 digits, shown with that payment in your UPI app." : mode === "REFERENCE" && known ? "We have this number. You can correct it here." : "12 digits, shown with the payment in your UPI app. It helps us to find your payment faster."}
      >
        {({ id, describedBy, invalid }) => (
          <Input
            id={id}
            aria-describedby={describedBy}
            aria-invalid={invalid}
            inputMode="numeric"
            autoComplete="off"
            maxLength={20}
            value={reference}
            onChange={(e) => {
              setReference(e.target.value.replace(/[^\d\s-]/g, ""));
              setErr(null);
            }}
            onBlur={() => setTouched(true)}
            className="num"
            data-testid="upi-reference"
          />
        )}
      </Field>
      {err && (
        <p role="alert" className="text-sm text-danger" data-testid="upi-report-error">
          {err}
        </p>
      )}
      <p role="status" className={alreadyHave ? "text-sm font-medium text-ink" : "sr-only"} data-testid="extra-known">
        {alreadyHave ? "We already have this payment. There is nothing more to do." : ""}
      </p>
      {mode === "DONE" ? (
        <Button type="submit" size="lg" className="w-full" disabled={busy} data-testid="upi-done">
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCheck className="h-4 w-4" />} Done, I have paid
        </Button>
      ) : extra ? (
        <Button type="submit" variant="secondary" disabled={busy} data-testid="extra-send">
          {busy && <Loader2 className="h-4 w-4 animate-spin" />} Tell us about this payment
        </Button>
      ) : (
        <Button type="submit" variant="secondary" disabled={busy || !changed || !cleanUpiReference(reference)} data-testid="upi-send-reference">
          {busy && <Loader2 className="h-4 w-4 animate-spin" />} {known ? "Correct the number" : "Send the number"}
        </Button>
      )}
    </form>
  );
}

/** The QR code as a PNG with the amount, name and UPI ID under it. False if this browser cannot do it. */
async function saveQr(qr: QrShape, lines: string[], filename: string): Promise<boolean> {
  try {
    const scale = 16;
    const side = qr.size * scale;
    const canvas = document.createElement("canvas");
    canvas.width = side;
    canvas.height = side + 40 * lines.length + 24;
    const c = canvas.getContext("2d")!;
    c.fillStyle = "#fff";
    c.fillRect(0, 0, canvas.width, canvas.height);
    c.fillStyle = "#000";
    c.textAlign = "center";
    lines.forEach((t, i) => {
      c.font = `${i === 0 ? "600 34px" : "28px"} system-ui, sans-serif`;
      c.fillText(t, side / 2, side + 24 + i * 40, side - 40);
    });
    c.scale(scale, scale);
    c.fill(new Path2D(qr.path));
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/png"));
    if (!blob) return false;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
    return true;
  } catch {
    return false;
  }
}
