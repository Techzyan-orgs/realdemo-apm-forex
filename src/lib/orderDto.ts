/** Shapes shared by admin lists, SSE events and the customer timeline. Never include raw KYC data here. */
import type { Prisma } from "@prisma/client";
import { COMPLIANCE } from "@/config/compliance";
import { prisma, num } from "@/lib/db";
import { formatDate, formatInr, maskId } from "@/lib/format";
import { canPayOnline } from "@/lib/orderMachine";
import { paymentFacts, type PaymentFacts } from "@/lib/paymentFacts";
import type { KycStatus, OrderStatus } from "@/lib/schemas";

export const liveOrderInclude = {
  lines: { orderBy: { position: "asc" } },
  kyc: { select: { status: true, fullName: true, rejectionReason: true, originalsSighted: true } },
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
} & PaymentFacts; // payerCheck, payerName, paidKycPending, amountPaidInr, balanceDueInr, excessPaidInr, refundDue, refundDueInr, refundSentAt, refundSentInr, refundReference, refundSentBy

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
  canPay: boolean;
  needsKyc: boolean;
  rejectionReason: string | null;
  nextStep: string;
  paid: boolean;
  /** money matters the customer must know about: cash limit, balance, excess, refund, payer check */
  notices: string[];
};

export function toPublicStatus(o: OrderWithLive): PublicOrderStatus {
  const kyc = (o.kyc?.status ?? "NOT_SUBMITTED") as KycStatus;
  const status = o.status as OrderStatus;
  const side = o.side as "BUY" | "SELL";
  const fulfilment = o.fulfilment as "COURIER" | "STORE_PICKUP";
  const paid = o.paymentStatus === "PAID";
  const money = paymentFacts(o);
  const canPay = canPayOnline({ side, paymentStatus: o.paymentStatus as "NOT_DUE" | "PENDING" | "PAID", status });
  const blocked = money.payerCheck === "MISMATCH" || money.balanceDueInr > 0 || money.excessPaidInr > 0;
  const steps: TimelineStep[] = [{ key: "placed", label: "Order placed", state: "done", at: o.createdAt.toISOString() }];

  if (kyc === "REJECTED")
    steps.push({ key: "kyc", label: "KYC rejected", state: "error", detail: o.kyc?.rejectionReason ?? null });
  else if (kyc === "APPROVED") steps.push({ key: "kyc", label: "KYC approved", state: "done", at: o.kycApprovedAt?.toISOString() });
  else if (kyc === "SUBMITTED") steps.push({ key: "kyc", label: "KYC submitted - under review", state: "current", at: o.kycSubmittedAt?.toISOString() });
  else steps.push({ key: "kyc", label: fulfilment === "STORE_PICKUP" ? "KYC at the store" : "KYC pending", state: "current" });

  if (side === "BUY")
    steps.push({
      key: "payment",
      label: paid ? "Payment received" : fulfilment === "STORE_PICKUP" && kyc !== "APPROVED" ? "Payment (online or at store)" : "Payment",
      state: paid ? "done" : canPay ? "current" : "pending",
      at: o.paidAt?.toISOString(),
    });

  if (fulfilment === "COURIER")
    steps.push({
      key: "dispatch",
      label: o.dispatchedAt ? "Courier dispatched" : "Courier dispatch",
      state: o.dispatchedAt ? "done" : status === "PAID" && !blocked ? "current" : "pending",
      at: o.dispatchedAt?.toISOString(),
      detail: o.dispatchedAt ? `${o.courierName ?? ""} · AWB ${o.courierAwb ?? ""}` : null,
    });

  steps.push({
    key: "handover",
    label: status === "HANDED_OVER" ? (side === "SELL" ? "Exchange completed" : "Handed over") : side === "SELL" ? "Exchange at store" : fulfilment === "COURIER" ? "Delivered to you" : "Pick up from store",
    state: status === "HANDED_OVER" ? "done" : "pending",
    at: o.handedOverAt?.toISOString(),
  });
  // a cancelled order keeps only what really happened
  if (status === "CANCELLED") steps.splice(0, steps.length, ...steps.filter((s) => s.state === "done" || s.state === "error"), { key: "cancelled", label: "Cancelled", state: "error", at: o.cancelledAt?.toISOString() });
  if (money.refundSentAt) steps.push({ key: "refund", label: "Refund sent", state: "done", at: money.refundSentAt });
  if (money.refundDue) steps.push({ key: "refund", label: "Refund being arranged", state: "current", at: o.refundDueAt?.toISOString() });

  const needsKyc = status === "KYC_REJECTED" || (status === "PLACED" && kyc === "NOT_SUBMITTED");
  const nextStep =
    status === "HANDED_OVER" ? "Completed. Thank you for exchanging with APB."
    : status === "CANCELLED" ? (money.refundSentAt ? "This order was cancelled and your refund has been sent." : money.refundDue ? "This order was cancelled. A refund of your payment is being arranged." : "This order was cancelled.")
    : status === "KYC_REJECTED" ? (paid ? "Please re-upload your KYC documents. Your order stays paid; your forex is released once your KYC is approved." : side === "BUY" ? "Please re-upload your KYC documents. You can pay online once they are re-submitted." : "Please re-upload your KYC documents.")
    : status === "PAYMENT_PENDING" && canPay ? "KYC approved - complete your payment."
    : status === "KYC_SUBMITTED" ? (paid ? "Payment received. We are reviewing your KYC; your forex is released once it is approved." : canPay ? "We are reviewing your KYC. You can pay online now; your forex is released only after KYC approval." : "We are reviewing your KYC.")
    : status === "PLACED" && fulfilment === "COURIER" ? (paid ? "Payment received. Now complete your KYC online: your forex is dispatched only after your KYC is approved." : "Complete your KYC online and pay, in either order. Your forex is dispatched only after KYC approval and payment.")
    : status === "PLACED" && side === "BUY" ? (paid ? "Payment received. KYC is still needed before your forex is released: complete it online, or bring your original passport, visa and ticket to the store." : "Pay online now or at the store. KYC is needed before your forex is released: complete it online, or bring your original passport, visa and ticket to the store.")
    : status === "PLACED" ? "Bring your original passport, visa and ticket to the store, or complete KYC online now."
    : status === "PAID" && blocked ? "Payment received and KYC approved. One more check is needed before your forex is released."
    : status === "PAID" && fulfilment === "COURIER" ? "Payment received - we are preparing your courier."
    : status === "PAID" ? "Payment received - your forex is ready for pickup."
    : status === "DISPATCHED" ? "On the way. Keep your original passport ready for verification."
    : side === "SELL" && kyc === "APPROVED" ? "Visit the store with your foreign currency and original ID."
    : "We will update you shortly.";

  // PAY-1 as checked at the last submit (checkout or late KYC); matters only while cash is an option
  const noCash =
    side === "BUY" && fulfilment === "STORE_PICKUP" && !paid && status !== "CANCELLED" &&
    (o.quoteSnapshot as { compliance?: { cashAtStoreAllowed?: boolean } } | null)?.compliance?.cashAtStoreAllowed === false;

  const notices = [
    ...(noCash ? [`Cash cannot be accepted for this order: the limit is ${formatInr(COMPLIANCE.pay.cashAcceptanceLimitInr, 0)} in total over ${COMPLIANCE.pay.aggregationWindowDays} days. Pay online, or by card, UPI or cheque/DD at the store.`] : []),
    ...(money.balanceDueInr ? [`Balance due: ${formatInr(money.balanceDueInr, 0)}. The details in your KYC changed the tax (TCS) on this order after you paid. Our team will contact you to collect it before your forex is released.`] : []),
    ...(money.excessPaidInr ? [`You paid ${formatInr(money.excessPaidInr, 0)} more than is due. The details in your KYC lowered the tax (TCS) on this order after you paid. Our team will contact you to return it.`] : []),
    ...(money.payerCheck === "MISMATCH" && status !== "CANCELLED" ? ["The name given at payment is different from the name on your KYC. Our team will check this with you before your forex is released."] : []),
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
    needsKyc,
    rejectionReason: kyc === "REJECTED" ? o.kyc?.rejectionReason ?? null : null,
    nextStep,
    paid,
    notices,
  };
}
