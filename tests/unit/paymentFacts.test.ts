import { describe, expect, it } from "vitest";
import { IntakeError } from "@/lib/kycIntake";
import { checkPanChange } from "@/lib/kycSubmit";
import { validateKyc } from "@/lib/kycValidation";
import { toPublicStatus, type OrderWithLive } from "@/lib/orderDto";
import { toMachineOrder } from "@/lib/orderMachine";
import { paymentFacts, type PaymentRow } from "@/lib/paymentFacts";

const row = (o: Partial<PaymentRow> = {}): PaymentRow => ({
  side: "BUY", status: "PAID", paymentStatus: "PAID", paymentMode: "ONLINE", payerName: "Asha Verma", payerMatchesApplicant: false,
  totalInr: 50000, amountPaidInr: 50000, refundDueAt: null, kyc: { status: "APPROVED", fullName: "Asha Verma" }, ...o,
});
const kyc = (fullName: string | null, status = "SUBMITTED") => ({ status, fullName });

describe("payer name check", () => {
  it("tells 'not compared yet' from 'mismatch'", () => {
    expect(paymentFacts(row({ kyc: kyc(null, "NOT_SUBMITTED") })).payerCheck).toBe("NOT_COMPARED");
    expect(paymentFacts(row({ kyc: kyc("Asha  VERMA") })).payerCheck).toBe("MATCH");
    expect(paymentFacts(row({ kyc: kyc("Ravi Kumar") })).payerCheck).toBe("MISMATCH");
    expect(paymentFacts(row({ kyc: kyc("Ravi Kumar"), payerMatchesApplicant: true })).payerCheck).toBe("MISMATCH_CONFIRMED");
  });
  it("does not apply to unpaid orders, even with a payer name from an abandoned payment, or to store payments", () => {
    const other = kyc("Ravi Kumar", "APPROVED");
    expect(paymentFacts(row({ paymentStatus: "PENDING", paymentMode: null, kyc: other })).payerCheck).toBeNull();
    expect(paymentFacts(row({ paymentMode: "CARD_OR_UPI_AT_STORE", kyc: other })).payerCheck).toBeNull();
  });
  it("only an unconfirmed mismatch blocks release", () => {
    const m = (o: Partial<PaymentRow>) => toMachineOrder({ ...row(o), fulfilment: "COURIER", dispatchedAt: null, kyc: { ...kyc("Ravi Kumar", "APPROVED"), originalsSighted: false } }).payerMismatch;
    expect(m({})).toBe(true);
    expect(m({ payerMatchesApplicant: true })).toBe(false);
  });
});

describe("balance, KYC pending and refund", () => {
  it("the amount paid never moves: a changed total becomes a balance or an excess", () => {
    expect(paymentFacts(row({ totalInr: 52500.5 }))).toMatchObject({ amountPaidInr: 50000, balanceDueInr: 2500.5, excessPaidInr: 0 });
    expect(paymentFacts(row({ totalInr: 48000 }))).toMatchObject({ amountPaidInr: 50000, balanceDueInr: 0, excessPaidInr: 2000 });
    expect(paymentFacts(row({ paymentStatus: "PENDING", amountPaidInr: null, totalInr: 1 }))).toMatchObject({ amountPaidInr: null, balanceDueInr: 0 });
  });
  it("orders paid before the column existed count as paid in full", () => {
    expect(paymentFacts(row({ amountPaidInr: null, payerMatchesApplicant: true }))).toMatchObject({ amountPaidInr: 50000, balanceDueInr: 0, payerCheck: "MATCH", paidKycPending: false });
  });
  it("paidKycPending until approval", () => {
    for (const s of ["NOT_SUBMITTED", "SUBMITTED", "REJECTED"]) expect(paymentFacts(row({ status: "PLACED", kyc: kyc(null, s) })).paidKycPending).toBe(true);
    expect(paymentFacts(row()).paidKycPending).toBe(false);
    expect(paymentFacts(row({ paymentStatus: "NOT_DUE", kyc: kyc(null, "NOT_SUBMITTED") })).paidKycPending).toBe(false);
  });
  it("a refund is for what was paid, and a cancelled order has no balance", () => {
    expect(paymentFacts(row({ status: "CANCELLED", totalInr: 52500, refundDueAt: new Date(), kyc: kyc("Asha Verma", "REJECTED") }))).toMatchObject({
      refundDue: true, refundDueInr: 50000, balanceDueInr: 0, paidKycPending: false,
    });
  });
});

describe("refund sent", () => {
  const cancelled = { status: "CANCELLED", refundDueAt: new Date(), totalInr: 52500, amountPaidInr: 52500 }; // 2,500 balance settled after paying 50,000
  const sent = { ...cancelled, refundSentAt: new Date("2026-12-30T06:00:00Z"), refundSentInr: 52500, refundReference: "UTR123456", refundSentBy: "Owner" };
  it("the amount due includes a balance settled after payment, and orders without the new columns still work", () => {
    expect(paymentFacts(row(cancelled))).toMatchObject({ refundDue: true, refundDueInr: 52500, refundSentAt: null, refundSentInr: 0, refundReference: null });
  });
  it("is no longer due once sent, and keeps date, amount, reference and who", () => {
    expect(paymentFacts(row(sent))).toMatchObject({ refundDue: false, refundDueInr: 0, refundSentAt: "2026-12-30T06:00:00.000Z", refundSentInr: 52500, refundReference: "UTR123456", refundSentBy: "Owner" });
    expect(toMachineOrder({ ...row(sent), fulfilment: "COURIER", dispatchedAt: null, kyc: null })).toMatchObject({ refundDueInr: 0, refundSent: true });
  });
});

describe("PAN given at payment, then typed again in the KYC", () => {
  const first = { staff: false, firstKyc: true };
  it("is kept, and a different one is refused, not swapped in", () => {
    expect(checkPanChange("ABCDE1234F", undefined, first)).toBeNull();
    expect(checkPanChange("ABCDE1234F", "abcde1234f", first)).toBeNull();
    expect(checkPanChange(null, "ABCDE1234F", first)).toBeNull();
    expect(() => checkPanChange("ABCDE1234F", "PQRST5678K", first)).toThrow(IntakeError);
  });
  it("can be corrected by staff or after a rejection, with a masked note for the history", () => {
    for (const who of [{ staff: true, firstKyc: true }, { staff: false, firstKyc: false }])
      expect(checkPanChange("ABCDE1234F", "PQRST5678K", who)).toBe("PAN changed from ABXXXXXX4F to PQXXXXXX8K");
  });
  it("the form does not ask for it again", () => {
    const ctx = { side: "BUY", fulfilment: "COURIER", purpose: "LEISURE", grossInr: 1, usdEquivalent: 1 } as const;
    expect(validateKyc({}, ctx, new Set()).fields.pan).toBeTruthy();
    expect(validateKyc({}, ctx, new Set(), { onFile: ["pan"] }).fields.pan).toBeUndefined();
  });
});

describe("what the customer sees", () => {
  const at = new Date("2026-12-30T06:00:00Z");
  const order = (o: Partial<PaymentRow> & Record<string, unknown>) =>
    toPublicStatus({
      ref: "APB-261230-0001", fulfilment: "COURIER", createdAt: at, paidAt: at, kycSubmittedAt: at, kycApprovedAt: at, dispatchedAt: null, handedOverAt: null, cancelledAt: null,
      lines: [], courierName: null, courierAwb: null, ...row(o), kyc: { rejectionReason: null, originalsSighted: false, addressLine1: "12 Road", addressLine2: null, city: "Kolkata", state: "WB", pincode: "700028", ...(o.kyc ?? row().kyc) },
    } as unknown as OrderWithLive);
  const step = (s: ReturnType<typeof order>, key: string) => s.timeline.find((t) => t.key === key)?.state;

  it("new order: can pay and can do KYC", () => {
    for (const fulfilment of ["COURIER", "STORE_PICKUP"]) {
      const s = order({ fulfilment, status: "PLACED", paymentStatus: "NOT_DUE", paymentMode: null, payerName: null, kyc: kyc(null, "NOT_SUBMITTED") });
      expect([s.canPay, s.needsKyc, s.paid]).toEqual([true, true, false]);
      expect(s.nextStep).toMatch(/Upload your documents for online KYC, or/);
      expect(s.nextStep).toMatch(fulfilment === "COURIER" ? /checks them at your door, collects the photocopies/ : /bring the originals and photocopies to the store/);
    }
  });
  it("paid before KYC: courier orders wait for dispatch, documents online or at the door", () => {
    const s = order({ status: "PLACED", kyc: kyc(null, "NOT_SUBMITTED") });
    expect([s.canPay, s.needsKyc, step(s, "payment"), step(s, "dispatch")]).toEqual([false, true, "done", "current"]);
    expect(s.nextStep).toMatch(/^Payment received\. Upload your documents/);
    expect(s.timeline.map((t) => t.key)).toEqual(["placed", "payment", "dispatch", "kyc", "handover"]);
  });
  it("dispatched before KYC: documents can still be uploaded, until they are approved", () => {
    const sent = (status: string) => order({ status: "DISPATCHED", dispatchedAt: at, kyc: kyc(status === "NOT_SUBMITTED" ? null : "Asha Verma", status) });
    const seen = ["NOT_SUBMITTED", "SUBMITTED", "REJECTED", "APPROVED"].map(sent);
    expect(seen.map((s) => [s.needsKyc, s.kycRejected, s.documentsOpen, step(s, "dispatch")])).toEqual([[true, false, true, "done"], [false, false, false, "done"], [true, true, false, "done"], [false, false, false, "done"]]);
    for (const s of seen) expect(s.nextStep).toMatch(/^On the way/);
    expect(step(seen[0], "kyc")).toBe("current");
    expect(seen[0].nextStep).toContain("at your door");
  });
  it("never tells the customer that KYC holds back the forex", () => {
    for (const fulfilment of ["COURIER", "STORE_PICKUP"])
      for (const status of ["PLACED", "KYC_SUBMITTED", "KYC_REJECTED", "PAID", "DISPATCHED"])
        for (const k of ["NOT_SUBMITTED", "SUBMITTED", "REJECTED", "APPROVED"])
          for (const paymentStatus of ["NOT_DUE", "PAID"]) {
            const s = order({ fulfilment, status, paymentStatus, totalInr: 52500, kyc: kyc("Ravi Kumar", k) });
            expect([s.nextStep, ...s.notices].join(" ")).not.toMatch(/released|only after|KYC is needed/);
          }
  });
  it("rejected: must re-submit before paying; stays paid if paid", () => {
    const unpaid = order({ status: "KYC_REJECTED", paymentStatus: "NOT_DUE", paymentMode: null, kyc: kyc("Asha Verma", "REJECTED") });
    expect([unpaid.canPay, unpaid.needsKyc]).toEqual([false, true]);
    expect(order({ status: "KYC_REJECTED", kyc: kyc("Asha Verma", "REJECTED") }).nextStep).toContain("stays paid");
  });
  it("shows a balance, a name check and a refund, without any KYC name", () => {
    const s = order({ totalInr: 52500, kyc: kyc("Ravi Kumar", "APPROVED") });
    expect(s.notices.join(" ")).toMatch(/Balance due: ₹2,500.*different from the name/);
    expect(step(s, "dispatch")).toBe("pending");
    expect(JSON.stringify(s)).not.toMatch(/Ravi|Asha/);
    const c = order({ status: "CANCELLED", refundDueAt: at, cancelledAt: at });
    expect(c.nextStep).toContain("refund");
    expect(step(c, "refund")).toBe("current");
    expect(c.timeline.map((t) => t.key)).toEqual(["placed", "kyc", "payment", "cancelled", "refund"]);
    expect(order({}).notices).toEqual([]);
  });
  it("refund sent: date and amount, but never the reference or who sent it", () => {
    const s = order({ status: "CANCELLED", refundDueAt: at, cancelledAt: at, refundSentAt: at, refundSentInr: 50000, refundReference: "UTR123456", refundSentBy: "Owner" });
    expect(s.notices).toEqual(["Refund sent: ₹50,000 on 30 Dec 2026."]);
    expect(s.nextStep).toContain("your refund has been sent");
    expect(s.timeline.at(-1)).toMatchObject({ key: "refund", label: "Refund sent", state: "done" });
    expect(JSON.stringify(s)).not.toMatch(/UTR123456|Owner|being arranged|Refund due/);
  });
});
