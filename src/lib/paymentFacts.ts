/**
 * What an order row says about money and the payer. Pure; the single place that derives
 * "paid before KYC", name mismatch, balance and refund, for the state machine guards, the DTOs
 * and the PDF. Everything is derived from the row, so it cannot go stale when KYC changes.
 */
import type { Prisma } from "@prisma/client";
import { isLive } from "@/lib/liveServer";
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
  paymentReportName?: string | null;
  paymentReportedAt?: Date | null;
  paymentReportedInr?: Money | null;
  paymentReportRef?: string | null;
  paymentNotFoundAt?: Date | null;
  paymentNotFoundReason?: string | null;
  /** see prisma/schema.prisma: a report about another payment, on an order that was already paid */
  paymentLateReport?: string | null;
  paymentReference: string | null;
  /** has to be loaded with the order: include `extraPayments: true` */
  extraPayments: ExtraPaymentRow[];
  kyc?: { status: string; fullName: string | null } | null;
};

type ExtraPaymentRow = {
  id: string;
  amountInr: Money;
  reference: string;
  payerName: string | null;
  receivedAt: Date;
  receivedBy: string;
  returnedAt: Date | null;
  returnReference: string | null;
  returnedBy: string | null;
};

/** MockProvider (lib/payments.ts) writes these references; a real one never looks like this. */
export const SIMULATED_REFERENCE = "mock_";
export const isSimulatedPayment = (o: { paymentStatus: string; paymentReference?: string | null }) =>
  o.paymentStatus === "PAID" && !!o.paymentReference?.startsWith(SIMULATED_REFERENCE);

/**
 * PAY-2: payer name against KYC name for an online payment.
 * NOT_COMPARED: no KYC name yet (or no payer name). MISMATCH blocks dispatch and hand-over until
 * staff confirm the payer (payerMatchesApplicant = true), which gives MISMATCH_CONFIRMED.
 */
export type PayerCheck = "NOT_COMPARED" | "MATCH" | "MISMATCH" | "MISMATCH_CONFIRMED";

/** The customer pressed "Done" after paying by UPI. Their word only: the order is not paid. */
export type PaymentReport = {
  /** the order's payment is already recorded, so this is about ANOTHER one (EXTRA_PAYMENT_RECEIVED). Not on an order with a simulated payment */
  extra: boolean;
  /** CHECKING: staff must look in the UPI app. NOT_FOUND: staff looked and it was not there; the customer can report again. */
  state: "CHECKING" | "NOT_FOUND";
  /** ISO time of the last "Done" */
  reportedAt: string;
  /**
   * null: not stated ("Done" does not ask), so never show an amount as paid. A number on another payment of a paid
   * order, and on a report from before this change: what the page asked them to pay.
   */
  amountInr: number | null;
  /** amountInr minus the order total now: not 0 if the page showed an older amount, or the total changed since. 0 if not stated, and for an extra payment. */
  differenceInr: number;
  /** the name given on the payment page */
  payerName: string | null;
  /** 12-digit UPI reference, if the customer gave one */
  reference: string | null;
  notFoundAt: string | null;
  /** written by staff for staff: never shown to the customer */
  notFoundReason: string | null;
  /** send back with PAYMENT_NOT_RECEIVED, so that it cannot close a newer report or a corrected reference */
  version: string;
};

/** Money received for an order that was already paid. It changes neither the order's status nor its own payment. */
export type ExtraPayment = {
  id: string;
  amountInr: number;
  reference: string;
  /** the sender in the UPI app: who gets it back */
  payerName: string | null;
  receivedAt: string;
  receivedBy: string;
  /** all three null until staff record it as returned */
  returnedAt: string | null;
  returnReference: string | null;
  returnedBy: string | null;
};

export type PaymentFacts = {
  /** null: nothing reported, or answered. On a paid order only a report about another payment (`extra`) */
  paymentReport: PaymentReport | null;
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
  /** oldest first */
  extraPayments: ExtraPayment[];
  /** the part of them that is not recorded as returned; apart from refundDueInr, and possible in every status */
  extraToReturnInr: number;
  /**
   * Live server only: marked paid by the simulated provider, so no money is known to have come in. Nothing is
   * released until staff record a real payment, and nothing is shown as paid, too little, too much or to be refunded.
   * Local work is not live: there a simulated payment counts as money.
   */
  unverifiedPayment: boolean;
};

/** Prisma filter for the same thing as `paymentReport.state === "CHECKING"`, closed orders included. */
export const PAYMENT_TO_CHECK = {
  side: "BUY",
  paymentReportedAt: { not: null },
  OR: [{ paymentStatus: { not: "PAID" }, paymentNotFoundAt: null }, { paymentStatus: "PAID", paymentLateReport: "CHECKING" }],
} satisfies Prisma.OrderWhereInput;
/** ... `extraToReturnInr > 0` */
export const EXTRA_TO_RETURN = { extraPayments: { some: { returnedAt: null } } } satisfies Prisma.OrderWhereInput;
/** ... `refundDue` */
export const refundDueWhere = (): Prisma.OrderWhereInput => ({
  refundDueAt: { not: null },
  refundSentAt: null,
  ...(isLive(process.env) ? { OR: [{ paymentReference: null }, { paymentReference: { not: { startsWith: SIMULATED_REFERENCE } } }] } : {}),
});

function paymentReport(o: PaymentRow, unverified: boolean): PaymentReport | null {
  const late = o.paymentStatus === "PAID";
  const extra = late && !unverified;
  if (o.side !== "BUY" || !o.paymentReportedAt || (late && !o.paymentLateReport)) return null;
  const amountInr = o.paymentReportedInr == null ? null : Number(o.paymentReportedInr);
  return {
    extra,
    state: (late ? o.paymentLateReport === "NOT_FOUND" : o.paymentNotFoundAt) ? "NOT_FOUND" : "CHECKING",
    reportedAt: o.paymentReportedAt.toISOString(),
    amountInr,
    differenceInr: extra || amountInr === null ? 0 : round2(amountInr - Number(o.totalInr)),
    payerName: o.paymentReportName ?? null,
    reference: o.paymentReportRef ?? null,
    notFoundAt: o.paymentNotFoundAt?.toISOString() ?? null,
    notFoundReason: o.paymentNotFoundAt ? (o.paymentNotFoundReason ?? null) : null,
    version: `${o.paymentReportedAt.getTime()}.${o.paymentReportRef ?? ""}`,
  };
}

/** Has the order total changed since the customer reported their payment? `reportTotalInr`: what it was then, if they did not say how much they paid. */
export const reportTotalChanged = (r: Pick<PaymentReport, "amountInr" | "differenceInr"> | null, totalInr: number, reportTotalInr: number | null) =>
  !!r && (r.amountInr === null ? reportTotalInr !== null && reportTotalInr !== totalInr : r.differenceInr !== 0);

const round2 = (n: number) => Math.round(n * 100) / 100;

export function paymentFacts(o: PaymentRow): PaymentFacts {
  const total = Number(o.totalInr);
  const marked = o.side === "BUY" && o.paymentStatus === "PAID";
  const unverified = marked && isSimulatedPayment(o) && isLive(process.env);
  const paid = marked && !unverified;
  const amountPaid = paid ? (o.amountPaidInr === null ? total : Number(o.amountPaidInr)) : null;
  const balance = amountPaid === null || o.status === "CANCELLED" ? 0 : round2(total - amountPaid);
  const kycName = o.kyc && o.kyc.status !== "NOT_SUBMITTED" ? o.kyc.fullName : null;

  let payerCheck: PayerCheck | null = null;
  if (paid && o.paymentMode === "ONLINE") {
    if (!o.payerName || !kycName) payerCheck = "NOT_COMPARED";
    else if (isKycName(o.payerName, kycName)) payerCheck = "MATCH";
    else payerCheck = o.payerMatchesApplicant ? "MISMATCH_CONFIRMED" : "MISMATCH";
  }

  const refundSent = marked && o.refundSentAt ? o.refundSentAt : null;
  const refundDue = paid && !!o.refundDueAt && !refundSent;

  const extraPayments = (o.extraPayments ?? [])
    .map(({ id, reference, payerName, receivedBy, returnReference, returnedBy, ...e }) => ({
      id, amountInr: Number(e.amountInr), reference, payerName, receivedAt: e.receivedAt.toISOString(), receivedBy,
      returnedAt: e.returnedAt?.toISOString() ?? null, returnReference, returnedBy,
    }))
    .sort((a, b) => a.receivedAt.localeCompare(b.receivedAt));

  return {
    paymentReport: paymentReport(o, unverified),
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
    extraPayments,
    extraToReturnInr: round2(extraPayments.reduce((n, e) => n + (e.returnedAt ? 0 : e.amountInr), 0)),
    unverifiedPayment: unverified,
  };
}
