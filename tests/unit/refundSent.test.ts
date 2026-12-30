import { beforeEach, describe, expect, it, vi } from "vitest";

/** applyTransition(REFUND_SENT) against a fake database: what is recorded, and by whom. */
type Row = Record<string, unknown>;
const db = vi.hoisted(() => ({ order: {} as Row, events: [] as Row[], audits: [] as Row[] }));
vi.mock("@/lib/db", () => {
  const tx = {
    $executeRaw: async () => 1,
    order: { findUnique: async () => ({ ...db.order }), update: async ({ data }: { data: Row }) => Object.assign(db.order, data) },
    kycRecord: { update: async () => ({}) },
    orderEvent: { create: async ({ data }: { data: Row }) => db.events.push(data) },
    auditLog: { create: async ({ data }: { data: Row }) => db.audits.push(data) },
  };
  return { prisma: { ...tx, $transaction: (f: (t: typeof tx) => unknown) => f(tx) }, num: Number };
});
const { applyTransition } = await import("@/lib/orderMachine");
const { paymentFacts } = await import("@/lib/paymentFacts");

const owner = { kind: "ADMIN" as const, name: "Owner (owner@example.com)", ip: "1.2.3.4" };
const send = (reference = " UTR123456 ") => applyTransition("o1", { type: "REFUND_SENT", reference }, owner);

beforeEach(() => {
  db.events = [];
  db.audits = [];
  db.order = {
    id: "o1", side: "BUY", status: "PLACED", fulfilment: "COURIER", paymentStatus: "PAID", paymentMode: "ONLINE", payerName: "Asha", payerMatchesApplicant: false,
    totalInr: 52500, amountPaidInr: 50000, refundDueAt: null, refundSentAt: null, dispatchedAt: null, kyc: { id: "k1", status: "SUBMITTED", fullName: "Asha", originalsSighted: false },
  };
});

describe("recording a refund", () => {
  it("records the full amount paid (with a settled balance), the date, the reference and who sent it", async () => {
    await applyTransition("o1", { type: "SETTLE_BALANCE" }, owner);
    await applyTransition("o1", { type: "CANCEL" }, owner);
    await send();
    expect(db.order).toMatchObject({ status: "CANCELLED", paymentStatus: "PAID", refundSentAt: expect.any(Date), refundSentInr: 52500, refundReference: "UTR123456", refundSentBy: owner.name });
    expect(paymentFacts(db.order as never)).toMatchObject({ refundDue: false, refundSentInr: 52500 });
    expect(db.events.at(-1)).toMatchObject({ type: "payment.refund_sent", actor: "ADMIN", message: "Refund of INR 52,500 sent (reference UTR123456)" });
    expect(db.audits.at(-1)).toMatchObject({ actor: owner.name, action: "order.refund_sent", after: { refundSentInr: 52500, reference: "UTR123456" }, ip: "1.2.3.4" });
  });
  it("a second attempt, or one before the order is cancelled, changes nothing", async () => {
    await expect(send()).rejects.toMatchObject({ code: "NO_REFUND_DUE" });
    await applyTransition("o1", { type: "CANCEL" }, owner);
    await send();
    const first = { ...db.order };
    await expect(send("UTR999999")).rejects.toMatchObject({ code: "REFUND_ALREADY_SENT" });
    expect(db.order).toEqual(first);
    expect(db.audits).toHaveLength(2);
  });
});
