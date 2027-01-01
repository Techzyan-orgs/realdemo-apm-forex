"use client";
import { useEffect, useState } from "react";
import { AlertTriangle, MapPin } from "lucide-react";
import { doorDocuments } from "@/components/admin/doorDocuments";
import { ExtraMoneyNotice, SimulatedPaymentWarning } from "@/components/admin/pills";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { Field, Input, NativeSelect } from "@/components/ui/Field";
import { useToast } from "@/components/ui/Toast";
import { cn, formatDate, formatInr } from "@/lib/format";
import type { AdminLiveOrder } from "@/lib/adminOrders";
import { COMPLIANCE } from "@/config/compliance";

type HandOverCtx = { cashAtStoreAllowed: boolean; cashPayoutAllowed: boolean; aggregatePriorInr: number; residency: string };

type Reply = { error?: { code?: string; message?: string; rule_id?: string; fields?: Record<string, string> }; refundDueInr?: number; balanceDueInr?: number; excessPaidInr?: number; payerCheck?: string | null; extraToReturnInr?: number };

/** Send an admin action. A lost connection comes back as an ordinary refusal with a message. */
export async function postJson(url: string, body: unknown, method = "POST"): Promise<{ ok: boolean; json: Reply }> {
  try {
    const res = await fetch(url, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return { ok: res.ok, json: await res.json().catch(() => ({})) };
  } catch {
    return { ok: false, json: { error: { message: "Could not reach the server. Check the order before you try again." } } };
  }
}

export function DispatchDialog({ order, onClose, onDone }: { order: AdminLiveOrder; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [courier, setCourier] = useState("");
  const [awb, setAwb] = useState("");
  const { departurePassed } = order.actions;
  const [tripConfirmed, setTripConfirmed] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    const { ok, json } = await postJson(`/api/admin/orders/${order.id}/dispatch`, { courier_name: courier, awb, ...(departurePassed && tripConfirmed ? { confirmed_departure: departurePassed } : {}) });
    setBusy(false);
    if (!ok) {
      setErrors(json.error?.fields ?? {});
      toast({ title: "Not dispatched", description: json.error?.message, tone: "danger" });
      return;
    }
    toast({ title: `${order.ref} dispatched`, tone: "success" });
    onDone();
  }
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title={`Mark dispatched - ${order.ref}`} description="Courier details are shown to the customer in Track Order." size="sm" mobileSheet={false}>
      <form onSubmit={submit} className="flex flex-col gap-4 p-5">
        <SimulatedPaymentWarning actions={order.actions} />
        <ExtraMoneyNotice money={order} />
        {departurePassed && (
          <div role="alert" className="rounded-xl border border-danger/20 bg-danger/5 p-3 text-sm">
            <p className="flex items-start gap-2 text-danger">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>The departure date, <strong>{formatDate(departurePassed)}</strong>, has passed.</span>
            </p>
            <label className="mt-2 flex items-start gap-2">
              <input type="checkbox" className="mt-0.5" checked={tripConfirmed} onChange={(e) => setTripConfirmed(e.target.checked)} />
              I confirmed with the customer that the trip is still going ahead
            </label>
          </div>
        )}
        {order.deliveryAddress && (
          <div className="rounded-xl border border-line bg-bg p-3 text-sm">
            <p className="flex items-center gap-1 text-xs text-ink-muted"><MapPin className="h-3.5 w-3.5" aria-hidden="true" /> Deliver to</p>
            <p className="mt-0.5 font-semibold break-words">{order.deliveryAddress}</p>
          </div>
        )}
        {order.documentsAtDoor && (
          <div className="flex items-start gap-2 rounded-xl border border-warn/20 bg-warn-soft p-3 text-sm">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warn" aria-hidden="true" />
            <div className="min-w-0">
              <p className="font-semibold">No online KYC: tell the courier to</p>
              <ul className="mt-1 list-disc pl-4">
                <li>check the original documents and collect a photocopy of each</li>
                <li>hand over only to the traveller in person, after you have approved the KYC</li>
              </ul>
              <p className="mt-2 text-xs text-ink-muted">Documents: {doorDocuments(order).join("; ")}.</p>
            </div>
          </div>
        )}
        <Field label="Courier name" required error={errors.courier_name}>
          {({ id, describedBy, invalid }) => <Input id={id} aria-describedby={describedBy} aria-invalid={invalid} value={courier} onChange={(e) => setCourier(e.target.value)} autoFocus={!departurePassed} required />}
        </Field>
        <Field label="AWB / tracking number" required error={errors.awb}>
          {({ id, describedBy, invalid }) => <Input id={id} aria-describedby={describedBy} aria-invalid={invalid} value={awb} onChange={(e) => setAwb(e.target.value)} required />}
        </Field>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={busy || (!!departurePassed && !tripConfirmed) || courier.trim().length < 2 || awb.trim().length < 3}>{busy ? "Saving…" : "Mark dispatched"}</Button>
        </div>
      </form>
    </Modal>
  );
}

const BUY_STORE_MODES = [
  { value: "CASH_AT_STORE", label: "Cash at store" },
  { value: "CARD_OR_UPI_AT_STORE", label: "Card / UPI at store" },
  { value: "CHEQUE_DD", label: "Cheque / DD / pay order" },
];
const SELL_PAYOUT_MODES = [
  { value: "CASH_PAYOUT", label: "Cash payout" },
  { value: "BANK_TRANSFER_PAYOUT", label: "Bank transfer" },
  { value: "CHEQUE_DD", label: "Account-payee cheque / DD" },
];

export function HandOverDialog({ order, onClose, onDone }: { order: AdminLiveOrder; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [ctx, setCtx] = useState<HandOverCtx | null>(null);
  const [sighted, setSighted] = useState(false);
  const [inPerson, setInPerson] = useState(false);
  const [mode, setMode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** the customer paid, or reported a payment, while this dialog was open: what it shows is out of date */
  const [meanwhile, setMeanwhile] = useState<"PAID" | "REPORTED" | null>(null);

  useEffect(() => {
    fetch(`/api/admin/orders/${order.id}`).then(async (r) => setCtx((await r.json()).order?.handOver ?? null));
  }, [order.id]);

  const needsStorePayment = order.side === "BUY" && (order.paymentStatus !== "PAID" || order.unverifiedPayment);
  const needsPayout = order.side === "SELL";
  const modes = needsPayout ? SELL_PAYOUT_MODES : needsStorePayment ? BUY_STORE_MODES : [];
  const disabledMode = (v: string) =>
    (v === "CASH_AT_STORE" && !ctx?.cashAtStoreAllowed) || (v === "CASH_PAYOUT" && !ctx?.cashPayoutAllowed);
  const canSubmit = sighted && inPerson && (!modes.length || (mode && !disabledMode(mode))) && !!ctx && !meanwhile;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const { ok, json } = await postJson(`/api/admin/orders/${order.id}/hand-over`, {
      originals_sighted: sighted,
      in_person: inPerson,
      ...(modes.length ? { payment_mode: mode } : {}),
    });
    setBusy(false);
    if (!ok) {
      setError(`${json.error?.rule_id ? `[${json.error.rule_id}] ` : ""}${json.error?.message ?? "Hand-over failed"}`);
      setMeanwhile(json.error?.code === "PAYMENT_TO_CHECK" ? "REPORTED" : needsStorePayment && json.error?.code === "ALREADY_PAID" ? "PAID" : null);
      return;
    }
    toast({ title: `${order.ref} handed over`, tone: "success" });
    onDone();
  }

  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title={`Handed over - ${order.ref}`} description={`${order.customerName ?? "Customer"} · ${formatInr(order.totalInr, 0)}`} size="md" mobileSheet={false}>
      <form onSubmit={submit} className="flex flex-col gap-4 p-5">
        <SimulatedPaymentWarning actions={order.actions} />
        <ExtraMoneyNotice money={order} />
        <fieldset className="flex flex-col gap-2 rounded-xl border border-line p-3">
          <legend className="px-1 text-xs font-semibold uppercase tracking-wide text-ink-muted">KYC-2 confirmations</legend>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-0.5" checked={sighted} onChange={(e) => setSighted(e.target.checked)} />
            Original passport sighted and matches KYC
          </label>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-0.5" checked={inPerson} onChange={(e) => setInPerson(e.target.checked)} />
            Handed to applicant in person
          </label>
        </fieldset>

        {modes.length > 0 && !meanwhile && (
          <Field
            label={needsPayout ? "Payout mode" : "Payment received at store"}
            required
            hint={
              needsPayout
                ? ctx && !ctx.cashPayoutAllowed
                  ? `Cash payout not allowed: above USD ${ctx.residency === "RESIDENT" ? COMPLIANCE.sell.cashPayoutLimitResidentUsd : COMPLIANCE.sell.cashPayoutLimitNonResidentUsd} equivalent (SELL-1).`
                  : "Cash payout within the SELL-1 limit."
                : ctx && !ctx.cashAtStoreAllowed
                  ? `Cash not allowed (PAY-1): this order${ctx.aggregatePriorInr ? ` plus ${formatInr(ctx.aggregatePriorInr, 0)} in the last ${COMPLIANCE.pay.aggregationWindowDays} days` : ""} exceeds ${formatInr(COMPLIANCE.pay.cashAcceptanceLimitInr, 0)}.`
                  : `Cash accepted up to ${formatInr(COMPLIANCE.pay.cashAcceptanceLimitInr, 0)} (PAY-1).`
            }
          >
            {({ id, describedBy }) => (
              <NativeSelect id={id} aria-describedby={describedBy} value={mode} onChange={(e) => setMode(e.target.value)} required>
                <option value="">Select…</option>
                {modes.map((m) => (
                  <option key={m.value} value={m.value} disabled={disabledMode(m.value)}>
                    {m.label}{disabledMode(m.value) ? " (not permitted)" : ""}
                  </option>
                ))}
              </NativeSelect>
            )}
          </Field>
        )}
        {!modes.length && (
          <p className="text-sm text-ink-muted">
            Payment already received{order.payerName ? <> from <strong className="text-ink">{order.payerName}</strong></> : null}.
            {order.payerCheck === "MATCH" && " The payer has the same name as the KYC."}
            {order.payerCheck === "MISMATCH_CONFIRMED" && " The name differs from the KYC; staff confirmed the payer."}
            {order.payerCheck === "NOT_COMPARED" && " The payer's name was not recorded: check that the applicant made the payment."}
          </p>
        )}
        <div aria-live="polite" className={cn("text-sm text-danger", meanwhile && "rounded-xl border border-danger/30 bg-danger/5 p-3")}>
          {error && <p className={cn(meanwhile && "font-medium")}>{error}</p>}
          {meanwhile && <p className="mt-1 text-ink">Nothing was saved. Close this window, {meanwhile === "PAID" ? "check the payer on the updated order" : "answer the report with Payment received or Not received"}, then press Handed Over again.</p>}
        </div>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>{meanwhile ? "Close" : "Cancel"}</Button>
          {!meanwhile && <Button type="submit" disabled={!canSubmit || busy}>{busy ? "Saving…" : "Confirm hand-over"}</Button>}
        </div>
      </form>
    </Modal>
  );
}
