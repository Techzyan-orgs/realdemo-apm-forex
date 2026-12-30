/**
 * What staff can do with an order right now. Every answer comes from the state machine itself, so
 * the admin offers an action exactly when the server would accept it. Pure (server only: it pulls
 * in the state machine; client components import just the types).
 */
import type { Prisma } from "@prisma/client";
import { lockOrder, toMachineOrder, transition, TransitionError, type Action } from "@/lib/orderMachine";
import { paymentFacts, type PaymentRow } from "@/lib/paymentFacts";

export type OrderActions = {
  /** next step towards releasing the forex; null once the order is closed. note: "Ready to dispatch" / "Dispatch after KYC approval" */
  release: { action: "DISPATCH" | "HAND_OVER"; ready: boolean; note: string } | null;
  /** PAY-2: paid under another name, not confirmed yet */
  confirmPayer: { payerName: string; kycName: string } | null;
  /** a confirmation that can still be taken back */
  withdrawPayer: { payerName: string; kycName: string } | null;
  /** money still open after KYC changed the total of a paid order */
  settle: { kind: "COLLECT" | "RETURN"; amountInr: number } | null;
  /** refundInr: what becomes "Refund due" when the order is cancelled */
  cancel: { refundInr: number; dispatched: boolean } | null;
  /** cancelled after payment, money not recorded as returned yet. customer: KYC name, if given */
  refund: { amountInr: number; customer: string | null; payer: string | null } | null;
};

export type ActionRow = PaymentRow & {
  fulfilment: string;
  dispatchedAt: Date | null;
  kyc: { status: string; fullName: string | null; originalsSighted: boolean } | null;
};

/** Short reasons; any other refusal shows the state machine's own message. */
const WAITING_FOR: Record<string, string> = {
  KYC_NOT_APPROVED: "after KYC approval",
  NOT_PAID: "after payment",
  PAYER_MISMATCH: "after the payer is confirmed",
  BALANCE_DUE: "after the balance is settled",
  EXCESS_PAID: "after the excess is returned",
};

export function orderActions(o: ActionRow): OrderActions {
  const m = toMachineOrder(o);
  const f = paymentFacts(o);
  const allowed = (a: Action) => transition(m, a).ok;
  const closed = m.status === "HANDED_OVER" || m.status === "CANCELLED";
  const names = { payerName: o.payerName ?? "", kycName: o.kyc?.fullName ?? "" };

  let release: OrderActions["release"] = null;
  if (!closed) {
    const dispatch = m.fulfilment === "COURIER" && !m.dispatched;
    // the best case staff can enter in the dialog: what is left is what really blocks the order.
    // The dialog asks for a payment mode only for a payout (SELL) or money taken at the counter;
    // an order already paid online is refused with one.
    const asksMode = m.side === "SELL" || m.paymentStatus !== "PAID";
    const r = transition(
      m,
      dispatch
        ? { type: "DISPATCH", courierName: "-", awb: "-" }
        : { type: "HAND_OVER", originalsSighted: true, inPerson: true, ...(asksMode ? { paymentMode: "CHEQUE_DD" } : {}), cashAtStoreAllowed: true, cashPayoutAllowed: true },
    );
    const verb = dispatch ? "Dispatch" : "Hand over";
    release = {
      action: dispatch ? "DISPATCH" : "HAND_OVER",
      ready: r.ok,
      note: r.ok ? `Ready to ${verb.toLowerCase()}` : WAITING_FOR[r.code] ? `${verb} ${WAITING_FOR[r.code]}` : r.message,
    };
  }

  return {
    release,
    confirmPayer: !closed && f.payerCheck === "MISMATCH" ? names : null,
    withdrawPayer: !closed && f.payerCheck === "MISMATCH_CONFIRMED" ? names : null,
    settle: allowed({ type: "SETTLE_BALANCE" })
      ? { kind: f.balanceDueInr > 0 ? "COLLECT" : "RETURN", amountInr: f.balanceDueInr || f.excessPaidInr }
      : null,
    cancel: allowed({ type: "CANCEL" }) ? { refundInr: f.amountPaidInr ?? 0, dispatched: m.dispatched } : null,
    refund: allowed({ type: "REFUND_SENT", reference: "any reference" })
      ? { amountInr: f.refundDueInr, customer: o.kyc?.fullName || null, payer: o.payerName }
      : null,
  };
}

/** Lock the order for the rest of the transaction and read what can be done with it now. */
export async function lockedOrderActions(tx: Prisma.TransactionClient, id: string) {
  await lockOrder(tx, id);
  const order = await tx.order.findUnique({ where: { id }, include: { kyc: { select: { status: true, fullName: true, originalsSighted: true } } } });
  if (!order) throw new TransitionError("NOT_FOUND", "Order not found");
  return { order, actions: orderActions(order) };
}
