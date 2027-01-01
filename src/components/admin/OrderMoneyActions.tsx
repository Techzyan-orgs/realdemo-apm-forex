"use client";
import { useState } from "react";
import { AlertTriangle, IndianRupee, Undo2, UserCheck } from "lucide-react";
import { postJson } from "@/components/admin/OrderActionDialogs";
import { useOrderChanged } from "@/components/admin/orderRowContext";
import { explainRefusal } from "@/components/admin/paymentRules";
import { formatMoney, SimulatedPaymentWarning } from "@/components/admin/pills";
import { Button } from "@/components/ui/Button";
import { Field, Input } from "@/components/ui/Field";
import { Modal } from "@/components/ui/Modal";
import { useToast } from "@/components/ui/Toast";
import type { OrderActions } from "@/lib/adminOrderActions";
import { formatDateTime } from "@/lib/format";
import type { PaymentReport } from "@/lib/paymentFacts";

type Order = { id: string; ref: string; actions: OrderActions };
type DialogProps<T> = { order: Order; data: T; onClose: () => void };

/**
 * "Confirm same person", "Settle balance" and "Mark refund as sent" for one order, shown only while the server accepts them.
 * An open dialog keeps the names / amount it was opened with: the server refuses if they changed.
 */
export function OrderMoneyActions({ order, withdraw = false }: { order: Order; withdraw?: boolean }) {
  const { confirmPayer, withdrawPayer, settle, refund } = order.actions;
  const [dialog, setDialog] = useState<
    | { kind: "payer"; data: NonNullable<OrderActions["confirmPayer"]>; confirm: boolean }
    | { kind: "settle"; data: NonNullable<OrderActions["settle"]> }
    | { kind: "refund"; data: NonNullable<OrderActions["refund"]> }
    | null
  >(null);
  const changed = useOrderChanged();
  // refresh on close as well: after a refusal the row on screen is out of date
  const close = () => {
    setDialog(null);
    changed();
  };
  return (
    <>
      {confirmPayer && (
        <Button size="sm" variant="secondary" onClick={() => setDialog({ kind: "payer", data: confirmPayer, confirm: true })}>
          <UserCheck className="h-3.5 w-3.5" /> Confirm same person
        </Button>
      )}
      {withdraw && withdrawPayer && (
        <Button size="sm" variant="secondary" onClick={() => setDialog({ kind: "payer", data: withdrawPayer, confirm: false })}>
          Withdraw confirmation
        </Button>
      )}
      {settle && (
        <Button size="sm" variant="secondary" onClick={() => setDialog({ kind: "settle", data: settle })}>
          <IndianRupee className="h-3.5 w-3.5" /> {settle.kind === "COLLECT" ? "Settle balance" : "Settle excess"}
        </Button>
      )}
      {refund && (
        <Button size="sm" variant="secondary" onClick={() => setDialog({ kind: "refund", data: refund })}>
          <Undo2 className="h-3.5 w-3.5" /> Mark refund as sent
        </Button>
      )}
      {dialog?.kind === "payer" && <PayerDialog order={order} data={dialog.data} confirm={dialog.confirm} onClose={close} />}
      {dialog?.kind === "settle" && <SettleDialog order={order} data={dialog.data} onClose={close} />}
      {dialog?.kind === "refund" && <RefundDialog order={order} data={dialog.data} onClose={close} />}
    </>
  );
}

/** PAY-2: both names side by side. */
function PayerDialog({ order, data, confirm, onClose }: DialogProps<{ payerName: string; kycName: string }> & { confirm: boolean }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function submit() {
    setBusy(true);
    setError(null);
    const { ok, json } = await postJson(
      `/api/admin/orders/${order.id}`,
      { payer_matches_applicant: confirm, payer_name: data.payerName, kyc_name: data.kycName },
      "PATCH",
    );
    setBusy(false);
    if (!ok) return setError(json.error?.message ?? "Not saved");
    toast({ title: confirm ? `Payer confirmed - ${order.ref}` : `Payer confirmation withdrawn - ${order.ref}`, tone: "success" });
    onClose();
  }
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title={confirm ? "Is this the same person?" : "Withdraw the payer confirmation"} description={`Order ${order.ref}`} size="md" mobileSheet={false}>
      <div className="flex flex-col gap-4 p-5">
        <dl className="grid gap-2 sm:grid-cols-2">
          {[
            ["Name of the payer", data.payerName],
            ["Name on the KYC", data.kycName],
          ].map(([k, v]) => (
            <div key={k} className="min-w-0 rounded-xl border border-line bg-bg p-3">
              <dt className="text-xs text-ink-muted">{k}</dt>
              <dd className="mt-0.5 text-base font-semibold break-words">{v}</dd>
            </div>
          ))}
        </dl>
        {confirm ? (
          <>
            <p className="text-sm">
              <strong>Confirm only if both names are the traveller</strong>, spelled differently: an initial, another spelling or a changed surname. Your confirmation is recorded in the audit log.
            </p>
            <p className="flex items-start gap-2 rounded-xl border border-danger/20 bg-danger/5 p-3 text-sm">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-danger" aria-hidden="true" />
              <span><strong className="text-danger">Someone else paid? Do not confirm.</strong> The payment must come from the traveller&apos;s own bank account. Close this and cancel the order: it then shows Refund due.</span>
            </p>
          </>
        ) : (
          <p className="text-sm">The order cannot be released until the payer is confirmed again.</p>
        )}
        <p aria-live="polite" className="text-sm text-danger">{error}</p>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Close</Button>
          <Button variant={confirm ? "primary" : "danger"} onClick={submit} disabled={busy}>
            {busy ? "Saving…" : confirm ? "Yes, same person" : "Withdraw confirmation"}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

function SettleDialog({ order, data, onClose }: DialogProps<NonNullable<OrderActions["settle"]>>) {
  const toast = useToast();
  const { report } = data;
  const [reference, setReference] = useState("");
  const [answers, setAnswers] = useState(false);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const collect = data.kind === "COLLECT";
  const amount = formatMoney(data.amountInr);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const { ok, json } = await postJson(`/api/admin/orders/${order.id}/settle-balance`, { reference, kind: data.kind, amount_inr: data.amountInr, report: answers ? report!.version : null });
    setBusy(false);
    if (!ok) return setError(json.error?.fields?.reference ?? json.error?.message ?? "Not saved");
    toast({ title: `${collect ? "Balance" : "Excess"} of ${amount} settled - ${order.ref}`, tone: "success" });
    onClose();
  }
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title={collect ? "Settle the balance due" : "Settle the excess paid"} description={`Order ${order.ref}`} size="sm" mobileSheet={false}>
      <form onSubmit={submit} className="flex flex-col gap-4 p-5">
        <div className="rounded-xl border border-line bg-bg p-3">
          <p className="text-xs text-ink-muted">{collect ? "The customer still owes" : "The customer paid too much by"}</p>
          <p className="text-xl font-bold num">{amount}</p>
        </div>
        <p className="text-sm">
          The customer paid {collect ? "less" : "more"} than the order total, or the KYC details changed the total afterwards.{" "}
          {collect ? "Collect this amount first, then record it here." : "Return this amount first, then record it here. The app does not send the money."}
        </p>
        <Field label="Reference" required hint={`UPI or bank reference, or the receipt number if it was ${collect ? "paid" : "returned"} in cash.`}>
          {({ id, describedBy }) => <Input id={id} aria-describedby={describedBy} value={reference} onChange={(e) => setReference(e.target.value)} maxLength={80} required />}
        </Field>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-0.5" checked={done} onChange={(e) => setDone(e.target.checked)} />
          {collect ? `I have received ${amount} from the customer` : `I have returned ${amount} to the customer`}
        </label>
        {report && (
          <div className="rounded-xl border border-danger/30 bg-danger/5 p-3 text-sm" data-testid="settle-report">
            <p>
              The customer reported a payment {report.amountInr === null ? "(amount not stated)" : <>of <strong className="num">{formatMoney(report.amountInr)}</strong></>} on {formatDateTime(report.reportedAt)} (UPI reference: <span className="num">{report.reference ?? "not given"}</span>).
            </p>
            <label className="mt-2 flex items-start gap-2 font-medium">
              <input type="checkbox" className="mt-0.5" checked={answers} onChange={(e) => setAnswers(e.target.checked)} />
              This balance is that payment. Close the report.
            </label>
            <p className="mt-1 text-xs text-ink-muted">Leave it off if it is other money, or if you are not sure: the report then stays open for you to check.</p>
          </div>
        )}
        <p aria-live="polite" className="text-sm text-danger">{error}</p>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Close</Button>
          <Button type="submit" disabled={busy || !done || reference.trim().length < 2}>{busy ? "Saving…" : "Mark as settled"}</Button>
        </div>
      </form>
    </Modal>
  );
}

/** Records a refund staff already made. Set once: there is no way back, so the dialog says so. */
function RefundDialog({ order, data, onClose }: DialogProps<NonNullable<OrderActions["refund"]>>) {
  const toast = useToast();
  const [reference, setReference] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const amount = formatMoney(data.amountInr);
  const { length } = reference.trim();
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const { ok, json } = await postJson(`/api/admin/orders/${order.id}/refund-sent`, { reference, amount_inr: data.amountInr });
    setBusy(false);
    if (!ok) return setError(json.error?.message ?? "Not saved");
    toast({ title: `Refund of ${amount} recorded as sent - ${order.ref}`, tone: "success" });
    onClose();
  }
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title="Mark refund as sent" description={`Order ${order.ref} · This cannot be undone.`} size="sm" mobileSheet={false}>
      <form onSubmit={submit} className="flex flex-col gap-4 p-5">
        <SimulatedPaymentWarning actions={order.actions} refund />
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 rounded-xl border border-line bg-bg p-3 text-sm">
          <dt className="text-ink-muted">Refund</dt>
          <dd className="text-xl leading-6 font-bold num">{amount}</dd>
          <dt className="text-ink-muted">Customer</dt>
          <dd className="font-semibold break-words">{data.customer ?? "Name not recorded (no KYC)"}</dd>
          {data.payer && (
            <>
              <dt className="text-ink-muted">Paid by</dt>
              <dd className="font-semibold break-words">{data.payer}</dd>
            </>
          )}
        </dl>
        {order.actions.extraPaymentsToReturn.length > 0 && (
          <p className="text-sm">This is the order&apos;s own payment only. The extra payment on this order is <strong>not included</strong>: return it and record it separately, under Extra payments.</p>
        )}
        <p className="flex items-start gap-2 rounded-xl border border-warn/20 bg-warn-soft p-3 text-sm">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warn" aria-hidden="true" />
          <span><strong>The app does not send the money.</strong> Send it from your bank first, then record it here.</span>
        </p>
        <Field label="Bank reference (UTR)" required hint="4 to 60 characters. The customer sees it on their order page.">
          {({ id, describedBy }) => <Input id={id} aria-describedby={describedBy} value={reference} onChange={(e) => setReference(e.target.value)} maxLength={60} autoComplete="off" required />}
        </Field>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-0.5" checked={sent} onChange={(e) => setSent(e.target.checked)} />
          I have sent back {amount}
        </label>
        <p aria-live="polite" className="text-sm text-danger">{error}</p>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Close</Button>
          <Button type="submit" disabled={busy || !sent || length < 4}>{busy ? "Saving…" : "Mark refund as sent"}</Button>
        </div>
      </form>
    </Modal>
  );
}

/** Quiet text button; lives at the foot of the drawer, away from the everyday actions. */
export function CancelOrder({ order }: { order: Order }) {
  const [data, setData] = useState<CancelData | null>(null);
  const changed = useOrderChanged();
  const { cancel, paymentNotReceived } = order.actions;
  return (
    <>
      {cancel && (
        <button type="button" onClick={() => setData({ ...cancel, report: paymentNotReceived?.report ?? null })} className="rounded px-1 py-1 text-xs font-medium text-danger hover:underline">
          Cancel this order…
        </button>
      )}
      {data && (
        <CancelDialog
          order={order}
          data={data}
          onClose={() => {
            setData(null);
            changed();
          }}
        />
      )}
    </>
  );
}

type CancelData = NonNullable<OrderActions["cancel"]> & { /** a reported payment nobody has checked */ report: PaymentReport | null };

function CancelDialog({ order, data, onClose }: DialogProps<CancelData>) {
  const toast = useToast();
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const { ok, json } = await postJson(`/api/admin/orders/${order.id}/cancel`, { reason, payment_to_check_seen: data.paymentToCheck });
    setBusy(false);
    if (!ok) return setError(json.error?.fields?.reason ?? explainRefusal(json.error).message);
    toast({
      title: `${order.ref} cancelled`,
      description: json.refundDueInr ? `Refund due: ${formatMoney(json.refundDueInr)}. Find it in Order History under "Refund due".`
        : data.paymentToCheck ? 'The reported payment still has to be checked. Find it in Order History under "Payment to check".'
        : undefined,
      tone: "success",
    });
    onClose();
  }
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title={`Cancel order ${order.ref}?`} description="This cannot be undone." size="sm" mobileSheet={false}>
      <form onSubmit={submit} className="flex flex-col gap-4 p-5">
        {data.refundInr > 0 && (
          <p className="flex items-start gap-2 rounded-xl border border-warn/20 bg-warn-soft p-3 text-sm">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warn" aria-hidden="true" />
            <span>
              The customer has paid <strong className="num">{formatMoney(data.refundInr)}</strong>. The order will be marked <strong>Refund due</strong>. The app does not send the money back: you must return it yourself, then record it with <strong>Mark refund as sent</strong> in Order History.
            </span>
          </p>
        )}
        {data.paymentToCheck && (
          <div className="flex items-start gap-2 rounded-xl border border-danger/20 bg-danger/5 p-3 text-sm">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-danger" aria-hidden="true" />
            <div>
              <p><strong className="text-danger">Money may have arrived.</strong> The customer says they {data.report?.extra ? "made another payment" : "paid"}{data.report && <>{data.report.amountInr !== null && <>{data.report.extra ? " of" : ""} <strong className="num">{formatMoney(data.report.amountInr)}</strong></>} by UPI on {formatDateTime(data.report.reportedAt)}{data.report.amountInr === null && " (amount not stated)"}</>}, and nobody has checked it yet.</p>
              <p className="mt-1">Best: keep the order, look in the UPI app and answer the report first. If you cancel now, the report stays open under <strong>Payment to check</strong> in Order History.</p>
            </div>
          </div>
        )}
        {order.actions.extraPaymentsToReturn.length > 0 && (
          <p className="text-sm">The extra payment on this order still has to be returned as well. It stays listed separately under Extra payments.</p>
        )}
        {data.dispatched && (
          <p className="flex items-start gap-2 rounded-xl border border-danger/20 bg-danger/5 p-3 text-sm text-danger">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            This order is already with the courier. Get the forex back before you cancel.
          </p>
        )}
        <Field label="Reason" required hint="For your records. The customer sees that the order was cancelled, not this reason.">
          {({ id, describedBy }) => (
            <textarea
              id={id}
              aria-describedby={describedBy}
              rows={3}
              maxLength={500}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className="w-full rounded-xl border border-line bg-surface p-3 text-sm focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20"
              required
            />
          )}
        </Field>
        <p aria-live="polite" className="text-sm text-danger">{error}</p>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Keep the order</Button>
          <Button type="submit" variant="danger" disabled={busy || reason.trim().length < 3}>{busy ? "Cancelling…" : "Cancel order"}</Button>
        </div>
      </form>
    </Modal>
  );
}
