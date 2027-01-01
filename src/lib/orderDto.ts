/** Shapes shared by admin lists, SSE events and the customer timeline. Never include raw KYC data here. */
import type { Prisma } from "@prisma/client";
import { COMPLIANCE } from "@/config/compliance";
import { OWN_ACCOUNT } from "@/config/ownAccount";
import { prisma, num } from "@/lib/db";
import { formatDate, formatDateTime, formatInr, maskId } from "@/lib/format";
import { formatAddress, needsAddress } from "@/lib/deliveryAddress";
import { documentsHowTo } from "@/lib/documentsCopy";
import { canPayOnline, canSubmitKyc, documentsAtDoor } from "@/lib/orderMachine";
import { paymentFacts, reportTotalChanged, type PaymentFacts, type PaymentReport } from "@/lib/paymentFacts";
import type { KycStatus, OrderStatus } from "@/lib/schemas";
import { SUPPORT_PHONES } from "@/lib/site";

export const liveOrderInclude = {
  lines: { orderBy: { position: "asc" } },
  extraPayments: true,
  kyc: { select: { status: true, fullName: true, rejectionReason: true, originalsSighted: true, savedFrom: { select: { ref: true } }, addressLine1: true, addressLine2: true, city: true, state: true, pincode: true } },
} satisfies Prisma.OrderInclude;

export type OrderWithLive = Prisma.OrderGetPayload<{ include: typeof liveOrderInclude }>;

export type LiveOrderDTO = {
  id: string;
  ref: string;
  createdAt: string;
  side: "BUY" | "SELL";
  status: OrderStatus;
  fulfilment: "COURIER" | "STORE_PICKUP";
  purpose: string;
  destinationCountry: string | null;
  mobile: string;
  customerName: string | null;
  panMasked: string;
  passportMasked: string;
  lines: { currency: string; forexAmount: number; rate: number; inrAmount: number }[];
  grossInr: number;
  serviceChargeInr: number;
  gstInr: number;
  tcsInr: number;
  totalInr: number;
  usdEquivalent: number;
  kycStatus: KycStatus;
  paymentStatus: "NOT_DUE" | "PENDING" | "PAID";
  paymentMode: string | null;
  isHighValue: boolean;
  flags: string[];
  courierName: string | null;
  courierAwb: string | null;
  dispatchedAt: string | null;
  handedOverAt: string | null;
  paidAt: string | null;
  /**
   * Paid courier order whose KYC was never submitted: the courier checks the documents at the door.
   * True before and after dispatch, until a KYC is recorded (by staff) or uploaded (by the customer).
   */
  documentsAtDoor: boolean;
  /** returning customer: ref of the earlier order whose details filled this KYC, else null */
  savedFromRef: string | null;
  /** courier orders: where to deliver, on one line; null = no address on file (dispatch is refused) or Store Pickup */
  deliveryAddress: string | null;
} & PaymentFacts; // paymentReport, payerCheck, payerName, paidKycPending, amountPaidInr, balanceDueInr, excessPaidInr, refundDue, refundDueInr, refundSentAt, refundSentInr, refundReference, refundSentBy

/** The row's own strings, typed for the state machine's helpers. */
const machineFields = (o: OrderWithLive) => ({
  side: o.side as "BUY" | "SELL",
  status: o.status as OrderStatus,
  fulfilment: o.fulfilment as "COURIER" | "STORE_PICKUP",
  paymentStatus: o.paymentStatus as LiveOrderDTO["paymentStatus"],
  kycStatus: (o.kyc?.status ?? "NOT_SUBMITTED") as KycStatus,
});

export function toLiveOrderDto(o: OrderWithLive): LiveOrderDTO {
  return {
    id: o.id,
    ref: o.ref,
    createdAt: o.createdAt.toISOString(),
    side: o.side as LiveOrderDTO["side"],
    status: o.status as OrderStatus,
    fulfilment: o.fulfilment as LiveOrderDTO["fulfilment"],
    purpose: o.purpose,
    destinationCountry: o.destinationCountry,
    mobile: o.mobile,
    customerName: o.customerName ?? o.kyc?.fullName ?? null,
    panMasked: maskId(o.pan),
    passportMasked: maskId(o.passportNumber),
    lines: o.lines.map((l) => ({ currency: l.currency, forexAmount: num(l.forexAmount), rate: num(l.rate), inrAmount: num(l.inrAmount) })),
    grossInr: num(o.grossInr),
    serviceChargeInr: num(o.serviceChargeInr),
    gstInr: num(o.gstInr),
    tcsInr: num(o.tcsInr),
    totalInr: num(o.totalInr),
    usdEquivalent: num(o.usdEquivalent),
    kycStatus: (o.kyc?.status ?? "NOT_SUBMITTED") as KycStatus,
    paymentStatus: o.paymentStatus as LiveOrderDTO["paymentStatus"],
    paymentMode: o.paymentMode,
    isHighValue: o.isHighValue,
    flags: (o.flags as unknown as string[]) ?? [],
    courierName: o.courierName,
    courierAwb: o.courierAwb,
    dispatchedAt: o.dispatchedAt?.toISOString() ?? null,
    handedOverAt: o.handedOverAt?.toISOString() ?? null,
    paidAt: o.paidAt?.toISOString() ?? null,
    documentsAtDoor: documentsAtDoor(machineFields(o)),
    savedFromRef: o.kyc?.savedFrom?.ref ?? null,
    deliveryAddress: o.fulfilment === "COURIER" ? formatAddress(o.kyc) : null,
    ...paymentFacts(o),
  };
}

export async function getLiveOrderDto(id: string) {
  const o = await prisma.order.findUnique({ where: { id }, include: liveOrderInclude });
  return o ? toLiveOrderDto(o) : null;
}

/* ---------- customer-facing timeline (Track Order / order page) ---------- */

export type TimelineStep = { key: string; label: string; state: "done" | "current" | "pending" | "error"; at?: string | null; detail?: string | null };

export type PublicOrderStatus = {
  ref: string;
  side: "BUY" | "SELL";
  status: OrderStatus;
  fulfilment: "COURIER" | "STORE_PICKUP";
  totalInr: number;
  lines: { currency: string; forexAmount: number }[];
  timeline: TimelineStep[];
  /** false while a reported payment is being checked: nobody should pay twice */
  canPay: boolean;
  /** the customer says they paid by UPI; not paid until staff have seen the money */
  paymentReported: "CHECKING" | "NOT_FOUND" | null;
  needsKyc: boolean;
  /** the last KYC was rejected and has to be sent again */
  kycRejected: boolean;
  /** no KYC was ever sent: show the list of documents to upload or keep ready */
  documentsOpen: boolean;
  /** paid courier order without a delivery address: asked on the order page, no second payment */
  needsAddress: boolean;
  rejectionReason: string | null;
  nextStep: string;
  paid: boolean;
  /** the order is paid, and the customer says they paid another time; null = no, or staff have recorded it */
  extraReported: "CHECKING" | "NOT_FOUND" | null;
  /** money matters the customer must know about: cash limit, balance, excess, refund, payer check */
  notices: string[];
};

/** `reportTotalInr`: the order total when the customer reported their payment without saying how much (lib/orderAccess.ts) */
export function toPublicStatus(o: OrderWithLive, reportTotalInr: number | null = null): PublicOrderStatus {
  const m = machineFields(o);
  const { side, status, fulfilment, kycStatus: kyc } = m;
  const money = paymentFacts(o);
  const marked = m.paymentStatus === "PAID";
  /** marked paid by a simulated payment: never tell the customer that we have their money */
  const unproven = money.unverifiedPayment;
  const paid = marked && !unproven;
  const report = money.paymentReport?.extra ? null : money.paymentReport;
  const extra = money.paymentReport?.extra ? money.paymentReport : null;
  const checking = report?.state === "CHECKING";
  const notFound = report?.state === "NOT_FOUND";
  const canPay = canPayOnline(m) && !checking;
  const atDoor = documentsAtDoor(m);
  const addressOpen = marked && needsAddress(o);
  const blocked = unproven || money.payerCheck === "MISMATCH" || money.balanceDueInr > 0 || money.excessPaidInr > 0;
  const steps: TimelineStep[] = [{ key: "placed", label: "Order placed", state: "done", at: o.createdAt.toISOString() }];

  const kycStep: TimelineStep =
    kyc === "REJECTED" ? { key: "kyc", label: "KYC rejected", state: "error", detail: o.kyc?.rejectionReason ?? null }
    : kyc === "APPROVED" ? { key: "kyc", label: "KYC approved", state: "done", at: o.kycApprovedAt?.toISOString() }
    : kyc === "SUBMITTED" ? { key: "kyc", label: "KYC submitted - under review", state: "current", at: o.kycSubmittedAt?.toISOString() }
    : { key: "kyc", label: fulfilment === "STORE_PICKUP" ? "Documents: online or at the store" : "Documents: online or at your door", state: atDoor && !o.dispatchedAt ? "pending" : "current" };
  // dispatched, or ready to be, before the KYC: the documents come after the dispatch
  const kycAfterDispatch = atDoor || (!!o.dispatchedAt && kyc !== "APPROVED");
  if (!kycAfterDispatch) steps.push(kycStep);

  if (side === "BUY" && !(unproven && status === "HANDED_OVER"))
    steps.push({
      key: "payment",
      label: paid ? "Payment received" : checking || (unproven && !notFound) ? "Checking your payment" : notFound ? "Payment not found" : fulfilment === "STORE_PICKUP" && kyc !== "APPROVED" ? "Payment (online or at store)" : "Payment",
      state: paid ? "done" : notFound ? "error" : canPay || checking || unproven ? "current" : "pending",
      at: paid ? o.paidAt?.toISOString() : checking ? report!.reportedAt : notFound ? report!.notFoundAt : null,
    });

  if (fulfilment === "COURIER")
    steps.push({
      key: "dispatch",
      label: o.dispatchedAt ? "Courier dispatched" : "Courier dispatch",
      state: o.dispatchedAt ? "done" : (status === "PAID" || atDoor) && !blocked && !addressOpen ? "current" : "pending",
      at: o.dispatchedAt?.toISOString(),
      detail: o.dispatchedAt ? `${o.courierName ?? ""} · AWB ${o.courierAwb ?? ""}` : null,
    });

  if (kycAfterDispatch) steps.push(kycStep);

  steps.push({
    key: "handover",
    label: status === "HANDED_OVER" ? (side === "SELL" ? "Exchange completed" : "Handed over") : side === "SELL" ? "Exchange at store" : fulfilment === "COURIER" ? "Delivered to you" : "Pick up from store",
    state: status === "HANDED_OVER" ? "done" : "pending",
    at: o.handedOverAt?.toISOString(),
  });
  // a cancelled order keeps only what really happened
  if (status === "CANCELLED") steps.splice(0, steps.length, ...steps.filter((s) => s.state === "done" || s.state === "error"), { key: "cancelled", label: "Cancelled", state: "error", at: o.cancelledAt?.toISOString() });
  if (status === "CANCELLED" && checking) steps.push({ key: "payment", label: "Checking your payment", state: "current", at: report!.reportedAt });
  if (extra?.state === "CHECKING") steps.push({ key: "extra", label: "Checking another payment", state: "current", at: extra.reportedAt });
  if (money.refundSentAt) steps.push({ key: "refund", label: "Refund sent", state: "done", at: money.refundSentAt });
  if (money.refundDue) steps.push({ key: "refund", label: "Refund being arranged", state: "current", at: o.refundDueAt?.toISOString() });

  const needsKyc = canSubmitKyc(m);
  const howTo = documentsHowTo(fulfilment);
  const sendAgain = `Please correct your documents and upload them again${fulfilment === "STORE_PICKUP" ? ", or bring the originals and photocopies to the store" : ""}.`;
  /** an open order with a reported payment: the payment first, then the documents */
  const reportedStep = () =>
    [
      kyc === "APPROVED" ? "Your documents are approved." : "",
      notFound ? "We could not find your payment. Please read the message below before you pay again."
      : kyc === "SUBMITTED" ? "We are checking your payment and your documents. Please do not pay again."
      : "We are checking your payment. Please do not pay again.",
      kyc === "REJECTED" ? sendAgain : kyc === "NOT_SUBMITTED" ? howTo : "",
    ].filter(Boolean).join(" ");
  const call = `call us on ${SUPPORT_PHONES.join(" or ")}`;
  const unprovenStep = () =>
    [
      status === "DISPATCHED" ? "On the way. We need to check the payment of this order with you before the courier hands it over." : "We need to check the payment of this order with you first. Our team will contact you.",
      addressOpen ? "Add your delivery address below." : "",
      kyc === "REJECTED" ? sendAgain : kyc === "NOT_SUBMITTED" ? howTo : "",
    ].filter(Boolean).join(" ");
  const nextStep =
    status === "HANDED_OVER" ? "Completed. Thank you for exchanging with APB."
    : status === "CANCELLED" ? (money.refundSentAt ? "This order was cancelled and your refund has been sent." : money.refundDue ? "This order was cancelled. A refund of your payment is being arranged." : checking ? "This order was cancelled. You told us that you had already paid: we are checking that now, and will return the money if it reached us." : notFound ? "This order was cancelled. We could not find the payment you told us about; see below." : unproven ? `This order was cancelled. If you paid for it, please ${call}.` : "This order was cancelled.")
    : checking || notFound ? reportedStep()
    : unproven ? unprovenStep()
    : status === "KYC_REJECTED" ? `${sendAgain} ${paid ? "Your order stays paid." : side === "BUY" ? "You can pay online as soon as they are sent." : ""}`.trim()
    : status === "PAYMENT_PENDING" && canPay ? "Your documents are approved. Complete your payment."
    : status === "KYC_SUBMITTED" ? `${paid ? "Payment received. " : ""}We are checking your documents.${canPay ? " You can pay online now." : ""}`
    : addressOpen ? `Payment received. Add your delivery address so that we can send your order.${kyc === "NOT_SUBMITTED" ? ` ${howTo}` : ""}`
    : status === "PLACED" && fulfilment === "COURIER" ? `${paid ? "Payment received." : "Pay online to confirm your order."} ${howTo}`
    : status === "PLACED" && side === "BUY" ? `${paid ? "Payment received." : "Pay online now or at the store."} ${howTo}`
    : status === "PLACED" ? `Visit the store with your foreign currency. ${howTo}`
    : status === "PAID" && blocked ? "Payment received and documents approved. We need to settle one more thing with you first; see below."
    : status === "PAID" && fulfilment === "COURIER" ? "Payment received - we are preparing your courier."
    : status === "PAID" ? "Payment received - your order is ready for pickup."
    : status === "DISPATCHED" && kyc === "NOT_SUBMITTED" ? `On the way. ${howTo}`
    : status === "DISPATCHED" && kyc === "REJECTED" ? "On the way, but your documents need a correction. Please upload them again so that the courier can hand over your order."
    : status === "DISPATCHED" && kyc === "SUBMITTED" ? "On the way. We are checking your documents. Keep your original passport ready to show the courier."
    : status === "DISPATCHED" && blocked ? "On the way. We need to settle one more thing with you before the courier hands over your order; see below."
    : status === "DISPATCHED" ? "On the way. Keep your original passport ready to show the courier."
    : side === "SELL" && kyc === "APPROVED" ? "Visit the store with your foreign currency and original ID."
    : "We will update you shortly.";

  // PAY-1 as checked at the last submit (checkout or late KYC); matters only while cash is an option
  const noCash =
    side === "BUY" && fulfilment === "STORE_PICKUP" && !paid && !checking && status !== "CANCELLED" &&
    (o.quoteSnapshot as { compliance?: { cashAtStoreAllowed?: boolean } } | null)?.compliance?.cashAtStoreAllowed === false;

  const alreadyPaid = status === "CANCELLED" ? "Your payment for this order is already recorded." : "This order is already paid.";
  // only an amount that the customer stated
  const amount = (r: PaymentReport) => (r.amountInr === null ? "" : ` ${formatInr(r.amountInr, 0)}`);
  const of = (r: PaymentReport) => (r.amountInr === null ? "" : ` of${amount(r)}`);
  const totalChanged = reportTotalChanged(report, num(o.totalInr), reportTotalInr);
  const notices = [
    ...(checking ? [`You told us on ${formatDateTime(report!.reportedAt)} that you paid${amount(report!)} by UPI. Our team is checking it in our bank account. Please do not pay again.${totalChanged ? ` The order total is now ${formatInr(num(o.totalInr), 0)}: our team will contact you about the difference.` : ""}`] : []),
    ...(notFound ? [`We could not find your UPI payment${of(report!)}. If the money left your account, do not pay again: send us the UPI reference number on the payment page, or ${call}.`] : []),
    ...(unproven && !checking && !notFound && status !== "CANCELLED" && status !== "HANDED_OVER" ? [`We have not confirmed a payment for this order yet, and can hand over the forex only after that. If you have already paid, please ${call}.`] : []),
    ...(extra?.state === "CHECKING" ? [`${alreadyPaid} You told us on ${formatDateTime(extra.reportedAt)} about another UPI payment${of(extra)}. Our team is checking it. Please do not pay again.`] : []),
    ...(extra?.state === "NOT_FOUND" ? [`${alreadyPaid} We could not find another UPI payment${of(extra)}. Please do not pay again. If that money left your account as well, send us its UPI reference number on the payment page, or ${call}.`] : []),
    ...(money.extraToReturnInr ? [`${alreadyPaid} We received another ${formatInr(money.extraToReturnInr, 0)} for it. Our team will contact you about this money. Please do not pay again.`] : []),
    ...money.extraPayments.filter((e) => e.returnedAt).map((e) => `Extra payment returned: ${formatInr(e.amountInr, 0)} on ${formatDate(e.returnedAt!)}.`),
    ...(noCash ? [`Cash cannot be accepted for this order: the limit is ${formatInr(COMPLIANCE.pay.cashAcceptanceLimitInr, 0)} in total over ${COMPLIANCE.pay.aggregationWindowDays} days. Pay online, or by card, UPI or cheque/DD at the store.`] : []),
    ...(money.balanceDueInr ? [`Balance due: ${formatInr(money.balanceDueInr, 0)}. We received less than the order total, or the details in your KYC changed the tax (TCS) after you paid. Our team will contact you to collect it${status === "HANDED_OVER" ? "" : " before we hand over your order"}.`] : []),
    ...(money.excessPaidInr ? [`You paid ${formatInr(money.excessPaidInr, 0)} more than is due, or the details in your KYC lowered the tax (TCS) after you paid. Our team will contact you to return it.`] : []),
    ...(money.payerCheck === "MISMATCH" && status !== "CANCELLED" ? [OWN_ACCOUNT.nameDiffersPaid] : []),
    // never the reference: this also goes to Track Order (the order page adds it)
    ...(money.refundSentAt ? [`Refund sent: ${formatInr(money.refundSentInr, 0)} on ${formatDate(money.refundSentAt)}.`] : []),
    ...(money.refundDue ? [`Refund due: ${formatInr(money.refundDueInr, 0)}. Our team is arranging it and will contact you.`] : []),
  ];

  return {
    ref: o.ref,
    side,
    status,
    fulfilment,
    totalInr: num(o.totalInr),
    lines: o.lines.map((l) => ({ currency: l.currency, forexAmount: num(l.forexAmount) })),
    timeline: steps,
    canPay,
    paymentReported: report?.state ?? null,
    extraReported: extra?.state ?? null,
    needsKyc,
    kycRejected: needsKyc && kyc === "REJECTED",
    needsAddress: addressOpen,
    documentsOpen: needsKyc && kyc === "NOT_SUBMITTED",
    rejectionReason: kyc === "REJECTED" ? o.kyc?.rejectionReason ?? null : null,
    nextStep,
    paid,
    notices,
  };
}

/** Track Order before the OTP: how far the order is, and nothing anybody else should read. */
export type TrackStatus = Pick<PublicOrderStatus, "ref" | "nextStep" | "canPay" | "paymentReported" | "needsKyc" | "kycRejected" | "needsAddress"> & {
  timeline: TimelineStep[];
  /** a reason or a money matter is waiting on the order page */
  hasMessage: boolean;
};

export function toTrackStatus(o: OrderWithLive): TrackStatus {
  const s = toPublicStatus(o);
  return {
    ref: s.ref,
    nextStep: s.nextStep,
    canPay: s.canPay,
    paymentReported: s.paymentReported,
    needsKyc: s.needsKyc,
    kycRejected: s.kycRejected,
    needsAddress: s.needsAddress,
    // no details: they hold the rejection reason and the courier's AWB, which leads to the address
    timeline: s.timeline.map(({ key, label, state, at }) => ({ key, label, state, at })),
    hasMessage: s.notices.length > 0 || !!s.rejectionReason,
  };
}
