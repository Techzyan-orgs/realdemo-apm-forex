/**
 * What an order row says about money and the payer. Pure; the single place that derives
 * "paid before KYC", name mismatch, balance and refund, for the state machine guards, the DTOs
 * and the PDF. Everything is derived from the row, so it cannot go stale when KYC changes.
 */
import { isKycName } from "@/lib/payIdentity";

/** Prisma Decimal or number */
type Money = number | { toString(): string };

export type PaymentRow = {
  side: string;
  status: string;
  paymentStatus: string;
  paymentMode: string | null;
  payerName: string | null;
  payerMatchesApplicant: boolean;
  totalInr: Money;
  /** null on orders paid before this column existed: they were paid in full */
  amountPaidInr: Money | null;
  refundDueAt: Date | null;
  refundSentAt?: Date | null;
  refundSentInr?: Money | null;
  refundReference?: string | null;
  refundSentBy?: string | null;
  kyc?: { status: string; fullName: string | null } | null;
};

/**
 * PAY-2: payer name against KYC name for an online payment.
 * NOT_COMPARED: no KYC name yet (or no payer name). MISMATCH blocks dispatch and hand-over until
 * staff confirm the payer (payerMatchesApplicant = true), which gives MISMATCH_CONFIRMED.
 */
export type PayerCheck = "NOT_COMPARED" | "MATCH" | "MISMATCH" | "MISMATCH_CONFIRMED";

export type PaymentFacts = {
  /** null unless paid online */
  payerCheck: PayerCheck | null;
  payerName: string | null;
  /** BUY order paid, KYC not approved yet: must not be handed over (LiveOrderDTO.documentsAtDoor: may be dispatched) */
  paidKycPending: boolean;
  amountPaidInr: number | null;
  /** customer still owes this (KYC raised the total after payment); 0 if none */
  balanceDueInr: number;
  /** customer paid this much too much (KYC lowered the total after payment); 0 if none */
  excessPaidInr: number;
  /** cancelled after payment and not returned yet; the refund itself is made outside this system */
  refundDue: boolean;
  /** what the customer actually paid, including a balance settled later; 0 once sent */
  refundDueInr: number;
  /** ISO time staff recorded the refund as sent, or null; the other three are set with it */
  refundSentAt: string | null;
  refundSentInr: number;
  /** bank UTR or similar: staff, and the customer's token-protected order page only */
  refundReference: string | null;
  refundSentBy: string | null;
};

const round2 = (n: number) => Math.round(n * 100) / 100;

export function paymentFacts(o: PaymentRow): PaymentFacts {
  const total = Number(o.totalInr);
  const paid = o.side === "BUY" && o.paymentStatus === "PAID";
  const amountPaid = paid ? (o.amountPaidInr === null ? total : Number(o.amountPaidInr)) : null;
  const balance = amountPaid === null || o.status === "CANCELLED" ? 0 : round2(total - amountPaid);
  const kycName = o.kyc && o.kyc.status !== "NOT_SUBMITTED" ? o.kyc.fullName : null;

  let payerCheck: PayerCheck | null = null;
  if (paid && o.paymentMode === "ONLINE") {
    if (!o.payerName || !kycName) payerCheck = "NOT_COMPARED";
    else if (isKycName(o.payerName, kycName)) payerCheck = "MATCH";
    else payerCheck = o.payerMatchesApplicant ? "MISMATCH_CONFIRMED" : "MISMATCH";
  }

  const refundSent = paid && o.refundSentAt ? o.refundSentAt : null;
  const refundDue = paid && !!o.refundDueAt && !refundSent;

  return {
    payerCheck,
    payerName: paid ? o.payerName : null,
    paidKycPending: paid && o.kyc?.status !== "APPROVED" && o.status !== "CANCELLED",
    amountPaidInr: amountPaid,
    balanceDueInr: Math.max(0, balance),
    excessPaidInr: Math.max(0, -balance),
    refundDue,
    refundDueInr: refundDue ? amountPaid! : 0,
    refundSentAt: refundSent?.toISOString() ?? null,
    refundSentInr: refundSent ? Number(o.refundSentInr ?? 0) : 0,
    refundReference: refundSent ? (o.refundReference ?? null) : null,
    refundSentBy: refundSent ? (o.refundSentBy ?? null) : null,
  };
}
