import { beforeEach, describe, expect, it, vi } from "vitest";
import { orderActions } from "@/lib/adminOrderActions";
import { toPublicStatus, toTrackStatus } from "@/lib/orderDto";
import { toMachineOrder, transition, type Action } from "@/lib/orderMachine";
import { paymentFacts } from "@/lib/paymentFacts";
import { payReportSchema } from "@/lib/schemas";
import { upiLink, upiOrderReference } from "@/lib/upi";
import { parseAmounts, withAmount } from "@/components/checkout/upiAmounts";

type Row = Record<string, unknown>;
const UTR = "412345678901";
const T = new Date("2027-01-02T06:00:00Z");
const extra = (o: Row = {}) => ({ id: "x1", amountInr: 47000, reference: "512345678901", payerName: "Asha Verma", receivedAt: T, receivedBy: "Owner", returnedAt: null, returnReference: null, returnedBy: null, ...o });
const order = (o: Row = {}) =>
  ({
    id: "o1", ref: "APB-270102-0001", side: "BUY", status: "PAID", fulfilment: "STORE_PICKUP", purpose: "HOLIDAY", destinationCountry: "TH", mobile: "9800000001",
    paymentStatus: "PAID", paymentMode: "ONLINE", paymentReference: UTR, payerName: "Asha Verma", payerMatchesApplicant: true, totalInr: 47000, amountPaidInr: 47000, paidAt: T,
    refundDueAt: null, paymentReportName: "Asha Verma", paymentAttempt: 2, paymentLateReport: null, travelDate: new Date("2027-02-01"), dispatchedAt: null, createdAt: T, updatedAt: T,
    grossInr: 46900, usdEquivalent: 500, serviceChargeInr: 0, gstInr: 0, tcsInr: 0, gstTaxableValueInr: 0, quoteSnapshot: {}, settingsSnapshot: {}, flags: [], isHighValue: false, lines: [], store: null, extraPayments: [],
    kyc: { status: "APPROVED", fullName: "Asha Verma", originalsSighted: false, rejectionReason: null, addressLine1: null, addressLine2: null, city: null, state: null, pincode: null }, ...o,
  }) as never;
const SIMULATED = { paymentReference: "mock_APB_1", payerAccount: "MOCK-ACCOUNT", paymentReportName: null, paymentAttempt: 1 };
const LATE = { paymentLateReport: "CHECKING", paymentReportedAt: T, paymentReportedInr: 47000, paymentReportRef: null };
const run = (o: Row, a: Action) => transition(toMachineOrder(order(o)), a);
const code = (o: Row, a: Action) => ((r) => (r.ok ? "OK" : r.code))(run(o, a));
const report = (reference: string | null = null, attempt?: number): Action => ({ type: "REPORT_PAYMENT", amountInr: 47000, reference, attempt });
const gotExtra = (o: Partial<Extract<Action, { type: "EXTRA_PAYMENT_RECEIVED" }>> = {}): Action => ({ type: "EXTRA_PAYMENT_RECEIVED", amountInr: 47000, reference: "512345678901", payerName: null, report: null, ...o });
const received: Action = { type: "PAYMENT_RECEIVED", amountInr: 47000, reference: UTR };
const handOver = (o: Row = {}): Action => ({ type: "HAND_OVER", originalsSighted: true, inPerson: true, cashAtStoreAllowed: true, ...o });
const texts = (o: Row) => ((s) => [s.nextStep, ...s.notices, ...s.timeline.map((t) => t.label)].join("\n"))(toPublicStatus(order(o)));

beforeEach(() => vi.unstubAllEnvs());

describe("another payment on a paid order", () => {
  it("a late report is kept without touching the order, in every status", () => {
    for (const status of ["PLACED", "KYC_SUBMITTED", "KYC_REJECTED", "PAID", "DISPATCHED", "HANDED_OVER", "CANCELLED"])
      for (const a of [report("512345678901", 1), report(null, 2), gotExtra()]) expect(run({ status }, a)).toMatchObject({ ok: true, status, paymentStatus: "PAID" });
  });
  it("no alert for a payment that is recorded already, or for Done pressed again", () => {
    for (const [o, a] of [
      [{}, report(UTR, 2)],
      [{}, report(null, 1)],
      [{}, report(null)], // a page from before this release
      [{ extraPayments: [extra()] }, report("512345678901", 2)],
      [{ paymentReference: "ab 4123-456789" }, report("AB4123456789", 2)],
    ] as [Row, Action][])
      expect(code(o, a)).toBe("ALREADY_PAID");
    expect(code(LATE, report(null, 2))).toBe("ALREADY_REPORTED");
    expect(run(LATE, report(UTR, 2))).toMatchObject({ ok: true, reportSettled: true });
  });
  it("an old answered report does not come back when an order is paid", () => {
    expect(paymentFacts(order({ paymentReportedAt: T, paymentNotFoundAt: T })).paymentReport).toBeNull();
    expect(paymentFacts(order({ paymentReportedAt: T })).paymentReport).toBeNull();
  });
  it("staff record it with a reference that is new, and answer the report they saw", () => {
    const version = paymentFacts(order(LATE)).paymentReport!.version;
    expect(code(LATE, gotExtra({ report: version }))).toBe("OK");
    expect(code(LATE, gotExtra())).toBe("REPORT_CHANGED");
    expect(code({}, gotExtra({ report: version }))).toBe("NO_PAYMENT_REPORT");
    expect(code({}, gotExtra({ reference: UTR }))).toBe("REFERENCE_USED");
    expect(code({ extraPayments: [extra()] }, gotExtra())).toBe("REFERENCE_USED");
    expect(code({}, gotExtra({ amountInr: 0 }))).toBe("AMOUNT_REQUIRED");
    for (const reference of ["", "12", "mock_1"]) expect(code({}, gotExtra({ reference }))).toBe("REFERENCE_REQUIRED");
    expect(code({ paymentStatus: "PENDING", paymentReference: null }, gotExtra())).toBe("NOT_PAID");
    expect(code({ side: "SELL" }, gotExtra())).toBe("ILLEGAL_TRANSITION");
    expect(code(LATE, { type: "PAYMENT_NOT_RECEIVED", report: version })).toBe("OK");
    expect(code({}, { type: "PAYMENT_NOT_RECEIVED", report: version })).toBe("ALREADY_PAID");
  });
  it("is an amount to return until staff record that they returned it, apart from a refund of the order", () => {
    const back = (id: string, reference = "RET12345"): Action => ({ type: "EXTRA_PAYMENT_RETURNED", id, reference });
    const o = { extraPayments: [extra(), extra({ id: "x2", amountInr: 100.5, returnedAt: T, returnReference: "R1", returnedBy: "Owner" })] };
    expect(paymentFacts(order(o))).toMatchObject({ extraToReturnInr: 47000, amountPaidInr: 47000, excessPaidInr: 0, refundDue: false });
    expect(paymentFacts(order({ ...o, status: "CANCELLED", refundDueAt: T }))).toMatchObject({ extraToReturnInr: 47000, refundDueInr: 47000 });
    expect([code(o, back("x1")), code(o, back("x2")), code(o, back("nope")), code(o, back("x1", "1"))]).toEqual(["OK", "EXTRA_ALREADY_RETURNED", "NO_EXTRA_PAYMENT", "REFERENCE_REQUIRED"]);
    expect(orderActions(order(o)).extraPaymentsToReturn.map((e) => e.id)).toEqual(["x1"]);
  });
  it("does not stop the release of a paid order, and is offered to staff in every status", () => {
    expect(code({ ...LATE, extraPayments: [extra()] }, handOver())).toBe("OK");
    for (const status of ["PAID", "HANDED_OVER", "CANCELLED"]) expect(orderActions(order({ status, ...LATE }))).toMatchObject({ extraPaymentReceived: { report: { extra: true }, reportVersion: expect.any(String) }, paymentNotReceived: { report: { extra: true } }, paymentReceived: null });
    expect(orderActions(order()).extraPaymentReceived).toMatchObject({ report: null, reportVersion: null });
  });
  it("the customer reads: already paid, we check, do not pay again; no reason, name or promise", () => {
    const checking = texts(LATE);
    expect(checking).toMatch(/already paid[\s\S]*checking it[\s\S]*Please do not pay again/);
    expect(checking).toContain("Payment received");
    expect(texts({ ...LATE, paymentLateReport: "NOT_FOUND", paymentNotFoundAt: T, paymentNotFoundReason: "Odd customer" })).toMatch(/could not find another UPI payment[\s\S]*do not pay again/);
    const got = texts({ extraPayments: [extra({ payerName: "Ravi Kumar" })] });
    expect(got).toMatch(/We received another ₹\s?47,000[\s\S]*contact you about this money\. Please do not pay again/);
    for (const t of [checking, got]) expect(t).not.toMatch(/Odd|Ravi|Owner|refund|days|hours/i);
    expect(JSON.stringify(toTrackStatus(order({ ...LATE, extraPayments: [extra()] })))).not.toMatch(/47,?000|5123|Asha/);
  });
});

describe("settling a balance", () => {
  const settle = (report?: string | null, reference = "UPI 4411"): Action => ({ type: "SETTLE_BALANCE", reference, report });
  const due = { totalInr: 50000 };
  const over = { totalInr: 45000 };
  it("is possible after dispatch and hand-over, and never changes the status", () => {
    for (const o of [due, over])
      for (const [status, fulfilment] of [["PAID", "STORE_PICKUP"], ["DISPATCHED", "COURIER"], ["HANDED_OVER", "COURIER"], ["HANDED_OVER", "STORE_PICKUP"]]) {
        expect(run({ ...o, status, fulfilment }, settle())).toMatchObject({ ok: true, status, kycStatus: "APPROVED", paymentStatus: "PAID", eventType: "payment.balance_settled" });
        expect(orderActions(order({ ...o, status, fulfilment })).settle).toMatchObject({ amountInr: o === due ? 3000 : 2000 });
      }
    expect(code({ status: "HANDED_OVER" }, settle())).toBe("NO_BALANCE");
    expect(code({ ...due, status: "HANDED_OVER", side: "SELL" }, settle())).toBe("NO_BALANCE");
  });
  it("a cancelled order only takes the refund, and a handed-over one takes nothing else", () => {
    for (const o of [due, over]) {
      expect(code({ ...o, status: "CANCELLED", refundDueAt: T }, settle())).toBe("TERMINAL");
      expect(orderActions(order({ ...o, status: "CANCELLED", refundDueAt: T }))).toMatchObject({ settle: null, refund: { amountInr: 47000 } });
      for (const a of [handOver(), { type: "DISPATCH", courierName: "Blue", awb: "1" }, { type: "CANCEL" }, { type: "APPROVE_KYC" }] as Action[]) expect(code({ ...o, status: "HANDED_OVER" }, a)).toBe("TERMINAL");
    }
  });
  it("closes the customer's report only when staff name the version they checked, or the reference is the same", () => {
    const o = { ...due, ...LATE };
    const version = paymentFacts(order(o)).paymentReport!.version;
    const closes = (x: Row, a: Action) => ((r) => r.ok && r.message.includes("the customer reported"))(run(x, a));
    expect([closes(o, settle(version)), closes(o, settle()), closes(o, settle(null))]).toEqual([true, false, false]);
    expect(closes({ ...o, paymentReportRef: "512345678901" }, settle(null, "5123 4567 8901"))).toBe(true);
    expect(code({ ...o, paymentReportRef: "512345678901" }, settle(version))).toBe("REPORT_CHANGED");
    expect(code(due, settle(version))).toBe("NO_PAYMENT_REPORT");
    expect(code({ ...o, paymentLateReport: "NOT_FOUND" }, settle(version))).toBe("NO_PAYMENT_REPORT");
    expect(code({ ...over, ...LATE }, settle(version))).toBe("ILLEGAL_TRANSITION");
    expect(orderActions(order(o)).settle).toMatchObject({ kind: "COLLECT", report: { version } });
    expect(orderActions(order({ ...over, ...LATE })).settle).toMatchObject({ kind: "RETURN", report: null });
  });
  it("does not tell a customer who has the forex that it is still held back", () => {
    expect(texts({ ...due, status: "HANDED_OVER" })).toMatch(/Balance due.*to collect it\./);
    expect(texts(due)).toMatch(/before we hand over/);
  });
});

describe("simulated payments", () => {
  const live = () => vi.stubEnv("VERCEL_ENV", "production");
  const courier = { ...SIMULATED, fulfilment: "COURIER", kyc: { status: "APPROVED", fullName: "Asha Verma", originalsSighted: false, addressLine1: "1 Test Road", city: "Kolkata", state: "WB", pincode: "700001" } };
  const dispatch: Action = { type: "DISPATCH", courierName: "Blue", awb: "123" };
  it("count as money in local work and tests", () => {
    vi.stubEnv("VERCEL_ENV", "");
    expect([code(SIMULATED, handOver()), code(courier, dispatch), code(SIMULATED, received)]).toEqual(["OK", "OK", "ALREADY_PAID"]);
    expect(paymentFacts(order(SIMULATED))).toMatchObject({ unverifiedPayment: false, amountPaidInr: 47000 });
  });
  it("live: nothing is released until staff record the real payment", () => {
    live();
    expect([code(SIMULATED, handOver()), code(courier, dispatch), code({ ...courier, status: "DISPATCHED", dispatchedAt: T }, handOver())]).toEqual(Array(3).fill("SIMULATED_PAYMENT"));
    expect([code({}, handOver()), code({ ...courier, paymentReference: UTR }, dispatch)]).toEqual(["OK", "OK"]);
    expect(orderActions(order(SIMULATED))).toMatchObject({ simulatedPayment: true, release: { ready: false, note: "Hand over after a real payment is recorded" }, paymentReceived: { totalInr: 47000 }, extraPaymentReceived: null });
    expect(code(SIMULATED, gotExtra())).toBe("SIMULATED_PAYMENT");
  });
  it("live: the real payment can be recorded in every status and keeps the status", () => {
    live();
    for (const [status, after] of [["PLACED", "PLACED"], ["KYC_SUBMITTED", "KYC_SUBMITTED"], ["PAID", "PAID"], ["DISPATCHED", "DISPATCHED"], ["HANDED_OVER", "HANDED_OVER"], ["CANCELLED", "CANCELLED"]]) {
      const r = run({ ...SIMULATED, status, kyc: { status: ["PAID", "DISPATCHED", "HANDED_OVER"].includes(status) ? "APPROVED" : "NOT_SUBMITTED", fullName: null, originalsSighted: false } }, received);
      expect(r).toMatchObject({ ok: true, status: after, message: expect.stringContaining("replaces the simulated payment") });
      expect(r.ok && r.refundDue).toBe(status === "CANCELLED" ? true : undefined);
    }
  });
  it("live: money taken at the counter replaces it too, with the cash limit", () => {
    live();
    expect(run(SIMULATED, handOver({ paymentMode: "CARD_OR_UPI_AT_STORE" }))).toMatchObject({ ok: true, paymentMode: "CARD_OR_UPI_AT_STORE" });
    expect(code(SIMULATED, handOver({ paymentMode: "CASH_AT_STORE", cashAtStoreAllowed: false }))).toBe("CASH_LIMIT");
    expect(code({ ...courier, status: "DISPATCHED", dispatchedAt: T }, handOver({ paymentMode: "CASH_AT_STORE" }))).toBe("SIMULATED_PAYMENT");
  });
  it("live: never looks like money to return, not even on a cancelled order that said so", () => {
    live();
    const r = run(SIMULATED, { type: "CANCEL" });
    expect(r.ok && [r.refundDue, r.message]).toEqual([undefined, expect.stringContaining("no refund is due")]);
    const cancelled = { ...SIMULATED, status: "CANCELLED", refundDueAt: T, cancelledAt: T };
    expect(paymentFacts(order({ ...cancelled, amountPaidInr: 50000 }))).toMatchObject({ unverifiedPayment: true, refundDue: false, refundDueInr: 0, amountPaidInr: null, excessPaidInr: 0, balanceDueInr: 0 });
    expect(code(cancelled, { type: "REFUND_SENT", reference: "R12345" })).toBe("NO_REFUND_DUE");
    expect(orderActions(order(cancelled)).refund).toBeNull();
    expect(texts(cancelled)).not.toMatch(/refund|Payment received/i);
    for (const status of ["PLACED", "PAID", "DISPATCHED"]) expect(texts({ ...SIMULATED, status })).not.toMatch(/refund|Payment received|is already paid/i);
    expect(toPublicStatus(order(SIMULATED))).toMatchObject({ paid: false, canPay: false });
  });
});

describe("the payment ID and the amount", () => {
  it("has its own ID for each try, and keeps the order ID in the note", () => {
    expect([1, 2, 12].map((n) => upiOrderReference("APB-270102-0001", n))).toEqual(["APB2701020001", "APB2701020001T2", "APB2701020001T12"]);
    expect(upiOrderReference("A".repeat(80), 9999)).toMatch(/^[A-Z0-9]{1,35}$/);
    const tr = (attempt: number) => new URL(upiLink({ orderRef: "APB-270102-0001", attempt })).searchParams;
    expect([tr(2).get("tr"), tr(2).get("tn")]).toEqual(["APB2701020001T2", tr(1).get("tn")]);
    expect(tr(1).get("tr")).toBe(new URL(upiLink({ orderRef: "APB-270102-0001" })).searchParams.get("tr"));
  });
  it("a report from an older page: keeps the amount the customer saw and tells staff the difference", () => {
    const open = { status: "PLACED", paymentStatus: "NOT_DUE", paymentReference: null, amountPaidInr: null, totalInr: 50000, paymentAttempt: 1 };
    expect(run(open, report(null, 1))).toMatchObject({ ok: true, message: expect.stringMatching(/47,000.*order total is INR 50,000/) });
    const o = { ...open, paymentReportedAt: T, paymentReportedInr: 47000 };
    expect(paymentFacts(order(o)).paymentReport).toMatchObject({ amountInr: 47000, differenceInr: -3000, extra: false });
    expect(texts(o)).toMatch(/paid ₹\s?47,000[\s\S]*total is now ₹\s?50,000/);
    expect(paymentFacts(order({ ...o, totalInr: 47000 })).paymentReport!.differenceInr).toBe(0);
  });
  it("Done on a page whose order staff recorded meanwhile: another payment, without an amount", () => {
    const r = run({ paymentAttempt: 2 }, { type: "REPORT_PAYMENT", amountInr: null, reference: "512345678901", attempt: 1 });
    expect(r).toMatchObject({ ok: true, message: expect.stringMatching(/another payment by UPI \(amount not stated\)/) });
    const shown = texts({ paymentReportedAt: T, paymentReportedInr: null, paymentLateReport: "CHECKING" });
    expect(shown).toMatch(/about another UPI payment\. Our team/);
  });
  it("accepts a report with or without the amount and the try", () => {
    const b = { token: "a-valid-token", amount_inr: 47000 };
    expect(payReportSchema.safeParse(b).success).toBe(true);
    expect(payReportSchema.safeParse({ token: b.token, attempt: 1 }).data).toEqual({ token: b.token, attempt: 1, reference: null });
    expect(payReportSchema.safeParse({ ...b, attempt: 2 }).data?.attempt).toBe(2);
    for (const attempt of [0, -1, 1.5, "2"]) expect(payReportSchema.safeParse({ ...b, attempt }).success).toBe(false);
  });
  it("the tab remembers each amount once, in order", () => {
    expect([withAmount("", 100), withAmount("100", 100), withAmount("100", 250.5)]).toEqual(["100", "100", "100,250.5"]);
    expect(parseAmounts("100,x,,250.5,-3")).toEqual([100, 250.5]);
  });
});
