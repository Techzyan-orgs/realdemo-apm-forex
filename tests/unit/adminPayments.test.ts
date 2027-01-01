import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** UPI payments as staff answer them: the real routes against a one-order database, and the rules of the dialogs. */
type Row = Record<string, unknown>;
const db = vi.hoisted(() => ({ order: {} as Row, kyc: {} as Row, others: [] as Row[], audits: [] as Row[], sql: [] as string[] }));
vi.mock("@/lib/audit", () => ({ audit: async (_: unknown, e: Row) => void db.audits.push(e) }));
vi.mock("@/lib/db", () => {
  const read = async () => structuredClone({ ...db.order, kyc: { ...db.kyc } });
  const tx = {
    $executeRaw: async (sql: TemplateStringsArray, ...values: unknown[]) => void db.sql.push(`${sql.join("?")} ${values.join()}`),
    order: {
      findUnique: read,
      findUniqueOrThrow: read,
      findFirst: async ({ where }: { where: Row }) => db.others.find((o) => o.paymentReference === where.paymentReference) ?? null,
      update: async ({ data: { extraPayments: x, ...data } }: { data: Row }) => {
        const list = [...((db.order.extraPayments ?? []) as Row[])];
        const { create, update } = (x ?? {}) as { create?: Row; update?: { where: Row; data: Row } };
        if (create) list.push({ id: `x${list.length + 1}`, returnedAt: null, returnReference: null, returnedBy: null, ...create });
        if (update) Object.assign(list.find((e) => e.id === update.where.id)!, update.data);
        return structuredClone(Object.assign(db.order, data, { extraPayments: list }));
      },
    },
    kycRecord: { update: async ({ data }: { data: Row }) => Object.assign(db.kyc, data) },
    extraPayment: { findFirst: async ({ where }: { where: Row }) => db.others.filter((o) => o.extra === where.reference).map((o) => ({ order: { ref: o.ref } }))[0] ?? null },
    orderEvent: { findFirst: async () => null, findMany: async () => [], create: async () => ({}) },
  };
  // a refused action must leave nothing behind, as a real transaction does
  const $transaction = async (f: (t: typeof tx) => Promise<unknown>) => {
    const before = structuredClone([db.order, db.kyc]);
    try {
      return await f(tx);
    } catch (e) {
      [db.order, db.kyc] = before;
      throw e;
    }
  };
  return { prisma: { ...tx, $transaction }, num: (v: unknown) => Number(v ?? 0) };
});

import { POST as cancel } from "@/app/api/admin/orders/[id]/cancel/route";
import { POST as extraReceived } from "@/app/api/admin/orders/[id]/extra-payment-received/route";
import { POST as extraReturned } from "@/app/api/admin/orders/[id]/extra-payment-returned/route";
import { POST as handOver } from "@/app/api/admin/orders/[id]/hand-over/route";
import { POST as notReceived } from "@/app/api/admin/orders/[id]/payment-not-received/route";
import { POST as received } from "@/app/api/admin/orders/[id]/payment-received/route";
import { amountEffect, compareSender, differenceText, explainRefusal, newReports, openReports, parseAmount } from "@/components/admin/paymentRules";
import { orderActions } from "@/lib/adminOrderActions";
import type { AdminLiveOrder } from "@/lib/adminOrders";
import { paymentFacts } from "@/lib/paymentFacts";

const UTR = "412345678901";
const T0 = new Date("2027-01-01T06:00:00Z");
const call = async (route: typeof received, body: unknown) => {
  const res = await route(new Request("http://localhost/api", { method: "POST", body: JSON.stringify(body) }), { params: Promise.resolve({ id: "o1" }) });
  return { status: res.status, body: await res.json() };
};
const receive = (extra: Row = {}) => call(received, { amount_inr: 47000, reference: UTR, payer_name: "Asha Verma", ...extra });
const now = () => ({ ...db.order, kyc: { ...db.kyc } }) as never;
const report = () => paymentFacts(now()).paymentReport!;
const reported = { paymentReportedAt: T0, paymentReportedInr: 47000, paymentReportName: "Asha Verma" };

beforeEach(() => {
  vi.stubEnv("ADMIN_AUTH_ENABLED", "false");
  Object.assign(db, { others: [], audits: [], sql: [] });
  db.order = {
    id: "o1", ref: "APB-1", side: "BUY", status: "PAYMENT_PENDING", fulfilment: "COURIER", purpose: "LEISURE", paymentStatus: "PENDING", paymentMode: null, paymentReference: null, payerName: null,
    payerMatchesApplicant: false, totalInr: 47000, usdEquivalent: 500, amountPaidInr: null, refundDueAt: null, refundSentAt: null, dispatchedAt: null, travelDate: null, pan: null, passportNumber: null,
    updatedAt: T0, ...reported,
  };
  db.kyc = { id: "k1", status: "APPROVED", fullName: "Asha Verma", residentialStatus: "Resident Indian", originalsSighted: false, updatedAt: T0 };
});
afterEach(() => vi.unstubAllEnvs());

describe("Payment received", () => {
  it("records the payment, with or without a report from the customer", async () => {
    expect(await receive()).toMatchObject({ status: 200, body: { status: "PAID", payerCheck: "MATCH", balanceDueInr: 0, excessPaidInr: 0, refundDueInr: 0 } });
    Object.assign(db.order, { status: "PAYMENT_PENDING", paymentStatus: "PENDING", paymentReference: null, paymentReportedAt: null });
    expect(orderActions(now())).toMatchObject({ paymentReceived: { report: null, traveller: "Asha Verma" }, paymentNotReceived: null });
    expect((await receive()).status).toBe(200);
  });
  it("tells the dialog about a balance, an excess and another payer", async () => {
    expect((await receive({ amount_inr: 46000.5, payer_name: "Ravi Kumar" })).body).toMatchObject({ balanceDueInr: 999.5, payerCheck: "MISMATCH" });
    Object.assign(db.order, { status: "PAYMENT_PENDING", paymentStatus: "PENDING", paymentReference: null });
    expect((await receive({ amount_inr: 48000 })).body).toMatchObject({ excessPaidInr: 1000, payerCheck: "MATCH" });
  });
  it("someone else paid: recorded, then cancelled, and the refund is due", async () => {
    await receive({ payer_name: "Ravi Kumar" });
    expect(orderActions(now())).toMatchObject({ release: { ready: false }, confirmPayer: { payerName: "Ravi Kumar", kycName: "Asha Verma" }, cancel: { refundInr: 47000, paymentToCheck: false } });
    expect((await call(cancel, { reason: "Paid by someone else" })).status).toBe(200);
    expect(orderActions(now())).toMatchObject({ confirmPayer: null, refund: { amountInr: 47000, payer: "Ravi Kumar", customer: "Asha Verma" } });
  });
  it("on a cancelled order the money becomes a refund, and the order stays cancelled", async () => {
    Object.assign(db.order, { status: "CANCELLED" });
    expect(orderActions(now()).paymentReceived).toMatchObject({ afterCancel: true });
    expect((await receive()).body).toMatchObject({ status: "CANCELLED", refundDueInr: 47000 });
  });
  it("one reference for one order: cleaned first, and locked before the order", async () => {
    db.others = [{ ref: "APB-9", paymentReference: "AB4123456789" }];
    expect(await receive({ reference: " ab41-2345 6789 " })).toMatchObject({ status: 409, body: { error: { code: "REFERENCE_USED", message: expect.stringContaining("APB-9") } } });
    expect(db.sql[0]).toMatch(/pg_advisory_xact_lock.*payment-reference:AB4123456789/);
    expect(db.order.paymentStatus).toBe("PENDING");
  });
  it("a double click or a second person is refused, and changes nothing", async () => {
    await receive();
    const saved = structuredClone(db.order);
    expect(await receive({ reference: "512345678901", amount_inr: 1 })).toMatchObject({ status: 409, body: { error: { code: "ALREADY_PAID" } } });
    expect(db.order).toEqual(saved);
  });
  it("needs an amount, a reference and the sender's name", async () => {
    expect((await receive({ amount_inr: 0 })).body.error.code).toBe("AMOUNT_REQUIRED");
    expect((await receive({ reference: undefined })).body.error.code).toBe("REFERENCE_REQUIRED");
    expect((await receive({ payer_name: " " })).body.error).toMatchObject({ code: "VALIDATION", fields: { payer_name: expect.stringMatching(/sender's name/) } });
    expect((await receive({ amount_inr: 100.555 })).body.error.fields).toHaveProperty("amount_inr");
    expect((await receive({ amount_inr: "47000" })).status).toBe(400);
    expect(db.order.paymentStatus).toBe("PENDING");
  });
});

const PAID = { status: "PAID", paymentStatus: "PAID", paymentMode: "ONLINE", paymentReference: UTR, payerName: "Asha Verma", payerMatchesApplicant: true, amountPaidInr: 47000, paymentAttempt: 2, paymentReportedAt: null, extraPayments: [] };
const UTR2 = "512345678901";
const receiveExtra = (extra: Row = {}) => call(extraReceived, { amount_inr: 47000, reference: UTR2, payer_name: "Ravi Kumar", report: null, ...extra });

describe("Another payment on a paid order", () => {
  beforeEach(() => void Object.assign(db.order, PAID));
  const reportAgain = () => Object.assign(db.order, { paymentReportedAt: T0, paymentLateReport: "CHECKING", paymentReportRef: UTR2 });

  it("answers the customer's report, and leaves the order's own payment alone", async () => {
    reportAgain();
    const { extraPaymentReceived: a, paymentReceived } = orderActions(now());
    expect(paymentReceived).toBeNull();
    expect(a).toMatchObject({ report: { extra: true, state: "CHECKING" }, own: { amountInr: 47000, reference: UTR }, traveller: "Asha Verma" });
    expect(await receiveExtra({ report: a!.reportVersion, reference: " 5123-4567 8901 " })).toMatchObject({ status: 200, body: { status: "PAID", extraToReturnInr: 47000 } });
    expect(paymentFacts(now())).toMatchObject({ paymentReport: null, amountPaidInr: 47000, payerName: "Asha Verma", extraPayments: [{ reference: UTR2, payerName: "Ravi Kumar", receivedBy: expect.any(String) }] });
    expect(db.order).toMatchObject({ status: "PAID", paymentReference: UTR });
  });
  it("can be recorded without a report, in every status", async () => {
    for (const status of ["PLACED", "PAID", "DISPATCHED", "HANDED_OVER", "CANCELLED"]) {
      Object.assign(db.order, PAID, { status });
      expect([status, orderActions(now()).extraPaymentReceived?.report, (await receiveExtra()).body]).toMatchObject([status, null, { ok: true, status }]);
    }
  });
  it("is refused if the customer reported meanwhile, the reference is known, or the order has no payment", async () => {
    reportAgain();
    expect((await receiveExtra()).body.error.code).toBe("REPORT_CHANGED");
    db.order.paymentReportedAt = null;
    expect((await receiveExtra({ reference: UTR })).body.error.code).toBe("REFERENCE_USED");
    db.others = [{ ref: "APB-9", extra: UTR2 }];
    expect((await receiveExtra()).body.error).toMatchObject({ code: "REFERENCE_USED", message: expect.stringContaining("APB-9") });
    db.others = [];
    Object.assign(db.order, { paymentStatus: "PENDING", status: "PAYMENT_PENDING" });
    expect((await receiveExtra()).body.error.code).toBe("NOT_PAID");
    expect(db.order.extraPayments).toEqual([]);
  });
  it("needs the sender's name, an amount, a reference, and to say which report it answers", async () => {
    expect((await receiveExtra({ payer_name: "" })).body.error.fields).toHaveProperty("payer_name");
    expect((await receiveExtra({ report: undefined })).body.error.fields).toHaveProperty("report");
    expect((await receiveExtra({ amount_inr: 0 })).body.error.code).toBe("AMOUNT_REQUIRED");
    expect((await receiveExtra({ reference: "" })).body.error.code).toBe("REFERENCE_REQUIRED");
  });
  it("not received: the order stays paid", async () => {
    reportAgain();
    expect((await call(notReceived, { report: report().version })).status).toBe(200);
    expect(report()).toMatchObject({ extra: true, state: "NOT_FOUND" });
    expect(db.order.paymentStatus).toBe("PAID");
  });
  it("is returned once, and apart from the refund of a cancelled order", async () => {
    await receiveExtra({ amount_inr: 500 });
    await call(cancel, { reason: "Trip called off" });
    expect(orderActions(now())).toMatchObject({ refund: { amountInr: 47000 }, extraPaymentsToReturn: [{ id: "x1", amountInr: 500 }] });
    expect((await call(extraReturned, { extra_payment_id: "x1", reference: "ab" })).body.error.code).toBe("REFERENCE_REQUIRED");
    expect((await call(extraReturned, { extra_payment_id: "x9", reference: "RET12345" })).body.error.code).toBe("NO_EXTRA_PAYMENT");
    expect((await call(extraReturned, { extra_payment_id: "x1", reference: "RET12345" })).body).toMatchObject({ ok: true, extraToReturnInr: 0 });
    expect((await call(extraReturned, { extra_payment_id: "x1", reference: "RET99999" })).body.error.code).toBe("EXTRA_ALREADY_RETURNED");
    expect(paymentFacts(now())).toMatchObject({ refundDueInr: 47000, extraPayments: [{ returnReference: "RET12345" }] });
  });
});

describe("Simulated payment on the live site", () => {
  beforeEach(() => {
    vi.stubEnv("VERCEL_ENV", "production");
    Object.assign(db.order, PAID, { paymentReference: "mock_APB-1_1", travelDate: new Date("2027-03-01") });
  });
  const actions = () => orderActions(now());
  it("blocks the order until the real payment is recorded", async () => {
    expect(actions()).toMatchObject({ release: { ready: false, note: "Dispatch after a real payment is recorded" }, paymentReceived: { replacesSimulated: true, afterHandOver: false }, extraPaymentReceived: null, refund: null, cancel: { refundInr: 0 } });
    expect((await receiveExtra()).body.error.code).toBe("SIMULATED_PAYMENT");
    db.order.paymentReportedAt = T0;
    db.order.paymentLateReport = "CHECKING";
    expect(actions().release?.note).toBe("Dispatch after the reported payment is checked");
    expect((await receive()).status).toBe(200);
    expect(actions()).toMatchObject({ simulatedPayment: false, release: { ready: true }, paymentReceived: null, extraPaymentReceived: { own: { reference: UTR } } });
  });
  it("says so when the order is closed already", () => {
    db.order.status = "HANDED_OVER";
    expect(actions().paymentReceived).toMatchObject({ replacesSimulated: true, afterHandOver: true, afterCancel: false });
    Object.assign(db.order, { status: "CANCELLED", refundDueAt: T0 });
    expect(actions()).toMatchObject({ paymentReceived: { afterCancel: true }, refund: null });
  });
  it("store pickup: paid at the counter during the hand-over, within the cash limit", async () => {
    Object.assign(db.order, { fulfilment: "STORE_PICKUP" });
    expect(actions().release).toMatchObject({ ready: false, counterPayment: true, note: "Hand over after a real payment is recorded" });
    const hand = (o: Row = {}) => call(handOver, { originals_sighted: true, in_person: true, ...o });
    expect((await hand()).body.error.code).toBe("SIMULATED_PAYMENT");
    db.order.totalInr = 60000;
    expect((await hand({ payment_mode: "CASH_AT_STORE" })).body.error.rule_id).toBe("PAY-1");
    db.order.totalInr = 47000;
    expect((await hand({ payment_mode: "CASH_AT_STORE" })).body).toMatchObject({ ok: true, status: "HANDED_OVER" });
    expect(db.order).toMatchObject({ paymentMode: "CASH_AT_STORE", paymentReference: null });
  });
  it("store pickup still waits for the KYC or an open report", () => {
    Object.assign(db.order, { fulfilment: "STORE_PICKUP" });
    db.kyc.status = "SUBMITTED";
    expect(actions().release?.counterPayment).toBeUndefined();
    db.kyc.status = "APPROVED";
    Object.assign(db.order, { paymentReportedAt: T0, paymentLateReport: "CHECKING" });
    expect(actions().release).toEqual({ action: "HAND_OVER", ready: false, note: "Hand over after the reported payment is checked" });
  });
});

describe("Not received", () => {
  it("answers the report once; the reason is kept for staff", async () => {
    const version = report().version;
    expect((await call(notReceived, { report: version, reason: "No entry" })).status).toBe(200);
    expect(report()).toMatchObject({ state: "NOT_FOUND", notFoundReason: "No entry" });
    expect((await call(notReceived, { report: version })).body.error.code).toBe("NO_PAYMENT_REPORT");
  });
  it("is refused when the customer sent something newer, or the payment was recorded meanwhile", async () => {
    const version = report().version;
    db.order.paymentReportRef = UTR; // the same report, with the reference added
    expect(report().version).not.toBe(version);
    expect((await call(notReceived, { report: version })).body.error.code).toBe("REPORT_CHANGED");
    const latest = report().version;
    await receive();
    expect((await call(notReceived, { report: latest })).body.error.code).toBe("ALREADY_PAID");
  });
});

describe("Cancel while a payment is reported", () => {
  it("is refused if the dialog did not warn about it", async () => {
    expect(await call(cancel, { reason: "Trip called off" })).toMatchObject({ status: 409, body: { error: { code: "PAYMENT_TO_CHECK" } } });
    expect(db.order.status).toBe("PAYMENT_PENDING");
    expect((await call(cancel, { reason: "Trip called off", payment_to_check_seen: true })).status).toBe(200);
    expect(orderActions(now())).toMatchObject({ paymentReceived: { afterCancel: true }, paymentNotReceived: { report: { state: "CHECKING" } } });
  });
});

it("every route needs the owner's login", async () => {
  vi.stubEnv("ADMIN_AUTH_ENABLED", "true");
  vi.stubEnv("ADMIN_EMAIL", "owner@example.com");
  vi.stubEnv("ADMIN_PASSWORD", "test only password");
  const before = structuredClone(db.order);
  expect((await receive()).status).toBe(401);
  expect((await call(notReceived, { report: report().version })).status).toBe(401);
  expect((await call(extraReceived, {})).status).toBe(401);
  expect((await call(extraReturned, {})).status).toBe(401);
  expect(db.order).toEqual(before);
});

describe("orderActions", () => {
  it("says why a courier order waits: a report to check, or simply no payment", () => {
    expect(orderActions(now()).release).toMatchObject({ ready: false, note: "Dispatch after the reported payment is checked" });
    db.order.paymentReportedAt = null;
    expect(orderActions(now()).release?.note).toBe("Dispatch after payment");
  });
  it("the traveller is not known before the KYC", () => {
    db.kyc.status = "NOT_SUBMITTED";
    expect(orderActions(now()).paymentReceived?.traveller).toBeNull();
  });
  it("marks payments made by the earlier simulation, and only those", () => {
    const simulated = (o: Row) => orderActions({ ...db.order, paymentStatus: "PAID", status: "PAID", ...o, kyc: db.kyc } as never).simulatedPayment;
    expect(simulated({ paymentReference: "mock_APB-1_1767250000" })).toBe(true);
    expect(simulated({ paymentReference: "mock_APB-1_1767250000", status: "CANCELLED", refundDueAt: T0 })).toBe(true);
    for (const paymentReference of [UTR, "pay_mock_1", null, undefined]) expect(simulated({ paymentReference })).toBe(false);
  });
});

describe("the dialogs", () => {
  it("reads amounts as staff type them", () => {
    for (const [text, n] of [["47000", 47000], ["47,604.50", 47604.5], ["₹ 1,00,000", 100000]] as const) expect(parseAmount(text)).toBe(n);
    for (const bad of ["", "0", "-5", "abc", "10.555", "1e5", "1.2.3"]) expect(parseAmount(bad)).toBeNull();
  });
  it("says what the amount leads to", () => {
    expect(amountEffect(47000, 47000, false)).toEqual({ kind: "EXACT", inr: 0 });
    expect(amountEffect(46999.9, 47000, false)).toEqual({ kind: "BALANCE_DUE", inr: 0.1 });
    expect(amountEffect(47000.1, 47000, false)).toEqual({ kind: "EXCESS", inr: 0.1 });
    expect(amountEffect(500, 47000, true)).toEqual({ kind: "REFUND_DUE", inr: 500 });
  });
  it("says how the amount on the customer's page differs from the total", () => {
    const text = (differenceInr: number) => differenceText({ amountInr: 46000, differenceInr }, (n) => `Rs ${n}`);
    expect(text(0)).toBeNull();
    expect(text(-1000)).toMatch(/showed Rs 46000\. That is Rs 1000 less than the order total/);
    expect(text(250.5)).toMatch(/Rs 250\.5 more than/);
  });
  it("compares the sender with the traveller", () => {
    expect(compareSender("ASHA VERMA", "Asha Verma")).toBe("SAME");
    expect(compareSender("Ravi Kumar", "Asha Verma")).toBe("DIFFERENT");
    expect(compareSender("ravi@okbank", "Asha Verma")).toBe("DIFFERENT");
    expect([compareSender(" ", "Asha Verma"), compareSender("Ravi", null)]).toEqual(["UNKNOWN", "UNKNOWN"]);
  });
  it("explains every refusal, and closes the form when the order moved on", () => {
    for (const code of ["ALREADY_PAID", "NOT_PAID", "SIMULATED_PAYMENT", "NO_EXTRA_PAYMENT", "EXTRA_ALREADY_RETURNED", "REPORT_CHANGED", "NO_PAYMENT_REPORT", "PAYMENT_TO_CHECK", "TERMINAL", "NOT_FOUND"]) expect(explainRefusal({ code, message: "x" })).toMatchObject({ stale: true, message: expect.stringMatching(/^Nothing was saved\. .{20,}/) });
    expect(explainRefusal({ code: "AMOUNT_REQUIRED", message: "Enter the amount" })).toEqual({ message: "Enter the amount", field: "amount", stale: false });
    expect(explainRefusal({ code: "REFERENCE_REQUIRED", message: "Enter it" })).toMatchObject({ field: "reference", stale: false });
    expect(explainRefusal({ code: "REFERENCE_USED", message: "Used for APB-9." })).toMatchObject({ field: "reference", message: expect.stringContaining("APB-9") });
    expect(explainRefusal({ code: "VALIDATION", message: "x", fields: { payer_name: "Enter the name" } })).toEqual({ message: "Enter the name", field: "name", stale: false });
    expect(explainRefusal(undefined).message).toMatch(/Not saved/);
  });
});

describe("the dashboard alert", () => {
  const order = (id: string, r: Row | null) => ({ id, ref: id, totalInr: 1, isHighValue: false, paymentReport: r }) as unknown as AdminLiveOrder;
  const checking = { state: "CHECKING", reportedAt: T0.toISOString(), amountInr: 1, reference: null };
  it("announces a report once, also with a corrected reference or after the order is cancelled", () => {
    const known = new Set<string>();
    expect(newReports(known, openReports([order("a", checking), order("b", null), order("c", { ...checking, state: "NOT_FOUND" })])).map((r) => r.id)).toEqual(["a"]);
    expect(newReports(known, openReports([order("a", { ...checking, reference: UTR })]))).toEqual([]);
    expect(newReports(known, [{ id: "a", ref: "a", totalInr: 1, isHighValue: false, reportedAt: T0.toISOString(), amountInr: 1, extra: false }])).toEqual([]);
    expect(newReports(known, openReports([order("a", { ...checking, reportedAt: "2027-01-01T07:00:00.000Z" })]))).toHaveLength(1);
  });
});
