"use client";
import { useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, Phone, SearchX, Undo2 } from "lucide-react";
import { postJson } from "@/components/admin/OrderActionDialogs";
import { useOrderChanged } from "@/components/admin/orderRowContext";
import { amountEffect, compareSender, differenceText, explainRefusal, parseAmount } from "@/components/admin/paymentRules";
import { formatMoney } from "@/components/admin/pills";
import { Button } from "@/components/ui/Button";
import { Field, Input } from "@/components/ui/Field";
import { Modal } from "@/components/ui/Modal";
import { useToast } from "@/components/ui/Toast";
import type { OrderActions } from "@/lib/adminOrderActions";
import { cn, formatDateTime } from "@/lib/format";
import type { ExtraPayment, PaymentReport } from "@/lib/paymentFacts";

/**
 * UPI payments: the customer pays from their own app and presses "Done"; staff look in the shop's UPI app and
 * answer here with "Payment received" or "Not received". Nothing else marks such an order paid.
 * On an order that is already paid the same steps are about ANOTHER payment: it is kept beside the order's own
 * and has to be returned.
 */

type Order = { id: string; ref: string; mobile: string; actions: OrderActions };
type Own = NonNullable<OrderActions["paymentReceived"]>;
type Another = NonNullable<OrderActions["extraPaymentReceived"]>;
/** never both: an order is either waiting for its payment, or has it */
type Received = (Own & { another: null }) | { report: PaymentReport | null; traveller: string | null; another: Another };
const receivable = ({ paymentReceived: own, extraPaymentReceived: another }: OrderActions): Received | null =>
  own ? { ...own, another: null } : another ? { report: another.report, traveller: another.traveller, another } : null;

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
  const { paymentNotReceived } = order.actions;
  const data = receivable(order.actions);
  // refresh on close as well: after a refusal the order on screen is out of date
  const close = () => {
    setDialog(null);
    changed();
  };
  return {
    another: !!data?.another,
    received: data && (() => setDialog({ kind: "received", data })),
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

export function PaymentButtons({ check, secondary = false, short = false }: { check: Check; secondary?: boolean; /** in a narrow table column */ short?: boolean }) {
  return (
    <>
      {check.received && (
        <Button size="sm" variant={secondary ? "secondary" : "primary"} onClick={check.received}>
          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" /> {!check.another ? "Payment received" : check.notReceived ? `Another ${short ? "" : "payment "}received` : "Record another payment"}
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

/** For a row of a list: the two buttons while a reported payment waits to be checked; "Payment received" on an open order with a simulated payment. */
export function ReportedPaymentActions({ order }: { order: Order }) {
  const check = usePaymentCheck(order);
  const own = order.actions.paymentReceived;
  return (
    <>
      {(check.notReceived || (own?.replacesSimulated && !own.afterCancel && !own.afterHandOver)) && <PaymentButtons check={check} short />}
      {check.dialog}
    </>
  );
}

const waiting = (r: PaymentReport) => r.state === "CHECKING";

/** What the customer reported, next to what should have arrived. Renders nothing without a report. */
export function PaymentReportPanel({ order, check, className }: { order: Order; check: Check; className?: string }) {
  const data = receivable(order.actions);
  const r = data?.report;
  if (!r) return null;
  const { another } = data;
  const title = another ? (waiting(r) ? "Payment to check: another payment on a paid order" : "Other reported payment not found") : waiting(r) ? "Payment to check" : "Reported payment not found";
  const difference = differenceText(r, formatMoney);
  const settle = order.actions.settle;
  const rows: [string, React.ReactNode][] = [
    ["Amount reported", r.amountInr === null ? "Not stated" : <strong key="a" className="text-base num">{formatMoney(r.amountInr)}</strong>],
    another
      ? ["Already recorded", <span key="o" className="num">{formatMoney(another.own.amountInr)}{another.own.reference && ` · ${another.own.reference}`}</span>]
      : ["Order total", <span key="t" className="num">{formatMoney(data.totalInr)}{difference && <strong className="text-danger"> · differs</strong>}</span>],
    ["Reported", formatDateTime(r.reportedAt)],
    ["UPI reference", <span key="r" className="num">{r.reference ?? "Not given"}</span>],
    ["Name given", r.payerName ?? "Not given"],
    ["Traveller", data.traveller ?? "Not known yet (no KYC)"],
    ...(r.notFoundAt ? ([["Not found on", formatDateTime(r.notFoundAt)], ["Staff note", r.notFoundReason ?? "-"]] as [string, string][]) : []),
  ];
  return (
    <section aria-label={title} data-testid="payment-report" className={cn("min-w-0 rounded-xl border p-3", waiting(r) ? "border-danger/30 bg-danger/5" : "border-line bg-surface", className)}>
      <h3 className={cn("text-sm font-semibold", waiting(r) && "text-danger")}>{title}</h3>
      <p className="mt-0.5">
        {another
          ? waiting(r)
            ? <><strong>This order is already paid.</strong> The customer now reports a second payment. Look in the shop&apos;s UPI app for another entry with its own reference number, then answer here. The order itself does not change.</>
            : "You did not find this other payment. The order's own payment is not affected. If the money turns up, record it as another payment."
          : waiting(r)
          ? `The customer says they paid by UPI${r.amountInr === null ? "; amount not stated" : ""}. Look for it in the shop's UPI app, then answer here with the amount that really arrived. The order is not paid until you do.`
          : "You did not find this payment. The customer sees that on their order page and can report it again. If the money turns up, press Payment received."}
        {!another && data.afterCancel && <strong> This order is cancelled: money that arrived has to be returned.</strong>}
      </p>
      {difference && <p className="mt-1" data-testid="difference"><strong>{difference}</strong> Record the amount that really arrived.</p>}
      {another && settle?.kind === "COLLECT" && <p className="mt-1"><strong>A balance of {formatMoney(settle.amountInr)} is due on this order.</strong> If this payment is that balance, use Settle balance and tick that it is the reported payment.</p>}
      <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-2 @2xl:grid-cols-3 @4xl:grid-cols-6">
        {rows.map(([k, v]) => (
          <div key={k} className="min-w-0">
            <dt className="text-[11px] text-ink-muted">{k}</dt>
            <dd className="font-medium break-words">{v}</dd>
          </div>
        ))}
      </dl>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <PaymentButtons check={check} secondary={!waiting(r)} />
        <CallCustomer mobile={order.mobile} className="ml-1" />
      </div>
    </section>
  );
}

/** KYC page: the report and the extra payments, or only the button. */
export function PaymentCheck({ order, extras }: { order: Order; extras: ExtraPayment[] }) {
  const check = usePaymentCheck(order);
  const reported = !!receivable(order.actions)?.report;
  return (
    <>
      <PaymentReportPanel order={order} check={check} className="text-sm" />
      <ExtraPaymentsPanel order={order} extras={extras} check={check} className="text-sm" />
      {!reported && !extras.length && check.received && <UnreportedPayment check={check} />}
      {check.dialog}
    </>
  );
}

export const UnreportedPayment = ({ check }: { check: Check }) => (
  <div className="flex flex-wrap items-center gap-2">
    <PaymentButtons check={check} secondary />
    <span className="text-[11px] text-ink-muted">{check.another ? "Only if the shop's UPI app shows one more payment for this order." : "If it is in the shop's UPI app, though the customer did not report it."}</span>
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
  const { report, traveller, another } = data;
  const own = data.another ? null : data;
  const afterCancel = !!own?.afterCancel;
  const difference = report && differenceText(report, formatMoney);
  // always empty: staff must type what really arrived, not confirm the total
  const [amountText, setAmountText] = useState("");
  const [reference, setReference] = useState(report?.reference ?? "");
  const [sender, setSender] = useState("");
  const [seen, setSeen] = useState(false);
  const [busy, setBusy] = useState(false);
  const sending = useRef(false); // `busy` disables the button only after the next render
  const [error, setError] = useState<ReturnType<typeof explainRefusal> | null>(null);

  const amount = parseAmount(amountText);
  const effect = amount === null || !own ? null : amountEffect(amount, own.totalInr, afterCancel);
  const names = compareSender(sender, traveller);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (sending.current || amount === null) return;
    sending.current = true;
    setBusy(true);
    setError(null);
    const { ok, json } = await postJson(`/api/admin/orders/${order.id}/${another ? "extra-payment-received" : "payment-received"}`, {
      amount_inr: amount, reference, payer_name: sender, ...(another ? { report: another.reportVersion } : {}),
    });
    sending.current = false;
    setBusy(false);
    if (!ok) return setError(explainRefusal(json.error));
    const next = [
      another ? `The order itself has not changed. To be returned: ${formatMoney(json.extraToReturnInr ?? amount)}.` : "",
      json.refundDueInr ? `The order is cancelled. Refund due: ${formatMoney(json.refundDueInr)}.` : "",
      json.balanceDueInr ? `Balance due: ${formatMoney(json.balanceDueInr)}.` : "",
      json.excessPaidInr ? `To be returned: ${formatMoney(json.excessPaidInr)}.` : "",
      json.payerCheck === "MISMATCH" && !afterCancel && !own?.afterHandOver ? "The sender's name differs from the KYC. Check who paid." : "",
    ].filter(Boolean).join(" ");
    toast({ title: `${another ? "Another payment" : "Payment"} of ${formatMoney(amount)} recorded - ${order.ref}`, description: next || undefined, tone: "success" });
    onClose();
  }

  const title = another ? "Another payment received" : "Payment received";
  if (error?.stale)
    return (
      <Modal open onOpenChange={(o) => !o && onClose()} title={title} description={`Order ${order.ref}`} size="md" mobileSheet={false}>
        <Stale message={error.message} onClose={onClose} />
      </Modal>
    );
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title={title} description={`Order ${order.ref} · Copy the details from the shop's UPI app. This cannot be undone.`} size="md" mobileSheet={false}>
      <form onSubmit={submit} className="flex flex-col gap-4 p-5">
        {another && (
          <div className="flex items-start gap-2 rounded-xl border border-danger/20 bg-danger/5 p-3 text-sm">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-danger" aria-hidden="true" />
            <div className="min-w-0">
              <p><strong className="text-danger">This order is already paid.</strong> Recorded: <strong className="num">{formatMoney(another.own.amountInr)}</strong>{another.own.reference && <>, reference <strong className="inline-block max-w-full break-words num">{another.own.reference}</strong></>}.</p>
              <p className="mt-1">Record here only a second entry in the UPI app with a different reference number. It is listed as money to return and changes nothing else on the order.</p>
            </div>
          </div>
        )}
        {own?.replacesSimulated && !afterCancel && <p className="text-sm">This takes the place of the simulated payment.{own.afterHandOver ? " The order is already handed over and stays completed." : ""}</p>}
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
          hint={[
            own && `Order total ${formatMoney(own.totalInr)}`,
            report && `${own ? "customer" : "Customer"} ${report.amountInr === null ? `says they paid on ${formatDateTime(report.reportedAt)}, amount not stated` : `reported ${formatMoney(report.amountInr)} on ${formatDateTime(report.reportedAt)}`}`,
          ].filter(Boolean).join(" · ") || "The amount of this second payment in the UPI app."}
        >
          {({ id, describedBy, invalid }) => <Input id={id} aria-describedby={describedBy} aria-invalid={invalid} inputMode="decimal" autoComplete="off" className="num" value={amountText} onChange={(e) => setAmountText(e.target.value)} required />}
        </Field>
        {difference && <p className="-mt-3 text-sm"><strong>{difference}</strong> Enter the amount that really arrived in the UPI app.</p>}
        <p aria-live="polite" className={cn("-mt-3 text-sm empty:hidden", another || effect?.kind === "EXACT" ? "text-success" : "font-medium text-danger")} data-testid="amount-effect">
          {amount === null ? amountText.trim() && "Enter the amount in rupees, for example 47604.50."
            : !effect ? `${formatMoney(amount)} will be listed as money to return.`
            : effect.kind === "EXACT" ? "This is the full order total."
            : effect.kind === "REFUND_DUE" ? `Refund due will be ${formatMoney(effect.inr)}.`
            : effect.kind === "BALANCE_DUE" ? `${formatMoney(effect.inr)} less than the total. The order will show a balance due${own?.afterHandOver ? "." : ", to be collected before the forex is released."}`
            : `${formatMoney(effect.inr)} more than the total. The order will show it as overpaid${own?.afterHandOver ? "." : ", to be returned before the forex is released."}`}
        </p>

        <Field label="UPI reference (UTR)" required error={error?.field === "reference" ? error.message : undefined} hint={report?.reference ? "Filled in by the customer. Check it against the UPI app." : "The 12-digit number of this payment in the UPI app."}>
          {({ id, describedBy, invalid }) => <Input id={id} aria-describedby={describedBy} aria-invalid={invalid} autoComplete="off" className="num" value={reference} onChange={(e) => setReference(e.target.value)} maxLength={80} required />}
        </Field>

        <fieldset className="flex flex-col gap-3 rounded-xl border border-line p-3">
          <legend className="px-1 text-xs font-semibold uppercase tracking-wide text-ink-muted">Who paid</legend>
          {!another && <p className="text-sm"><strong>Check that the money came from the traveller&apos;s own bank account. Payments by someone else must be rejected.</strong></p>}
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
            {names === "DIFFERENT" && (own ? <OtherPayer closed={afterCancel ? "CANCELLED" : own.afterHandOver ? "HANDED_OVER" : null} /> : <p>This is not the traveller&apos;s name. Record it as shown: it says whose money has to be returned.</p>)}
            {!traveller && own && !afterCancel && <p className="text-ink-muted">The sender will be compared with the traveller&apos;s name when the KYC comes in.</p>}
          </div>
        </fieldset>

        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-0.5" checked={seen} onChange={(e) => setSeen(e.target.checked)} />
          {another ? "I have seen this second payment in the shop's UPI app" : "I have seen this payment in the shop's UPI app"}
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
function OtherPayer({ closed }: { closed: "CANCELLED" | "HANDED_OVER" | null }) {
  return (
    <div className="rounded-xl border border-danger/20 bg-danger/5 p-3">
      <p className="font-semibold text-danger">This is not the traveller&apos;s name.</p>
      {closed === "HANDED_OVER" ? (
        <p className="mt-1">Record it with the sender&apos;s name as shown. The forex is already handed over, so the order can no longer be cancelled: tell the shop&apos;s owner.</p>
      ) : closed ? (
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
  const { extra } = report;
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
    <Modal open onOpenChange={(o) => !o && onClose()} title={extra ? "Other payment not received" : "Payment not received"} description={`Order ${order.ref}`} size="sm" mobileSheet={false}>
      {error?.stale ? (
        <Stale message={error.message} onClose={onClose} />
      ) : (
        <form onSubmit={submit} className="flex flex-col gap-4 p-5">
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 rounded-xl border border-line bg-bg p-3 text-sm">
            <dt className="text-ink-muted">Reported</dt>
            <dd className="font-semibold num">{report.amountInr === null ? "Amount not stated" : formatMoney(report.amountInr)} · {formatDateTime(report.reportedAt)}</dd>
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
            {extra && "This is about the second payment only. The order stays paid. "}
            <strong>The customer will see</strong> that {extra && "their order is already paid, that "}we could not find this {extra && "other "}payment, that they should not pay again{!extra && " if the money left their account"}, and how to send us the UPI reference or call us.
            {!cancelled && !extra && " They can also pay again."}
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

/** Other payments on a paid order: what came in, from whom, who recorded it, and what still has to go back. Apart from the order's own refund. */
export function ExtraPaymentsPanel({ order, extras, check, className }: { order: Order; extras: ExtraPayment[]; check: Check; className?: string }) {
  const [returning, setReturning] = useState<ExtraPayment | null>(null);
  const changed = useOrderChanged();
  const open = order.actions.extraPaymentsToReturn;
  if (!extras.length && !returning) return null;
  const total = Math.round(open.reduce((n, e) => n + e.amountInr, 0) * 100) / 100;
  const { refund } = order.actions;
  return (
    <section aria-label="Extra payments" data-testid="extra-payments" className={cn("min-w-0 rounded-xl border p-3", total ? "border-danger/30 bg-danger/5" : "border-line bg-surface", className)}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h3 className="text-sm font-semibold">Extra payments</h3>
        <p className="font-semibold num" data-testid="extra-to-return">{total ? <span className="text-danger">To return: {formatMoney(total)}</span> : "All returned"}</p>
      </div>
      <p className="mt-0.5">Received on top of the order&apos;s own payment.{refund && <> The refund of the order itself, <strong className="num">{formatMoney(refund.amountInr)}</strong>, is separate and not part of this total.</>}</p>
      <ul className="mt-2 flex flex-col gap-2">
        {extras.map((e) => (
          <li key={e.id} className="flex flex-wrap items-start gap-x-4 gap-y-2 rounded-lg border border-line bg-surface p-2.5">
            <dl className="grid min-w-0 flex-1 basis-64 grid-cols-2 gap-x-4 gap-y-2 @2xl:grid-cols-4">
              {(
                [
                  ["Amount", <strong key="a" className="text-base num">{formatMoney(e.amountInr)}</strong>],
                  ["Sender", e.payerName ?? "Not recorded"],
                  ["UPI reference", <span key="r" className="num">{e.reference}</span>],
                  ["Recorded by", `${e.receivedBy}, ${formatDateTime(e.receivedAt)}`],
                  ...(e.returnedAt ? [["Returned", formatDateTime(e.returnedAt)], ["Bank reference", <span key="b" className="num">{e.returnReference ?? "-"}</span>], ["Return recorded by", e.returnedBy ?? "-"]] : []),
                ] as [string, React.ReactNode][]
              ).map(([k, v]) => (
                <div key={k} className="min-w-0">
                  <dt className="text-[11px] text-ink-muted">{k}</dt>
                  <dd className="font-medium break-words">{v}</dd>
                </div>
              ))}
            </dl>
            {e.returnedAt ? (
              <span className="inline-flex items-center gap-1 font-medium text-success"><CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" /> Returned</span>
            ) : (
              <Button size="sm" variant="secondary" onClick={() => setReturning(e)}><Undo2 className="h-3.5 w-3.5" aria-hidden="true" /> Record as returned</Button>
            )}
          </li>
        ))}
      </ul>
      {check.received && check.another && !check.notReceived && <div className="mt-3"><UnreportedPayment check={check} /></div>}
      {returning && (
        <ReturnedDialog
          order={order}
          extra={returning}
          onClose={() => {
            setReturning(null);
            changed();
          }}
        />
      )}
    </section>
  );
}

/** Records a return staff already made. Set once, like the refund of a cancelled order. */
function ReturnedDialog({ order, extra, onClose }: { order: Order; extra: ExtraPayment; onClose: () => void }) {
  const toast = useToast();
  const [reference, setReference] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const sending = useRef(false); // `busy` disables the button only after the next render
  const [error, setError] = useState<ReturnType<typeof explainRefusal> | null>(null);
  const amount = formatMoney(extra.amountInr);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setError(null);
    const { ok, json } = await postJson(`/api/admin/orders/${order.id}/extra-payment-returned`, { extra_payment_id: extra.id, reference });
    sending.current = false;
    setBusy(false);
    if (!ok) return setError(explainRefusal(json.error));
    toast({ title: `Extra payment of ${amount} recorded as returned - ${order.ref}`, description: json.extraToReturnInr ? `Still to return: ${formatMoney(json.extraToReturnInr)}.` : undefined, tone: "success" });
    onClose();
  }
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title="Extra payment returned" description={`Order ${order.ref} · This cannot be undone.`} size="sm" mobileSheet={false}>
      {error?.stale ? (
        <Stale message={error.message} onClose={onClose} />
      ) : (
        <form onSubmit={submit} className="flex flex-col gap-4 p-5">
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 rounded-xl border border-line bg-bg p-3 text-sm">
            <dt className="text-ink-muted">Extra payment</dt>
            <dd className="text-xl leading-6 font-bold num">{amount}</dd>
            <dt className="text-ink-muted">Sender</dt>
            <dd className="font-semibold break-words">{extra.payerName ?? "Not recorded"}</dd>
            <dt className="text-ink-muted">UPI reference</dt>
            <dd className="font-semibold break-words num">{extra.reference}</dd>
          </dl>
          {order.actions.refund && <p className="text-sm">This is only the extra payment. The refund of the order itself is recorded with <strong>Mark refund as sent</strong>.</p>}
          <p className="flex items-start gap-2 rounded-xl border border-warn/20 bg-warn-soft p-3 text-sm">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warn" aria-hidden="true" />
            <span><strong>The app does not send the money.</strong> Send it from your bank first, then record it here.</span>
          </p>
          <Field label="Bank reference (UTR) of the return" required error={error?.field === "reference" ? error.message : undefined} hint="4 to 60 characters. The customer sees it on their order page.">
            {({ id, describedBy, invalid }) => <Input id={id} aria-describedby={describedBy} aria-invalid={invalid} value={reference} onChange={(e) => setReference(e.target.value)} maxLength={60} autoComplete="off" required />}
          </Field>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-0.5" checked={sent} onChange={(e) => setSent(e.target.checked)} />
            I have sent back {amount}
          </label>
          <p aria-live="polite" className="text-sm text-danger empty:hidden">{error && !error.field && error.message}</p>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={onClose}>Close</Button>
            <Button type="submit" disabled={busy || !sent || reference.trim().length < 4}>{busy ? "Saving…" : "Record as returned"}</Button>
          </div>
        </form>
      )}
    </Modal>
  );
}
