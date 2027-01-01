/**
 * Order state machine (order_lifecycle). ALL status transitions go through here:
 * pure guard `transition()` (unit-tested) + `applyTransition()` which persists the change,
 * writes an OrderEvent and an AuditLog row. (The admin dashboard picks changes up by polling.)
 */
import type { Prisma } from "@prisma/client";
import { hasAddress, type StoredAddress } from "@/lib/deliveryAddress";
import { isKycName } from "@/lib/payIdentity";
import { paymentFacts, type PaymentReport, type PaymentRow } from "@/lib/paymentFacts";
import type { OrderStatus, KycStatus, PaymentMode } from "@/lib/schemas";

/**
 * Payment and KYC can happen in either order. `status` follows the KYC until it is approved;
 * status PAID therefore always means "KYC approved AND paid" (ready to release). An order paid
 * earlier keeps its KYC status with paymentStatus PAID.
 * A paid courier order may also be dispatched with no KYC at all: the courier checks the documents at
 * the door. From then on `status` stays DISPATCHED and only kycStatus moves, until the KYC recorded at
 * the door (or uploaded late) is approved and the order can be handed over.
 */
export type MachineOrder = {
  side: "BUY" | "SELL";
  status: OrderStatus;
  fulfilment: "COURIER" | "STORE_PICKUP";
  paymentStatus: "NOT_DUE" | "PENDING" | "PAID";
  kycStatus: KycStatus;
  originalsSighted: boolean;
  dispatched: boolean;
  /** BUY without a departure date: placed with "Skip" and not given at payment */
  travelMissing: boolean;
  /** courier order without a delivery address: placed with "Skip" and not given at payment */
  addressMissing: boolean;
  /** paid online under a name that differs from the KYC, not yet confirmed by staff (PAY-2) */
  payerMismatch: boolean;
  /** total minus amount paid, once paid: > 0 customer owes, < 0 paid too much */
  balanceInr: number;
  /** still to be returned to the customer of a cancelled order; 0 if nothing is due or it was sent */
  refundDueInr: number;
  refundSent: boolean;
  /** the customer gave their name on the payment page and was shown how to pay by UPI */
  paymentStarted: boolean;
  /** the customer says they paid by UPI; null once the order is paid */
  paymentReport: Pick<PaymentReport, "state" | "reference" | "version"> | null;
};

/** travelDate / address undefined = not loaded, so not judged (applyTransition always loads the whole row) */
export function toMachineOrder(o: PaymentRow & { fulfilment: string; dispatchedAt: Date | null; travelDate?: Date | null; kyc: ({ status: string; fullName: string | null; originalsSighted: boolean } & StoredAddress) | null }): MachineOrder {
  const f = paymentFacts(o);
  return {
    side: o.side as MachineOrder["side"],
    status: o.status as OrderStatus,
    fulfilment: o.fulfilment as MachineOrder["fulfilment"],
    paymentStatus: o.paymentStatus as MachineOrder["paymentStatus"],
    kycStatus: (o.kyc?.status ?? "NOT_SUBMITTED") as KycStatus,
    originalsSighted: o.kyc?.originalsSighted ?? false,
    dispatched: !!o.dispatchedAt,
    addressMissing: o.side === "BUY" && o.fulfilment === "COURIER" && !!o.kyc && o.kyc.addressLine1 !== undefined && !hasAddress(o.kyc),
    travelMissing: o.side === "BUY" && o.travelDate === null,
    payerMismatch: f.payerCheck === "MISMATCH",
    balanceInr: f.balanceDueInr - f.excessPaidInr,
    refundDueInr: f.refundDueInr,
    refundSent: !!f.refundSentAt,
    paymentStarted: !!o.paymentReportName,
    paymentReport: f.paymentReport,
  };
}

export type Action =
  | { type: "SUBMIT_KYC" }
  | { type: "APPROVE_KYC"; staffEntered?: boolean }
  | { type: "REJECT_KYC"; reason: string }
  | {
      type: "MARK_PAID";
      /** what the customer was actually charged */
      amountInr: number;
      payerName: string | null;
      /** the provider reports money already received: record it even if the order moved on meanwhile */
      received?: boolean;
    }
  /**
   * The customer pressed "Done" after paying by UPI, or gives (or corrects) the reference of that payment.
   * It never marks the order paid.
   */
  | { type: "REPORT_PAYMENT"; /** what the page asked them to pay */ amountInr: number; reference: string | null }
  /** staff saw the money in the shop's UPI app, whether or not the customer reported it */
  | { type: "PAYMENT_RECEIVED"; /** what really arrived */ amountInr: number; reference: string; /** the sender in the UPI app; without it, the name the customer gave */ payerName?: string | null }
  /** staff looked for a reported payment and it is not there */
  | { type: "PAYMENT_NOT_RECEIVED"; /** paymentReport.version of the report they checked */ report: string; /** for staff only */ reason?: string }
  /** staff collected the balance (or returned the excess) after KYC changed the total of a paid order */
  | { type: "SETTLE_BALANCE"; reference?: string }
  | { type: "DISPATCH"; courierName: string; awb: string }
  | {
      type: "HAND_OVER";
      originalsSighted: boolean;
      inPerson: boolean;
      paymentMode?: PaymentMode;
      /** PAY-1 result for this order (aggregated) - computed by caller */
      cashAtStoreAllowed: boolean;
      /** SELL-1 result for this order - computed by caller */
      cashPayoutAllowed?: boolean;
    }
  | { type: "CANCEL"; reason?: string }
  /** staff returned the money of a cancelled order themselves; this only records it (nothing is paid out here) */
  | { type: "REFUND_SENT"; /** bank UTR or similar */ reference: string };

export type TransitionResult =
  | { ok: true; status: OrderStatus; kycStatus: KycStatus; paymentStatus: MachineOrder["paymentStatus"]; paymentMode?: PaymentMode; refundDue?: true; eventType: string; message: string }
  | { ok: false; code: string; message: string; ruleId?: string };

const fail = (code: string, message: string, ruleId?: string): TransitionResult => ({ ok: false, code, message, ruleId });
const TERMINAL: OrderStatus[] = ["HANDED_OVER", "CANCELLED"];
const STORE_BUY_MODES: PaymentMode[] = ["CASH_AT_STORE", "CARD_OR_UPI_AT_STORE", "CHEQUE_DD"];
const SELL_PAYOUT_MODES: PaymentMode[] = ["CASH_PAYOUT", "BANK_TRANSFER_PAYOUT", "CHEQUE_DD"];

const inr = (n: number) => `INR ${n.toLocaleString("en-IN")}`;

/** A BUY order is released (dispatched / handed over) only with the payer and the amount settled. */
function moneyBlocker(o: MachineOrder): TransitionResult | null {
  if (o.payerMismatch) return fail("PAYER_MISMATCH", "The payer's name differs from the KYC name. Confirm the payer first.", "PAY-2");
  if (o.balanceInr > 0) return fail("BALANCE_DUE", `A balance of ${inr(o.balanceInr)} is due. Collect and settle it first.`);
  if (o.balanceInr < 0) return fail("EXCESS_PAID", `The customer paid ${inr(-o.balanceInr)} too much. Return and settle it first.`);
  return null;
}

/** A dispatched courier order that still has no approved KYC: KYC steps move kycStatus only. */
const kycOpenAfterDispatch = (o: MachineOrder) => o.fulfilment === "COURIER" && o.status === "DISPATCHED" && o.kycStatus !== "APPROVED";

/** Paid courier order whose KYC was never submitted: the courier checks the documents at the door. */
export const documentsAtDoor = (o: Pick<MachineOrder, "side" | "fulfilment" | "status" | "paymentStatus" | "kycStatus">) =>
  o.side === "BUY" && o.fulfilment === "COURIER" && o.paymentStatus === "PAID" && o.kycStatus === "NOT_SUBMITTED" && (o.status === "PLACED" || o.status === "DISPATCHED");

/** Can a KYC be sent in now, by the customer or by staff? */
export const canSubmitKyc = (o: Pick<MachineOrder, "status" | "kycStatus">) =>
  o.status === "PLACED" || o.status === "KYC_REJECTED" || (o.status === "DISPATCHED" && (o.kycStatus === "NOT_SUBMITTED" || o.kycStatus === "REJECTED"));

const UTR_MIN = 4;
const UTR_MAX = 60;

function upiStep(o: MachineOrder, a: Extract<Action, { type: "REPORT_PAYMENT" | "PAYMENT_RECEIVED" | "PAYMENT_NOT_RECEIVED" }>): TransitionResult {
  if (o.side !== "BUY") return fail("ILLEGAL_TRANSITION", "Only BUY orders take payment.");
  if (o.paymentStatus === "PAID") return fail("ALREADY_PAID", "The payment for this order is already recorded.");
  if (o.status === "HANDED_OVER") return fail("TERMINAL", "Order is already handed over.");
  const same = { ok: true as const, status: o.status, kycStatus: o.kycStatus, paymentStatus: o.paymentStatus };
  const open = o.paymentReport?.state === "CHECKING";

  switch (a.type) {
    case "REPORT_PAYMENT": {
      if (!o.paymentStarted) return fail("PAYMENT_NOT_STARTED", "Please open the payment page of this order and fill in your details first.");
      if (!(a.amountInr > 0)) return fail("AMOUNT_REQUIRED", "The amount is missing. Please reload the page.");
      const ref = a.reference ? ` (UPI reference ${a.reference})` : "";
      if (!open) {
        const again = o.paymentReport ? " again" : "";
        const late = o.status === "CANCELLED" ? ", after the order was cancelled" : "";
        return { ...same, eventType: "payment.reported", message: `Customer reports${again} that they paid ${inr(a.amountInr)} by UPI${ref}${late}. Not checked yet` };
      }
      // "Done" twice, a reload or a second tab changes nothing; a new reference does
      if (!a.reference || a.reference === o.paymentReport!.reference) return fail("ALREADY_REPORTED", "We already have this. We are checking your payment.");
      return { ...same, eventType: "payment.reference_given", message: `Customer ${o.paymentReport!.reference ? "corrected" : "added"} the UPI reference: ${a.reference}` };
    }
    case "PAYMENT_RECEIVED": {
      if (!Number.isFinite(a.amountInr) || a.amountInr <= 0) return fail("AMOUNT_REQUIRED", "Enter the amount that was received.");
      const reference = a.reference?.trim() ?? "";
      if (reference.length < UTR_MIN || reference.length > UTR_MAX) return fail("REFERENCE_REQUIRED", `Enter the UPI reference number (UTR) of the payment, ${UTR_MIN} to ${UTR_MAX} characters.`);
      const got = `Payment of ${inr(a.amountInr)} received by UPI (reference ${reference}), checked by staff`;
      const paid = { ok: true as const, kycStatus: o.kycStatus, paymentStatus: "PAID" as const, paymentMode: "ONLINE" as const, eventType: "payment.received" };
      if (o.status === "CANCELLED") return { ...paid, status: "CANCELLED", refundDue: true, message: `${got}. The order was already cancelled - refund due` };
      const approved = o.kycStatus === "APPROVED";
      return { ...paid, status: approved ? "PAID" : o.status, message: approved ? got : `${got}. KYC approval still needed before hand-over` };
    }
    case "PAYMENT_NOT_RECEIVED": {
      if (!open) return fail("NO_PAYMENT_REPORT", "There is no reported payment to check on this order. Someone may have answered it already.");
      if (a.report !== o.paymentReport!.version) return fail("REPORT_CHANGED", "The customer sent new payment details a moment ago. Check again before you answer.");
      const reason = a.reason?.trim();
      return { ...same, eventType: "payment.not_received", message: `Reported payment not found in the UPI app${reason ? `: ${reason}` : ""}` };
    }
  }
}

export function transition(o: MachineOrder, a: Action): TransitionResult {
  // the three UPI steps come first: they can also be needed on an order that was cancelled meanwhile
  if (a.type === "REPORT_PAYMENT" || a.type === "PAYMENT_RECEIVED" || a.type === "PAYMENT_NOT_RECEIVED") return upiStep(o, a);
  // money that arrives for an order cancelled in the meantime must not be lost
  if (a.type === "MARK_PAID" && a.received && o.status === "CANCELLED" && o.side === "BUY" && o.paymentStatus !== "PAID")
    return { ok: true, status: "CANCELLED", kycStatus: o.kycStatus, paymentStatus: "PAID", paymentMode: "ONLINE", refundDue: true, eventType: "payment.paid", message: "Payment received after cancellation - refund due" };
  // the only step a cancelled order can still take
  if (a.type === "REFUND_SENT") {
    if (o.refundSent) return fail("REFUND_ALREADY_SENT", "The refund for this order is already recorded as sent.");
    if (o.status !== "CANCELLED" || o.refundDueInr <= 0) return fail("NO_REFUND_DUE", "There is no refund due on this order.");
    const reference = a.reference?.trim() ?? "";
    if (reference.length < 4 || reference.length > 60) return fail("REFERENCE_REQUIRED", "Enter the bank reference (UTR) of the refund, 4 to 60 characters.");
    return {
      ok: true, status: "CANCELLED", kycStatus: o.kycStatus, paymentStatus: o.paymentStatus,
      eventType: "payment.refund_sent", message: `Refund of ${inr(o.refundDueInr)} sent (reference ${reference})`,
    };
  }
  if (TERMINAL.includes(o.status)) return fail("TERMINAL", `Order is already ${o.status.toLowerCase().replace("_", " ")}.`);
  const keep = { kycStatus: o.kycStatus, paymentStatus: o.paymentStatus };

  switch (a.type) {
    case "SUBMIT_KYC": {
      if (!canSubmitKyc(o)) return fail("ILLEGAL_TRANSITION", "KYC can only be submitted for an order that still needs it.");
      return { ok: true, ...keep, status: o.status === "DISPATCHED" ? "DISPATCHED" : "KYC_SUBMITTED", kycStatus: "SUBMITTED", eventType: "kyc.submitted", message: "KYC submitted" };
    }
    case "APPROVE_KYC": {
      const fromSubmitted = o.status === "KYC_SUBMITTED" && o.kycStatus === "SUBMITTED";
      if (kycOpenAfterDispatch(o) && o.kycStatus === "SUBMITTED")
        return { ok: true, ...keep, status: "DISPATCHED", kycStatus: "APPROVED", eventType: "kyc.approved", message: "KYC approved - order already dispatched" };
      const atCounter = o.status === "PLACED" && o.fulfilment === "STORE_PICKUP" && !!a.staffEntered;
      if (!fromSubmitted && !atCounter)
        return fail("ILLEGAL_TRANSITION", "KYC can be approved only after submission (or at the counter for store pickup).");
      if (o.side === "BUY" && o.paymentStatus === "PAID")
        return { ok: true, status: "PAID", kycStatus: "APPROVED", paymentStatus: "PAID", eventType: "kyc.approved", message: "KYC approved - already paid" };
      if (o.side === "BUY")
        return { ok: true, status: "PAYMENT_PENDING", kycStatus: "APPROVED", paymentStatus: "PENDING", eventType: "kyc.approved", message: "KYC approved - payment pending" };
      return { ok: true, status: "KYC_APPROVED", kycStatus: "APPROVED", paymentStatus: "NOT_DUE", eventType: "kyc.approved", message: "KYC approved" };
    }
    case "REJECT_KYC": {
      const afterDispatch = kycOpenAfterDispatch(o) && o.kycStatus === "SUBMITTED";
      if (o.status !== "KYC_SUBMITTED" && !afterDispatch && !(o.status === "PLACED" && o.fulfilment === "STORE_PICKUP"))
        return fail("ILLEGAL_TRANSITION", "KYC can be rejected only after submission.");
      if (!a.reason?.trim()) return fail("REASON_REQUIRED", "A rejection reason is required.");
      return { ok: true, ...keep, status: afterDispatch ? "DISPATCHED" : "KYC_REJECTED", kycStatus: "REJECTED", eventType: "kyc.rejected", message: `KYC rejected: ${a.reason.trim()}` };
    }
    case "MARK_PAID": {
      if (o.side !== "BUY") return fail("ILLEGAL_TRANSITION", "Only BUY orders take payment.");
      if (o.paymentStatus === "PAID") return fail("ALREADY_PAID", "This order is already paid.");
      if (!canPayOnline(o) && !(a.received && o.status === "KYC_REJECTED"))
        return o.status === "KYC_REJECTED"
          ? fail("KYC_REJECTED", "KYC must be re-submitted before payment.")
          : fail("ILLEGAL_TRANSITION", "Order is not awaiting payment.");
      const approved = o.kycStatus === "APPROVED";
      return {
        ok: true, status: approved ? "PAID" : o.status, kycStatus: o.kycStatus, paymentStatus: "PAID", paymentMode: "ONLINE",
        eventType: "payment.paid", message: approved ? "Payment received" : "Payment received - KYC approval still needed before hand-over",
      };
    }
    case "SETTLE_BALANCE": {
      if (o.paymentStatus !== "PAID" || o.balanceInr === 0) return fail("NO_BALANCE", "There is no balance to settle on this order.");
      return {
        ok: true, ...keep, status: o.status, eventType: "payment.balance_settled",
        message: o.balanceInr > 0 ? `Balance of ${inr(o.balanceInr)} received` : `Excess of ${inr(-o.balanceInr)} returned to the customer`,
      };
    }
    case "DISPATCH": {
      if (o.fulfilment !== "COURIER") return fail("ILLEGAL_TRANSITION", "Only Courier orders are dispatched.");
      if (o.status === "DISPATCHED") return fail("ILLEGAL_TRANSITION", "Order is already dispatched.");
      if (o.kycStatus === "SUBMITTED") return fail("KYC_NOT_APPROVED", "Review the submitted KYC before dispatch.", "KYC-1");
      if (o.kycStatus === "REJECTED") return fail("KYC_NOT_APPROVED", "The KYC was rejected. The customer must re-submit it before dispatch.", "KYC-1");
      if (o.paymentStatus !== "PAID") return fail("NOT_PAID", "Courier orders are dispatched only after payment.");
      // no KYC yet is fine (checked at the door), but only on an order that never had one
      const atDoor = documentsAtDoor(o);
      if (!atDoor && o.kycStatus !== "APPROVED") return fail("KYC_NOT_APPROVED", "Courier orders are dispatched only after KYC approval.", "KYC-1");
      if (!atDoor && o.status !== "PAID") return fail("ILLEGAL_TRANSITION", "Order is not awaiting dispatch.");
      if (o.travelMissing) return fail("TRAVEL_DETAILS_MISSING", "The departure date is missing. Get the travel details before dispatch.", "ELIG-3");
      if (o.addressMissing) return fail("ADDRESS_MISSING", "There is no delivery address on this order. Ask the customer to add it on their order page (Track Order), then dispatch.");
      const blocked = moneyBlocker(o);
      if (blocked) return blocked;
      if (!a.courierName?.trim() || !a.awb?.trim()) return fail("COURIER_DETAILS_REQUIRED", "Courier name and AWB are required.");
      return { ok: true, ...keep, status: "DISPATCHED", eventType: "order.dispatched", message: `Dispatched via ${a.courierName.trim()} (AWB ${a.awb.trim()})${atDoor ? " - documents to be checked at the door" : ""}` };
    }
    case "HAND_OVER": {
      if (o.kycStatus !== "APPROVED")
        return fail("KYC_NOT_APPROVED", kycOpenAfterDispatch(o) ? "Record the documents checked at the door as KYC and approve it before hand-over." : "Hand-over requires approved KYC.", "KYC-1");
      if (!a.originalsSighted) return fail("ORIGINALS_NOT_SIGHTED", "Original passport must be sighted and match KYC.", "KYC-2");
      if (!a.inPerson) return fail("NOT_IN_PERSON", "Forex must be handed to the applicant in person.", "ELIG-1");
      if (o.fulfilment === "COURIER" && o.status !== "DISPATCHED") return fail("NOT_DISPATCHED", "Courier orders must be dispatched first.");

      if (o.side === "SELL") {
        const mode = a.paymentMode;
        if (!mode || !SELL_PAYOUT_MODES.includes(mode)) return fail("PAYOUT_MODE_REQUIRED", "Choose a payout mode.");
        if (mode === "CASH_PAYOUT" && !a.cashPayoutAllowed)
          return fail("CASH_PAYOUT_LIMIT", "Cash payout exceeds the permitted limit; pay by bank transfer or cheque/DD.", "SELL-1");
        return { ok: true, status: "HANDED_OVER", kycStatus: o.kycStatus, paymentStatus: "PAID", paymentMode: mode, eventType: "order.handed_over", message: "Exchange completed and paid out" };
      }

      // taking money at the counter now could make the customer pay twice
      if (o.paymentReport?.state === "CHECKING")
        return fail("PAYMENT_TO_CHECK", "The customer reported a UPI payment. Check the UPI app and record it as received or not received first.");
      // paid online while the hand-over dialog was open: do not let the counter take money as well
      if (o.paymentStatus === "PAID" && a.paymentMode)
        return fail("ALREADY_PAID", "This order was already paid online. Do not take any payment at the counter; hand over without a payment mode.");
      const blocked = moneyBlocker(o);
      if (blocked) return blocked;
      if (o.paymentStatus === "PAID")
        return { ok: true, status: "HANDED_OVER", kycStatus: o.kycStatus, paymentStatus: "PAID", eventType: "order.handed_over", message: "Handed over to applicant" };
      // unpaid BUY: only store pickup may pay at the counter
      if (o.fulfilment !== "STORE_PICKUP") return fail("NOT_PAID", "Payment must be recorded before hand-over.");
      const mode = a.paymentMode;
      if (!mode || !STORE_BUY_MODES.includes(mode)) return fail("PAYMENT_MODE_REQUIRED", "Choose how the customer paid at the store.");
      if (mode === "CASH_AT_STORE" && !a.cashAtStoreAllowed)
        return fail("CASH_LIMIT", "Cash is not permitted above the PAY-1 limit for this customer.", "PAY-1");
      return { ok: true, status: "HANDED_OVER", kycStatus: o.kycStatus, paymentStatus: "PAID", paymentMode: mode, eventType: "order.handed_over", message: "Paid at store and handed over" };
    }
    case "CANCEL": {
      const refundDue = o.side === "BUY" && o.paymentStatus === "PAID";
      const message = `${a.reason ? `Cancelled: ${a.reason}` : "Cancelled"}${refundDue ? " - refund due" : o.paymentReport?.state === "CHECKING" ? " - a reported UPI payment still has to be checked" : ""}`;
      return { ok: true, ...keep, status: "CANCELLED", ...(refundDue ? { refundDue: true as const } : {}), eventType: "order.cancelled", message };
    }
  }
}

/**
 * Can the customer pay online now? BUY only, before or after KYC, but not while a rejected KYC is
 * waiting to be re-submitted.
 */
export const canPayOnline = (o: Pick<MachineOrder, "side" | "paymentStatus" | "status">) =>
  o.side === "BUY" && o.paymentStatus !== "PAID" && ["PLACED", "KYC_SUBMITTED", "KYC_APPROVED", "PAYMENT_PENDING"].includes(o.status);

/* ------------------------------------------------------------------ */
/* Executor                                                            */
/* ------------------------------------------------------------------ */

export class TransitionError extends Error {
  constructor(public code: string, message: string, public ruleId?: string) {
    super(message);
  }
}

type Actor = { kind: "CUSTOMER" | "ADMIN" | "SYSTEM"; name: string; ip?: string };

/** Hold the order row until the transaction ends, so payment, KYC and staff actions take turns. */
export const lockOrder = (tx: Prisma.TransactionClient, orderId: string) => tx.$executeRaw`SELECT id FROM orders WHERE id = ${orderId} FOR UPDATE`;

/**
 * Persist a transition. `extra` lets the caller add order/kyc field updates
 * (e.g. courier details, payer info, rejection reason) in the same transaction.
 */
export async function applyTransition(
  orderId: string,
  action: Action,
  actor: Actor,
  extra: {
    order?: Prisma.OrderUpdateInput;
    kyc?: Prisma.KycRecordUpdateInput;
    meta?: Record<string, unknown>;
    tx?: Prisma.TransactionClient;
  } = {},
) {
  const { prisma } = await import("@/lib/db");
  const { audit } = await import("@/lib/audit");

  const run = async (tx: Prisma.TransactionClient) => {
    await lockOrder(tx, orderId);
    const order = await tx.order.findUnique({ where: { id: orderId }, include: { kyc: true } });
    if (!order) throw new TransitionError("NOT_FOUND", "Order not found");
    // the hand-over dialog can confirm (or withdraw) the payer in the same step
    const payerMatchesApplicant = typeof extra.order?.payerMatchesApplicant === "boolean" ? extra.order.payerMatchesApplicant : order.payerMatchesApplicant;
    const m = toMachineOrder({ ...order, payerMatchesApplicant });
    const r = transition(m, action);
    if (!r.ok) throw new TransitionError(r.code, r.message, r.ruleId);
    if (action.type === "PAYMENT_RECEIVED") {
      const other = await tx.order.findFirst({ where: { id: { not: orderId }, paymentReference: action.reference.trim() }, select: { ref: true } });
      if (other) throw new TransitionError("REFERENCE_USED", `This payment reference is already recorded on order ${other.ref}. Check that this is another payment.`);
    }
    const takesPayment = action.type === "MARK_PAID" || action.type === "PAYMENT_RECEIVED";
    const payer = action.type === "PAYMENT_RECEIVED" ? action.payerName?.trim() || order.paymentReportName : action.type === "MARK_PAID" ? action.payerName : null;
    const now = new Date();

    const orderData: Prisma.OrderUpdateInput = {
      status: r.status,
      paymentStatus: r.paymentStatus,
      ...(r.paymentMode ? { paymentMode: r.paymentMode } : {}),
      ...(action.type === "SUBMIT_KYC" ? { kycSubmittedAt: now } : {}),
      ...(action.type === "APPROVE_KYC" ? { kycApprovedAt: now } : {}),
      ...(takesPayment || (action.type === "HAND_OVER" && m.paymentStatus !== "PAID") ? { paidAt: now } : {}),
      ...(action.type === "DISPATCH" ? { dispatchedAt: now, courierName: action.courierName.trim(), courierAwb: action.awb.trim() } : {}),
      ...(action.type === "HAND_OVER" ? { handedOverAt: now } : {}),
      ...(action.type === "CANCEL" ? { cancelledAt: now } : {}),
      ...(r.refundDue ? { refundDueAt: now } : {}),
      ...(action.type === "REFUND_SENT"
        ? { refundSentAt: now, refundSentInr: m.refundDueInr, refundReference: action.reference.trim(), refundSentBy: actor.name }
        : {}),
      ...(takesPayment ? { amountPaidInr: action.amountInr, payerName: payer } : {}),
      ...(action.type === "PAYMENT_RECEIVED" ? { paymentReference: action.reference.trim() } : {}),
      // a corrected reference keeps the time and the amount of the report it belongs to
      ...(action.type === "REPORT_PAYMENT" && m.paymentReport?.state !== "CHECKING"
        ? { paymentReportedAt: now, paymentReportedInr: action.amountInr, paymentNotFoundAt: null, paymentNotFoundReason: null }
        : {}),
      ...(action.type === "REPORT_PAYMENT" && action.reference ? { paymentReportRef: action.reference } : {}),
      ...(action.type === "PAYMENT_NOT_RECEIVED" ? { paymentNotFoundAt: now, paymentNotFoundReason: action.reason?.trim() || null } : {}),
      ...(action.type === "SETTLE_BALANCE" || (action.type === "HAND_OVER" && order.side === "BUY" && m.paymentStatus !== "PAID") ? { amountPaidInr: order.totalInr } : {}),
      // compared afresh whenever either name changes, so an earlier staff confirmation never carries over
      ...(takesPayment ? { payerMatchesApplicant: isKycName(payer ?? "", order.kyc?.fullName) } : {}),
      ...(action.type === "SUBMIT_KYC" && order.payerName ? { payerMatchesApplicant: isKycName(order.payerName, order.kyc?.fullName) } : {}),
      ...(extra.order ?? {}),
    };
    const updated = await tx.order.update({ where: { id: orderId }, data: orderData });

    if (order.kyc) {
      const kycData: Prisma.KycRecordUpdateInput = {
        status: r.kycStatus,
        ...(action.type === "APPROVE_KYC" || action.type === "REJECT_KYC" ? { reviewedAt: now } : {}),
        ...(action.type === "REJECT_KYC" ? { rejectionReason: action.reason.trim() } : {}),
        ...(action.type === "APPROVE_KYC" ? { rejectionReason: null } : {}),
        ...(action.type === "SUBMIT_KYC" ? { submittedAt: now, rejectionReason: null } : {}),
        ...(action.type === "HAND_OVER" ? { originalsSighted: true } : {}),
        ...(extra.kyc ?? {}),
      };
      await tx.kycRecord.update({ where: { id: order.kyc.id }, data: kycData });
    }

    const refund = action.type === "REFUND_SENT" ? { refundSentInr: m.refundDueInr, reference: action.reference.trim() } : {};
    const upi =
      action.type === "REPORT_PAYMENT" ? { amountInr: action.amountInr, reference: action.reference, totalInr: Number(order.totalInr) }
      : action.type === "PAYMENT_RECEIVED" ? { amountInr: action.amountInr, reference: action.reference.trim(), payerName: payer, totalInr: Number(order.totalInr) }
      : action.type === "PAYMENT_NOT_RECEIVED" ? { reason: action.reason?.trim() || null, reference: m.paymentReport?.reference ?? null }
      : {};
    await tx.orderEvent.create({
      data: { orderId, type: r.eventType, message: r.message, actor: actor.kind, meta: { ...(action.type === "SETTLE_BALANCE" ? { reference: action.reference ?? null } : {}), ...refund, ...upi, ...extra.meta } as Prisma.InputJsonValue },
    });
    if (takesPayment || action.type === "SUBMIT_KYC") {
      const f = paymentFacts({ ...updated, kyc: order.kyc && { status: r.kycStatus, fullName: order.kyc.fullName } });
      const why = action.type === "PAYMENT_RECEIVED" ? "Amount received differs from the order total" : "Total changed after payment";
      const notes: [string, string][] = [
        ...(f.payerCheck === "MISMATCH" ? [["payment.payer_mismatch", "Payer name differs from the KYC name - staff must confirm the payer"] as [string, string]] : []),
        ...(f.balanceDueInr ? [["payment.balance_due", `${why} - balance of ${inr(f.balanceDueInr)} due`] as [string, string]] : []),
        ...(f.excessPaidInr ? [["payment.excess_paid", `${why} - ${inr(f.excessPaidInr)} to be returned`] as [string, string]] : []),
      ];
      for (const [type, message] of notes) await tx.orderEvent.create({ data: { orderId, type, message, actor: "SYSTEM", meta: {} } });
    }
    await audit(tx, {
      actor: actor.name,
      action: `order.${action.type.toLowerCase()}`,
      entity: "Order",
      entityId: orderId,
      before: { status: order.status, paymentStatus: order.paymentStatus, kycStatus: m.kycStatus },
      after: { status: r.status, paymentStatus: r.paymentStatus, kycStatus: r.kycStatus, ...refund, ...upi },
      ip: actor.ip,
    });
    return { order: updated, result: r };
  };

  const out = extra.tx ? await run(extra.tx) : await prisma.$transaction(run);

  return out;
}
