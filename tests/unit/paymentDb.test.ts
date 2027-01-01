import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Prisma } from "@prisma/client";

/**
 * Staff and customers acting at the same moment, on a real database: locks cannot be tested with a fake one.
 *   TEST_DATABASE_URL=postgresql://...@localhost:5432/<dev db> npx vitest run tests/unit/paymentDb.test.ts
 * Skipped without it, and refused for a database that is not on this computer. It removes what it writes.
 */
const url = process.env.TEST_DATABASE_URL ?? "";
const local = !!url && ["localhost", "127.0.0.1"].includes(new URL(url).hostname);
if (local) Object.assign(process.env, { DATABASE_URL: url, DIRECT_URL: url });
const PREFIX = "TEST-PAYDB-";
const UTR = "912345678901";
const UTR2 = "912345678902";

describe.skipIf(!local)("payments at the same moment, on a real database", () => {
  let prisma: typeof import("@/lib/db").prisma;
  let machine: typeof import("@/lib/orderMachine");
  let facts: typeof import("@/lib/paymentFacts").paymentFacts;
  let n = 0;
  const clean = async () => {
    const ids = (await prisma.order.findMany({ where: { ref: { startsWith: PREFIX } }, select: { id: true } })).map((o) => o.id);
    await prisma.auditLog.deleteMany({ where: { entityId: { in: ids } } });
    for (const t of [prisma.extraPayment, prisma.orderEvent, prisma.kycRecord] as { deleteMany: (a: object) => Promise<unknown> }[]) await t.deleteMany({ where: { orderId: { in: ids } } });
    await prisma.order.deleteMany({ where: { id: { in: ids } } });
  };
  beforeAll(async () => {
    ({ prisma } = await import("@/lib/db"));
    machine = await import("@/lib/orderMachine");
    ({ paymentFacts: facts } = await import("@/lib/paymentFacts"));
    await clean();
  });
  beforeEach(async () => (vi.unstubAllEnvs(), await clean()));
  afterAll(async () => (await clean(), await prisma.$disconnect()));

  const create = async (data: Partial<Prisma.OrderCreateInput> = {}) =>
    (await prisma.order.create({
      data: {
        ref: `${PREFIX}${++n}`, side: "BUY", status: "PLACED", fulfilment: "STORE_PICKUP", purpose: "HOLIDAY", mobile: "9800000001", grossInr: 46900, serviceChargeInr: 0, gstTaxableValueInr: 0, gstInr: 0, tcsInr: 0,
        totalInr: 47000, usdEquivalent: 500, quoteSnapshot: {}, settingsSnapshot: {}, flags: [], paymentReportName: "Asha Verma", kyc: { create: {} }, ...data,
      },
    })).id;
  const paid = { paymentStatus: "PAID", paymentMode: "ONLINE", paymentReference: UTR, amountPaidInr: 47000, paidAt: new Date(), payerName: "Asha Verma", paymentAttempt: 2 };
  const load = (id: string) => prisma.order.findUniqueOrThrow({ where: { id }, include: { kyc: true, extraPayments: true, events: { orderBy: { createdAt: "asc" } } } });
  const staff = { kind: "ADMIN" as const, name: "Owner" };
  const act = (id: string, a: Parameters<typeof machine.applyTransition>[1]) => machine.applyTransition(id, a, a.type === "REPORT_PAYMENT" ? { kind: "CUSTOMER", name: "customer" } : staff);
  /** all at once; "OK" or the error code of each, sorted */
  const together = async (...all: Promise<unknown>[]) => (await Promise.allSettled(all)).map((r) => (r.status === "fulfilled" ? "OK" : ((r.reason as { code?: string }).code ?? String(r.reason)))).sort();
  const received = (reference = UTR) => ({ type: "PAYMENT_RECEIVED" as const, amountInr: 47000, reference });
  const extra = (reference = UTR2, report: string | null = null) => ({ type: "EXTRA_PAYMENT_RECEIVED" as const, amountInr: 47000, reference, payerName: "Asha Verma", report });
  const report = (reference: string | null, attempt: number) => ({ type: "REPORT_PAYMENT" as const, amountInr: 47000, reference, attempt });

  it("QA finding 1: not found, two payments, both end up recorded and the first is untouched", async () => {
    const id = await create();
    await act(id, report(null, 1));
    await act(id, { type: "PAYMENT_NOT_RECEIVED", report: facts(await load(id)).paymentReport!.version });
    expect((await load(id)).paymentAttempt).toBe(2);
    await act(id, report(null, 2));
    await act(id, received());
    const before = await load(id);
    expect(before).toMatchObject({ paymentAttempt: 3, paymentStatus: "PAID" });
    await expect(act(id, report(null, 2))).rejects.toMatchObject({ code: "ALREADY_PAID" });
    await act(id, report(UTR2, 2));
    const open = facts(await load(id)).paymentReport!;
    expect(open).toMatchObject({ extra: true, state: "CHECKING", reference: UTR2 });
    await act(id, extra(UTR2, open.version));
    const after = await load(id);
    for (const k of ["status", "paymentStatus", "paymentReference", "payerName", "paidAt", "refundDueAt"] as const) expect(after[k]).toEqual(before[k]);
    expect(facts(after)).toMatchObject({ paymentReport: null, amountPaidInr: 47000, extraToReturnInr: 47000, extraPayments: [{ reference: UTR2, receivedBy: "Owner" }] });
    await act(id, { type: "EXTRA_PAYMENT_RETURNED", id: after.extraPayments[0].id, reference: "RET12345" });
    expect(facts(await load(id))).toMatchObject({ extraToReturnInr: 0, extraPayments: [{ returnReference: "RET12345", returnedBy: "Owner" }] });
    expect(await prisma.auditLog.count({ where: { entityId: id, action: { in: ["order.extra_payment_received", "order.extra_payment_returned"] } } })).toBe(2);
  });
  it("two staff record the payment, or the same extra payment, or its return: one counts", async () => {
    const id = await create();
    expect(await together(act(id, received()), act(id, received()))).toEqual(["ALREADY_PAID", "OK"]);
    expect(await together(act(id, extra()), act(id, extra()), act(id, extra()))).toEqual(["OK", "REFERENCE_USED", "REFERENCE_USED"]);
    const [x] = (await load(id)).extraPayments;
    const back = () => act(id, { type: "EXTRA_PAYMENT_RETURNED", id: x.id, reference: "RET12345" });
    expect(await together(back(), back())).toEqual(["EXTRA_ALREADY_RETURNED", "OK"]);
    expect((await load(id)).extraPayments).toHaveLength(1);
  });
  it("one reference on two orders at once: as payment, as extra payment, or one of each", async () => {
    for (const [i, [a, b]] of ([[received, received], [extra, extra], [received, extra]] as const).entries()) {
      const ref = `81234567890${i}`;
      const [x, y] = [await create(a === extra ? paid : {}), await create(b === extra ? { ...paid, paymentReference: "712345678901" } : {})];
      expect(await together(act(x, a(ref)), act(y, b(ref)))).toEqual(["OK", "REFERENCE_USED"]);
    }
  });
  it("the customer reports while staff answer: no report is lost, none is answered unseen", async () => {
    for (let i = 0; i < 5; i++) {
      const id = await create(paid);
      await act(id, report(null, 2));
      const seen = facts(await load(id)).paymentReport!.version;
      const codes = await together(act(id, report("612345678901", 2)), act(id, extra(UTR2, seen)));
      const o = await load(id);
      if (codes.includes("REPORT_CHANGED")) expect([facts(o).paymentReport?.reference, o.extraPayments.length]).toEqual(["612345678901", 0]);
      else expect([codes, facts(o).paymentReport?.reference, o.extraPayments.length]).toEqual([["OK", "OK"], "612345678901", 1]);
      await clean();
    }
  });
  it("Done pressed twice at once makes one report", async () => {
    const id = await create(paid);
    expect(await together(act(id, report(null, 2)), act(id, report(null, 2)))).toEqual(["ALREADY_REPORTED", "OK"]);
    expect((await load(id)).events).toHaveLength(1);
  });
  it("Done and staff's own record at once: paid once, and no alert about a second payment", async () => {
    for (let i = 0; i < 5; i++) {
      const id = await create();
      expect((await together(act(id, report(null, 1)), act(id, received()))).at(-1)).toBe("OK");
      expect(facts(await load(id))).toMatchObject({ paymentReport: null, amountPaidInr: 47000, extraPayments: [] });
      await clean();
    }
  });
  it("live, a simulated payment is replaced once, and its reference stays in the event and the audit row", async () => {
    vi.stubEnv("VERCEL_ENV", "production");
    const id = await create({ ...paid, paymentReference: "mock_1", payerAccount: "MOCK-ACCOUNT", status: "CANCELLED", refundDueAt: new Date(), refundSentAt: new Date(), refundSentInr: 1, paymentAttempt: 1 });
    expect(facts(await load(id))).toMatchObject({ unverifiedPayment: true, refundDue: false });
    expect(await together(act(id, received()), act(id, received()))).toEqual(["ALREADY_PAID", "OK"]);
    const o = await load(id);
    expect(o).toMatchObject({ paymentReference: UTR, payerAccount: null, status: "CANCELLED" });
    expect(facts(o)).toMatchObject({ unverifiedPayment: false, refundDue: true, refundDueInr: 47000 });
    expect(o.events.find((e) => e.type === "payment.received")!.meta).toMatchObject({ replacedReference: "mock_1" });
    expect((await prisma.auditLog.findFirstOrThrow({ where: { entityId: id } })).before).toMatchObject({ paymentReference: "mock_1" });
  });
  const settle = (version?: string, reference = "UPI 4411") => ({ type: "SETTLE_BALANCE" as const, reference, report: version });
  it("handed over on a simulated payment, then a smaller real one: the balance is settled once", async () => {
    vi.stubEnv("VERCEL_ENV", "production");
    const id = await create({ ...paid, paymentReference: "mock_2", status: "HANDED_OVER", handedOverAt: new Date(), paymentAttempt: 1 });
    await act(id, { ...received(), amountInr: 45000 });
    expect(facts(await load(id)).balanceDueInr).toBe(2000);
    expect(await together(act(id, settle()), act(id, settle()))).toEqual(["NO_BALANCE", "OK"]);
    const o = await load(id);
    expect(o).toMatchObject({ status: "HANDED_OVER", paymentReference: UTR });
    expect(facts(o)).toMatchObject({ balanceDueInr: 0, amountPaidInr: 47000 });
    expect(o.events.filter((e) => e.type === "payment.balance_settled")).toHaveLength(1);
    expect(await prisma.auditLog.count({ where: { entityId: id, action: "order.settle_balance" } })).toBe(1);
  });
  it("settling closes the named report and no other, also when the customer or a colleague is faster", async () => {
    for (let i = 0; i < 5; i++) {
      const [a, b, c] = [await create({ ...paid, totalInr: 50000 }), await create({ ...paid, totalInr: 50000, paymentReference: "712345678901" }), await create({ ...paid, totalInr: 50000, paymentReference: "712345678902" })];
      for (const id of [a, b, c]) await act(id, report(null, 2));
      const seen = async (id: string) => facts(await load(id)).paymentReport!.version;
      // without the choice the report stays open
      await act(a, settle());
      expect(facts(await load(a))).toMatchObject({ balanceDueInr: 0, paymentReport: { state: "CHECKING" } });
      // the customer corrects the reference at the same moment
      const codes = await together(act(b, settle(await seen(b))), act(b, report("612345678901", 2)));
      const o = facts(await load(b));
      if (codes.includes("REPORT_CHANGED")) expect(o).toMatchObject({ balanceDueInr: 3000, paymentReport: { reference: "612345678901" } });
      else expect([codes, o.balanceDueInr, o.paymentReport?.reference]).toEqual([["OK", "OK"], 0, "612345678901"]);
      // a colleague answers "not received" at the same moment
      const v = await seen(c);
      const both = await together(act(c, settle(v)), act(c, { type: "PAYMENT_NOT_RECEIVED", report: v }));
      expect(both.filter((x) => x === "OK")).toHaveLength(1);
      const end = facts(await load(c));
      expect([[0, undefined], [3000, "NOT_FOUND"]]).toContainEqual([end.balanceDueInr, end.paymentReport?.state]);
      await clean();
    }
  });
  it("after the report is closed, Done in the old tab makes no new alert", async () => {
    const id = await create({ ...paid, totalInr: 50000 });
    await act(id, report(null, 2));
    await act(id, settle(facts(await load(id)).paymentReport!.version));
    const o = await load(id);
    expect([facts(o).paymentReport, o.paymentAttempt]).toEqual([null, 3]);
    expect(o.events.at(-1)).toMatchObject({ type: "payment.balance_settled", meta: { reference: "UPI 4411", answersReport: true } });
    await expect(act(id, report(null, 2))).rejects.toMatchObject({ code: "ALREADY_PAID" });
  });
  it("an extra payment given the reference of a settled balance is refused", async () => {
    const id = await create({ ...paid, totalInr: 50000 });
    await act(id, { type: "SETTLE_BALANCE", reference: UTR2 });
    expect(await together(act(id, extra()), act(id, report(UTR2, 2)))).toEqual(["ALREADY_PAID", "REFERENCE_USED"]);
  });
});
