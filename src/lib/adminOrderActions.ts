/**
 * What staff can do with an order right now. Every answer comes from the state machine itself, so
 * the admin offers an action exactly when the server would accept it. Pure (server only: it pulls
 * in the state machine; client components import just the types).
 */
import type { Prisma } from "@prisma/client";
import { istDateKey } from "@/lib/compliance";
import type { StoredAddress } from "@/lib/deliveryAddress";
import { lockOrder, toMachineOrder, transition, TransitionError, type Action } from "@/lib/orderMachine";
import { isSimulatedPayment, paymentFacts, type ExtraPayment, type PaymentReport, type PaymentRow } from "@/lib/paymentFacts";
import { staffCanEnterKyc } from "@/lib/staffKyc";

/**
 * Dispatched courier order whose KYC is still open, step by step:
 * RECORD what the courier checked at the door, enter the KYC DETAILS from it, APPROVE.
 */
export type DoorCheckStep = "RECORD" | "DETAILS" | "APPROVE";

export type OrderActions = {
  /** next step towards releasing the forex; null once the order is closed. note: "Ready to dispatch" / "Dispatch after KYC approval" */
  release: { action: "DISPATCH" | "HAND_OVER"; ready: boolean; note: string; /** simulated payment, store pickup: not ready, but the customer may pay at the counter during the hand-over */ counterPayment?: true } | null;
  /** the departure date (YYYY-MM-DD) of an open Buy order, once it has passed: dispatch then needs the trip confirmed */
  departurePassed: string | null;
  /** null unless the order was dispatched before its KYC was approved */
  doorCheck: DoorCheckStep | null;
  /** PAY-2: paid under another name, not confirmed yet */
  confirmPayer: { payerName: string; kycName: string } | null;
  /** a confirmation that can still be taken back */
  withdrawPayer: { payerName: string; kycName: string } | null;
  /** money still open on a paid order, also once it is handed over: the KYC changed the total, or another amount arrived */
  settle: { kind: "COLLECT" | "RETURN"; amountInr: number; /** COLLECT: an open report that may be this money. To close it in the same step, send its version back */ report: PaymentReport | null } | null;
  /**
   * "Payment received" (PAYMENT_RECEIVED): any unpaid Buy order, also one the customer never reported, and a
   * cancelled one (the money then becomes "Refund due"). Also, live, an order with a simulated payment, in every
   * status: this replaces it. totalInr: what should have arrived.
   */
  paymentReceived: {
    totalInr: number;
    report: PaymentReport | null;
    afterCancel: boolean;
    /** only possible with a simulated payment */
    afterHandOver: boolean;
    /** PaymentFacts.unverifiedPayment: this takes the place of a simulated payment */
    replacesSimulated: boolean;
    /** KYC name; null while there is no KYC */
    traveller: string | null;
  } | null;
  /**
   * EXTRA_PAYMENT_RECEIVED: money on top of the payment already recorded, in every status. Offered on each paid Buy
   * order; `report` is set while the customer's report of it is open, or was answered "not received".
   */
  extraPaymentReceived: { report: PaymentReport | null; /** what to send back: report.version while it is open, else null */ reportVersion: string | null; traveller: string | null; /** the order's own payment, so that it is not recorded a second time */ own: { amountInr: number; reference: string | null } } | null;
  /** EXTRA_PAYMENT_RETURNED: extra payments not recorded as returned yet, oldest first. Empty if none. */
  extraPaymentsToReturn: ExtraPayment[];
  /** "Not received" (PAYMENT_NOT_RECEIVED): only while a reported payment waits to be checked (report.extra: another one than the order's own). Send report.version back. */
  paymentNotReceived: { report: PaymentReport } | null;
  /** refundInr: what becomes "Refund due" when the order is cancelled. paymentToCheck: a reported payment is still open */
  cancel: { refundInr: number; dispatched: boolean; paymentToCheck: boolean } | null;
  /** cancelled after payment, money not recorded as returned yet. customer: KYC name, if given */
  refund: { amountInr: number; customer: string | null; payer: string | null } | null;
  /** the customer still has something to do or see on their order page: staff may send them its link */
  customerLink: boolean;
  /**
   * marked paid by the simulated payment used before UPI: no money came in through the site. On a live server
   * (PaymentFacts.unverifiedPayment) nothing is released until `paymentReceived` has replaced it.
   */
  simulatedPayment: boolean;
};

export type ActionRow = PaymentRow & {
  fulfilment: string;
  dispatchedAt: Date | null;
  travelDate?: Date | null;
  kyc: ({ status: string; fullName: string | null; originalsSighted: boolean } & StoredAddress) | null;
};

/** Short reasons; any other refusal shows the state machine's own message. */
const WAITING_FOR: Record<string, string> = {
  KYC_NOT_APPROVED: "after KYC approval",
  NOT_PAID: "after payment",
  PAYER_MISMATCH: "after the payer is confirmed",
  BALANCE_DUE: "after the balance is settled",
  EXCESS_PAID: "after the excess is returned",
  PAYMENT_TO_CHECK: "after the reported payment is checked",
  SIMULATED_PAYMENT: "after a real payment is recorded",
};
const DOOR_NOTE: Record<DoorCheckStep, string> = {
  RECORD: "Record the door check before hand-over",
  DETAILS: "Door check recorded. Enter the KYC details, then approve",
  APPROVE: "Approve the KYC, then hand over",
};

export function doorCheckStep(o: { fulfilment: string; status: string; kyc: { status: string; originalsSighted: boolean } | null }): DoorCheckStep | null {
  if (o.fulfilment !== "COURIER" || o.status !== "DISPATCHED") return null;
  const kycStatus = o.kyc?.status ?? "NOT_SUBMITTED";
  if (staffCanEnterKyc({ ...o, kycStatus })) return o.kyc?.originalsSighted ? "DETAILS" : "RECORD";
  return kycStatus === "SUBMITTED" ? "APPROVE" : null;
}

/** Departure dates are stored as UTC midnight of the calendar day; "today" is the day in India. The day itself is not late. */
export function passedDeparture(travelDate: Date | null | undefined, now = new Date()): string | null {
  const day = travelDate?.toISOString().slice(0, 10);
  return day && day < istDateKey(now) ? day : null;
}

export function orderActions(o: ActionRow): OrderActions {
  const m = toMachineOrder(o);
  const f = paymentFacts(o);
  const allowed = (a: Action) => transition(m, a).ok;
  const closed = m.status === "HANDED_OVER" || m.status === "CANCELLED";
  const names = { payerName: o.payerName ?? "", kycName: o.kyc?.fullName ?? "" };

  const doorCheck = doorCheckStep(o);

  let release: OrderActions["release"] = null;
  if (!closed) {
    const dispatch = m.fulfilment === "COURIER" && !m.dispatched;
    // the best case staff can enter in the dialog: what is left is what really blocks the order.
    // The dialog asks for a payment mode only for a payout (SELL) or money taken at the counter;
    // an order already paid online is refused with one.
    const asksMode = m.side === "SELL" || m.paymentStatus !== "PAID";
    const handOver = (withMode: boolean): Action => ({ type: "HAND_OVER", originalsSighted: true, inPerson: true, ...(withMode ? { paymentMode: "CHEQUE_DD" } : {}), cashAtStoreAllowed: true, cashPayoutAllowed: true });
    const r = transition(m, dispatch ? { type: "DISPATCH", courierName: "-", awb: "-" } : handOver(asksMode));
    // a courier order is refused as "not paid", but staff have a payment to look for
    const why = !r.ok && (r.code === "NOT_PAID" || r.code === "SIMULATED_PAYMENT") && f.paymentReport?.state === "CHECKING" ? "PAYMENT_TO_CHECK" : r.ok ? "" : r.code;
    const verb = dispatch ? "Dispatch" : "Hand over";
    release = {
      action: dispatch ? "DISPATCH" : "HAND_OVER",
      ready: r.ok,
      note: doorCheck ? DOOR_NOTE[doorCheck] : r.ok ? `Ready to ${verb.toLowerCase()}` : WAITING_FOR[why] ? `${verb} ${WAITING_FOR[why]}` : r.message,
      ...(!dispatch && f.unverifiedPayment && allowed(handOver(true)) ? { counterPayment: true as const } : {}),
    };
  }

  const traveller = (m.kycStatus !== "NOT_SUBMITTED" && o.kyc?.fullName) || null;
  const reportVersion = f.paymentReport?.state === "CHECKING" ? f.paymentReport.version : null;

  const refundOpen = allowed({ type: "REFUND_SENT", reference: "any reference" });
  return {
    release,
    departurePassed: !closed && m.side === "BUY" ? passedDeparture(o.travelDate) : null,
    doorCheck,
    confirmPayer: !closed && f.payerCheck === "MISMATCH" ? names : null,
    withdrawPayer: !closed && f.payerCheck === "MISMATCH_CONFIRMED" ? names : null,
    settle: allowed({ type: "SETTLE_BALANCE" })
      ? { kind: f.balanceDueInr > 0 ? "COLLECT" : "RETURN", amountInr: f.balanceDueInr || f.excessPaidInr, report: f.balanceDueInr > 0 && reportVersion ? f.paymentReport : null }
      : null,
    paymentReceived: allowed({ type: "PAYMENT_RECEIVED", amountInr: 1, reference: "any reference" })
      ? { totalInr: Number(o.totalInr), report: f.paymentReport, afterCancel: m.status === "CANCELLED", afterHandOver: m.status === "HANDED_OVER", replacesSimulated: f.unverifiedPayment, traveller }
      : null,
    extraPaymentReceived: allowed({ type: "EXTRA_PAYMENT_RECEIVED", amountInr: 1, reference: "any reference", payerName: null, report: reportVersion })
      ? { report: f.paymentReport, reportVersion, traveller, own: { amountInr: f.amountPaidInr ?? 0, reference: o.paymentReference ?? null } }
      : null,
    extraPaymentsToReturn: f.extraPayments.filter((e) => !e.returnedAt),
    paymentNotReceived:
      f.paymentReport && allowed({ type: "PAYMENT_NOT_RECEIVED", report: f.paymentReport.version }) ? { report: f.paymentReport } : null,
    cancel: allowed({ type: "CANCEL" }) ? { refundInr: f.amountPaidInr ?? 0, dispatched: m.dispatched, paymentToCheck: f.paymentReport?.state === "CHECKING" } : null,
    refund: refundOpen
      ? { amountInr: f.refundDueInr, customer: o.kyc?.fullName || null, payer: o.payerName }
      : null,
    customerLink: !closed || refundOpen || !!f.paymentReport,
    simulatedPayment: isSimulatedPayment(o),
  };
}

/** Lock the order for the rest of the transaction and read what can be done with it now. */
export async function lockedOrderActions(tx: Prisma.TransactionClient, id: string) {
  await lockOrder(tx, id);
  const order = await tx.order.findUnique({ where: { id }, include: { kyc: true, extraPayments: true } });
  if (!order) throw new TransitionError("NOT_FOUND", "Order not found");
  return { order, actions: orderActions(order) };
}
