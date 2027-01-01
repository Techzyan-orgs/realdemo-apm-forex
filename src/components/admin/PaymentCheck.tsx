"use client";
import { useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, Phone, SearchX } from "lucide-react";
import { postJson } from "@/components/admin/OrderActionDialogs";
import { useOrderChanged } from "@/components/admin/orderRowContext";
import { amountEffect, compareSender, explainRefusal, parseAmount } from "@/components/admin/paymentRules";
import { formatMoney } from "@/components/admin/pills";
import { Button } from "@/components/ui/Button";
import { Field, Input } from "@/components/ui/Field";
import { Modal } from "@/components/ui/Modal";
import { useToast } from "@/components/ui/Toast";
import type { OrderActions } from "@/lib/adminOrderActions";
import { cn, formatDateTime } from "@/lib/format";
import type { PaymentReport } from "@/lib/paymentFacts";

/**
 * UPI payments: the customer pays from their own app and presses "Done"; staff look in the shop's UPI app and
 * answer here with "Payment received" or "Not received". Nothing else marks such an order paid.
 */

type Order = { id: string; ref: string; mobile: string; actions: OrderActions };
type Received = NonNullable<OrderActions["paymentReceived"]>;

const CallCustomer = ({ mobile, className }: { mobile: string; className?: string }) => (
  <a href={`tel:${mobile}`} className={cn("inline-flex items-center gap-1 font-medium whitespace-nowrap text-accent num hover:underline", className)}>
    <Phone className="h-3.5 w-3.5" aria-hidden="true" /> Call {mobile}
  </a>
);

/**
 * Holds the open dialog, so it stays on screen while the order behind it is read again.
 * The dialog keeps what it was opened with: the server refuses if that is out of date.
 */
export function usePaymentCheck(order: Order) {
  const [dialog, setDialog] = useState<{ kind: "received"; data: Received } | { kind: "not"; report: PaymentReport } | null>(null);
  const changed = useOrderChanged();
  const { paymentReceived, paymentNotReceived } = order.actions;
  // refresh on close as well: after a refusal the order on screen is out of date
  const close = () => {
    setDialog(null);
    changed();
  };
  return {
    received: paymentReceived && (() => setDialog({ kind: "received", data: paymentReceived })),
    notReceived: paymentNotReceived && (() => setDialog({ kind: "not", report: paymentNotReceived.report })),
    dialog: (
      <>
        {dialog?.kind === "received" && <ReceivedDialog order={order} data={dialog.data} onClose={close} />}
        {dialog?.kind === "not" && <NotReceivedDialog order={order} report={dialog.report} onClose={close} />}
      </>
    ),
  };
}
type Check = ReturnType<typeof usePaymentCheck>;

export function PaymentButtons({ check, secondary = false }: { check: Check; secondary?: boolean }) {
  return (
    <>
      {check.received && (
        <Button size="sm" variant={secondary ? "secondary" : "primary"} onClick={check.received}>
          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" /> Payment received
        </Button>
      )}
      {check.notReceived && (
        <Button size="sm" variant="secondary" onClick={check.notReceived}>
          <SearchX className="h-3.5 w-3.5" aria-hidden="true" /> Not received
        </Button>
      )}
    </>
  );
}

/** For a row of a list: the two buttons, only while a reported payment waits to be checked. */
export function ReportedPaymentActions({ order }: { order: Order }) {
  const check = usePaymentCheck(order);
  return (
    <>
      {check.notReceived && <PaymentButtons check={check} />}
      {check.dialog}
    </>
  );
}

/** What the customer reported, next to what should have arrived. Renders nothing without a report. */
export function PaymentReportPanel({ order, check, className }: { order: Order; check: Check; className?: string }) {
  const data = order.actions.paymentReceived;
  const r = data?.report;
  if (!r) return null;
  const waiting = r.state === "CHECKING";
  const rows: [string, React.ReactNode][] = [
    ["Amount reported", <strong key="a" className="text-base num">{formatMoney(r.amountInr)}</strong>],
    ["Order total", <span key="t" className="num">{formatMoney(data.totalInr)}{data.totalInr !== r.amountInr && <strong className="text-danger"> · differs</strong>}</span>],
    ["Reported", formatDateTime(r.reportedAt)],
    ["UPI reference", <span key="r" className="num">{r.reference ?? "Not given"}</span>],
    ["Name given", r.payerName ?? "Not given"],
    ["Traveller", data.traveller ?? "Not known yet (no KYC)"],
    ...(r.notFoundAt ? ([["Not found on", formatDateTime(r.notFoundAt)], ["Staff note", r.notFoundReason ?? "-"]] as [string, string][]) : []),
  ];
  return (
    <section aria-label={waiting ? "Payment to check" : "Reported payment not found"} data-testid="payment-report" className={cn("min-w-0 rounded-xl border p-3", waiting ? "border-danger/30 bg-danger/5" : "border-line bg-surface", className)}>
      <h3 className={cn("text-sm font-semibold", waiting && "text-danger")}>{waiting ? "Payment to check" : "Reported payment not found"}</h3>
      <p className="mt-0.5">
        {waiting
          ? "The customer says they paid by UPI. Look for it in the shop's UPI app, then answer here. The order is not paid until you do."
          : "You did not find this payment. The customer sees that on their order page and can report it again. If the money turns up, press Payment received."}
        {data.afterCancel && <strong> This order is cancelled: money that arrived has to be returned.</strong>}
      </p>
      <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-2 @2xl:grid-cols-3 @4xl:grid-cols-6">
        {rows.map(([k, v]) => (
          <div key={k} className="min-w-0">
            <dt className="text-[11px] text-ink-muted">{k}</dt>
            <dd className="font-medium break-words">{v}</dd>
          </div>
        ))}
      </dl>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <PaymentButtons check={check} secondary={!waiting} />
        <CallCustomer mobile={order.mobile} className="ml-1" />
      </div>
    </section>
  );
}

/** KYC page: the report, or only the button while the order is unpaid. */
export function PaymentCheck({ order }: { order: Order }) {
  const check = usePaymentCheck(order);
  const reported = !!order.actions.paymentReceived?.report;
  return (
    <>
      <PaymentReportPanel order={order} check={check} className="text-sm" />
      {!reported && check.received && <UnreportedPayment check={check} />}
      {check.dialog}
    </>
  );
}

export const UnreportedPayment = ({ check }: { check: Check }) => (
  <div className="flex flex-wrap items-center gap-2">
    <PaymentButtons check={check} secondary />
    <span className="text-[11px] text-ink-muted">If it is in the shop&apos;s UPI app, though the customer did not report it.</span>
  </div>
);

/** A refusal that closes the form: the order moved on, so what the dialog shows no longer holds. */
function Stale({ message, onClose }: { message: string; onClose: () => void }) {
  return (
    <div className="flex flex-col gap-4 p-5">
      <p role="alert" className="rounded-xl border border-danger/30 bg-danger/5 p-3 text-sm">{message}</p>
      <div className="flex justify-end"><Button onClick={onClose}>Close and refresh</Button></div>
    </div>
  );
}

const FIELD_NAME = { amount: "amount", reference: "UPI reference", name: "sender's name" };

function ReceivedDialog({ order, data, onClose }: { order: Order; data: Received; onClose: () => void }) {
  const toast = useToast();
  const { report, totalInr, afterCancel, traveller } = data;
  const [amountText, setAmountText] = useState(String(report?.amountInr ?? totalInr));
  const [reference, setReference] = useState(report?.reference ?? "");
  const [sender, setSender] = useState("");
  const [seen, setSeen] = useState(false);
  const [busy, setBusy] = useState(false);
  const sending = useRef(false); // `busy` disables the button only after the next render
  const [error, setError] = useState<ReturnType<typeof explainRefusal> | null>(null);

  const amount = parseAmount(amountText);
  const effect = amount === null ? null : amountEffect(amount, totalInr, afterCancel);
  const names = compareSender(sender, traveller);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (sending.current || amount === null) return;
    sending.current = true;
    setBusy(true);
    setError(null);
    const { ok, json } = await postJson(`/api/admin/orders/${order.id}/payment-received`, { amount_inr: amount, reference, payer_name: sender });
    sending.current = false;
    setBusy(false);
    if (!ok) return setError(explainRefusal(json.error));
    const next = [
      json.refundDueInr ? `The order is cancelled. Refund due: ${formatMoney(json.refundDueInr)}.` : "",
      json.balanceDueInr ? `Balance due: ${formatMoney(json.balanceDueInr)}.` : "",
      json.excessPaidInr ? `To be returned: ${formatMoney(json.excessPaidInr)}.` : "",
      json.payerCheck === "MISMATCH" && !afterCancel ? "The sender's name differs from the KYC. Check who paid." : "",
    ].filter(Boolean).join(" ");
    toast({ title: `Payment of ${formatMoney(amount)} recorded - ${order.ref}`, description: next || undefined, tone: "success" });
    onClose();
  }

  const title = "Payment received";
  if (error?.stale)
    return (
      <Modal open onOpenChange={(o) => !o && onClose()} title={title} description={`Order ${order.ref}`} size="md" mobileSheet={false}>
        <Stale message={error.message} onClose={onClose} />
      </Modal>
    );
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title={title} description={`Order ${order.ref} · Copy the details from the shop's UPI app. This cannot be undone.`} size="md" mobileSheet={false}>
      <form onSubmit={submit} className="flex flex-col gap-4 p-5">
        {afterCancel && (
          <p className="flex items-start gap-2 rounded-xl border border-warn/20 bg-warn-soft p-3 text-sm">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warn" aria-hidden="true" />
            <span>This order is <strong>cancelled</strong> and stays cancelled. Recording the payment makes it <strong>Refund due</strong>.</span>
          </p>
        )}
        <Field
          label="Amount received (INR)"
          required
          error={error?.field === "amount" ? error.message : undefined}
          hint={`Order total ${formatMoney(totalInr)}${report ? ` · customer reported ${formatMoney(report.amountInr)} on ${formatDateTime(report.reportedAt)}` : ""}`}
        >
          {({ id, describedBy, invalid }) => <Input id={id} aria-describedby={describedBy} aria-invalid={invalid} inputMode="decimal" autoComplete="off" className="num" value={amountText} onChange={(e) => setAmountText(e.target.value)} required />}
        </Field>
        <p aria-live="polite" className={cn("-mt-3 text-sm empty:hidden", effect?.kind === "EXACT" ? "text-success" : "font-medium text-danger")} data-testid="amount-effect">
          {!effect ? "Enter the amount in rupees, for example 47604.50."
            : effect.kind === "EXACT" ? "This is the full order total."
            : effect.kind === "REFUND_DUE" ? `Refund due will be ${formatMoney(effect.inr)}.`
            : effect.kind === "BALANCE_DUE" ? `${formatMoney(effect.inr)} less than the total. The order will show a balance due, to be collected before the forex is released.`
            : `${formatMoney(effect.inr)} more than the total. The order will show it as overpaid, to be returned before the forex is released.`}
        </p>

        <Field label="UPI reference (UTR)" required error={error?.field === "reference" ? error.message : undefined} hint={report?.reference ? "Filled in by the customer. Check it against the UPI app." : "The 12-digit number of this payment in the UPI app."}>
          {({ id, describedBy, invalid }) => <Input id={id} aria-describedby={describedBy} aria-invalid={invalid} autoComplete="off" className="num" value={reference} onChange={(e) => setReference(e.target.value)} maxLength={80} required />}
        </Field>

        <fieldset className="flex flex-col gap-3 rounded-xl border border-line p-3">
          <legend className="px-1 text-xs font-semibold uppercase tracking-wide text-ink-muted">Who paid</legend>
          <p className="text-sm"><strong>Check that the money came from the traveller&apos;s own bank account. Payments by someone else must be rejected.</strong></p>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="min-w-0">
              <p className="text-sm font-medium">Traveller</p>
              <p className="mt-1.5 flex min-h-11 items-center rounded-xl border border-line bg-bg px-3 py-2 text-[15px] font-semibold break-words" data-testid="traveller">{traveller ?? "Not known yet (no KYC)"}</p>
            </div>
            <Field label="Sender in the UPI app" required error={error?.field === "name" ? error.message : undefined} hint="Exactly as shown there. If it shows only a UPI ID, enter that.">
              {({ id, describedBy, invalid }) => <Input id={id} aria-describedby={describedBy} aria-invalid={invalid} autoComplete="off" value={sender} onChange={(e) => setSender(e.target.value)} maxLength={120} required />}
            </Field>
          </div>
          {report?.payerName && <p className="text-xs text-ink-muted">Name the customer typed when paying: {report.payerName}</p>}
          <div aria-live="polite" className="text-sm empty:hidden">
            {names === "SAME" && <p className="text-success">Same name as the traveller.</p>}
            {names === "DIFFERENT" && <OtherPayer afterCancel={afterCancel} />}
            {!traveller && !afterCancel && <p className="text-ink-muted">The sender will be compared with the traveller&apos;s name when the KYC comes in.</p>}
          </div>
        </fieldset>

        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-0.5" checked={seen} onChange={(e) => setSeen(e.target.checked)} />
          I have seen this payment in the shop&apos;s UPI app
        </label>
        <p aria-live="polite" className="text-sm text-danger empty:hidden">{error && (error.field ? `Not saved. Check the ${FIELD_NAME[error.field]} above.` : error.message)}</p>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Close</Button>
          <Button type="submit" disabled={busy || !seen || amount === null || reference.trim().length < 4 || sender.trim().length < 2}>{busy ? "Saving…" : "Record payment"}</Button>
        </div>
      </form>
    </Modal>
  );
}

/** The name in the UPI app is not the traveller's: nothing is rejected by itself, so say what to do. */
function OtherPayer({ afterCancel }: { afterCancel: boolean }) {
  return (
    <div className="rounded-xl border border-danger/20 bg-danger/5 p-3">
      <p className="font-semibold text-danger">This is not the traveller&apos;s name.</p>
      {afterCancel ? (
        <p className="mt-1">Record it with the sender&apos;s name as shown. The order is already cancelled, so the money becomes Refund due.</p>
      ) : (
        <ul className="mt-1 list-disc pl-4">
          <li><strong>Someone else paid:</strong> record it with the sender&apos;s name, then cancel the order. It then shows Refund due. Do not hand over the forex.</li>
          <li><strong>Same person, spelled differently:</strong> record it, then press Confirm same person on the order.</li>
        </ul>
      )}
    </div>
  );
}

function NotReceivedDialog({ order, report, onClose }: { order: Order; report: PaymentReport; onClose: () => void }) {
  const toast = useToast();
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const sending = useRef(false); // `busy` disables the button only after the next render
  const [error, setError] = useState<ReturnType<typeof explainRefusal> | null>(null);
  const cancelled = !!order.actions.paymentReceived?.afterCancel;
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setError(null);
    const { ok, json } = await postJson(`/api/admin/orders/${order.id}/payment-not-received`, { report: report.version, reason });
    sending.current = false;
    setBusy(false);
    if (!ok) return setError(explainRefusal(json.error));
    toast({ title: `Marked as not received - ${order.ref}`, description: "The customer's order page now says that we could not find it.", tone: "success" });
    onClose();
  }
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title="Payment not received" description={`Order ${order.ref}`} size="sm" mobileSheet={false}>
      {error?.stale ? (
        <Stale message={error.message} onClose={onClose} />
      ) : (
        <form onSubmit={submit} className="flex flex-col gap-4 p-5">
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 rounded-xl border border-line bg-bg p-3 text-sm">
            <dt className="text-ink-muted">Reported</dt>
            <dd className="font-semibold num">{formatMoney(report.amountInr)} · {formatDateTime(report.reportedAt)}</dd>
            <dt className="text-ink-muted">Reference</dt>
            <dd className="font-semibold break-words num">{report.reference ?? "Not given"}</dd>
            <dt className="text-ink-muted">Name given</dt>
            <dd className="font-semibold break-words">{report.payerName ?? "Not given"}</dd>
          </dl>
          <div className="rounded-xl border border-warn/20 bg-warn-soft p-3 text-sm">
            <p><strong>Call the customer first.</strong> A UPI payment can take a while to appear, and they can read you the reference number from their app.</p>
            <CallCustomer mobile={order.mobile} className="mt-1.5" />
          </div>
          <p className="text-sm">
            <strong>The customer will see</strong> that we could not find this payment, that they should not pay again if the money left their account, and how to send us the UPI reference or call us.
            {!cancelled && " They can also pay again."}
          </p>
          <Field label="Reason" optional hint="Only staff see this. The customer does not.">
            {({ id, describedBy }) => (
              <textarea id={id} aria-describedby={describedBy} rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} className="w-full rounded-xl border border-line bg-surface p-3 text-sm focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20" />
            )}
          </Field>
          <p aria-live="polite" className="text-sm text-danger empty:hidden">{error?.message}</p>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={onClose}>Close</Button>
            <Button type="submit" variant="danger" disabled={busy}>{busy ? "Saving…" : "Mark as not received"}</Button>
          </div>
        </form>
      )}
    </Modal>
  );
}
