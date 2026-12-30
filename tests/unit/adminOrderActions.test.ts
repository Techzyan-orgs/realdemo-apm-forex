import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/* ---------- a one-order, in-memory stand-in for the database ---------- */

type Rec = Record<string, unknown>;
const h = vi.hoisted(() => ({ order: null as Record<string, unknown> | null, events: [] as Record<string, unknown>[], audits: [] as Record<string, unknown>[] }));

vi.mock("@/lib/db", () => {
  const row = ({ data }: { data: Rec }) => data;
  const tx = {
    $executeRaw: async () => 1,
    order: {
      findUnique: async ({ where }: { where: { id: string } }) => (h.order && h.order.id === where.id ? structuredClone(h.order) : null),
      findMany: async () => [],
      update: async (a: { data: Rec }) => structuredClone(Object.assign(h.order!, row(a))),
    },
    kycRecord: { update: async (a: { data: Rec }) => Object.assign(h.order!.kyc as Rec, row(a)) },
    orderEvent: { create: async (a: { data: Rec }) => void h.events.push(row(a)) },
    auditLog: { create: async (a: { data: Rec }) => void h.audits.push(row(a)) },
  };
  return { prisma: { ...tx, $transaction: (f: (t: typeof tx) => unknown) => f(tx) }, num: Number };
});

import { PATCH } from "@/app/api/admin/orders/[id]/route";
import { POST as cancel } from "@/app/api/admin/orders/[id]/cancel/route";
import { POST as handOver } from "@/app/api/admin/orders/[id]/hand-over/route";
import { POST as settle } from "@/app/api/admin/orders/[id]/settle-balance/route";
import { orderActions, type ActionRow } from "@/lib/adminOrderActions";
import { historyWhere, parseHistoryFilters } from "@/lib/adminOrders";
import { transition, toMachineOrder } from "@/lib/orderMachine";

/** courier BUY order: KYC approved, paid in full by the applicant */
const row = (o: Rec = {}, kyc: Rec = {}) =>
  ({
    id: "o1", side: "BUY", status: "PAID", fulfilment: "COURIER", paymentStatus: "PAID", paymentMode: "ONLINE", payerName: "Asha Verma",
    payerMatchesApplicant: true, totalInr: 50000, usdEquivalent: 500, amountPaidInr: 50000, refundDueAt: null, dispatchedAt: null, pan: null, passportNumber: null,
    kyc: { id: "k1", status: "APPROVED", fullName: "Asha Verma", originalsSighted: false, residentialStatus: "Resident Indian", ...kyc },
    ...o,
  }) as unknown as ActionRow & Rec;
const mismatch = { payerName: "Ravi Kumar", payerMatchesApplicant: false };

describe("orderActions", () => {
  const release = (o: Rec = {}, kyc: Rec = {}) => orderActions(row(o, kyc)).release;

  it("offers dispatch only when nothing blocks it, and says what does", () => {
    expect(release()).toEqual({ action: "DISPATCH", ready: true, note: "Ready to dispatch" });
    expect(release({ status: "KYC_SUBMITTED" }, { status: "SUBMITTED" })).toEqual({ action: "DISPATCH", ready: false, note: "Dispatch after KYC approval" });
    expect(release({ status: "PAYMENT_PENDING", paymentStatus: "PENDING" })?.note).toBe("Dispatch after payment");
    expect(release(mismatch)?.note).toBe("Dispatch after the payer is confirmed");
    expect(release({ totalInr: 52000 })?.note).toBe("Dispatch after the balance is settled");
    expect(release({ totalInr: 48000 })?.note).toBe("Dispatch after the excess is returned");
  });

  it("moves on to hand-over after dispatch, and for store pickup", () => {
    expect(release({ status: "DISPATCHED", dispatchedAt: new Date() })).toEqual({ action: "HAND_OVER", ready: true, note: "Ready to hand over" });
    const store = { fulfilment: "STORE_PICKUP" };
    expect(release({ ...store, status: "PAYMENT_PENDING", paymentStatus: "PENDING" })).toMatchObject({ action: "HAND_OVER", ready: true }); // pays at the counter
    expect(release({ ...store, status: "PLACED" }, { status: "NOT_SUBMITTED" })).toMatchObject({ ready: false, note: "Hand over after KYC approval" });
  });

  it("offers hand-over for a paid Buy, an unpaid Buy at the store and a Sell order", () => {
    const store = { fulfilment: "STORE_PICKUP" };
    const ready = { action: "HAND_OVER", ready: true, note: "Ready to hand over" };
    expect(release(store)).toEqual(ready); // paid online: no payment mode to enter
    expect(release({ ...store, status: "PAYMENT_PENDING", paymentStatus: "PENDING", paymentMode: null, amountPaidInr: null })).toEqual(ready);
    expect(release({ ...store, side: "SELL", status: "KYC_APPROVED", paymentStatus: "NOT_DUE", paymentMode: null, amountPaidInr: null })).toEqual(ready);
    // paid, but still blocked: the real reason shows
    expect(release({ ...store, ...mismatch })?.note).toBe("Hand over after the payer is confirmed");
    expect(release({ ...store, totalInr: 52000 })?.note).toBe("Hand over after the balance is settled");
  });

  it("agrees with the state machine for every combination", () => {
    let n = 0;
    for (const side of ["BUY", "SELL"])
    for (const status of ["PLACED", "KYC_SUBMITTED", "KYC_REJECTED", "KYC_APPROVED", "PAYMENT_PENDING", "PAID", "DISPATCHED", "HANDED_OVER", "CANCELLED"])
      for (const kyc of ["NOT_SUBMITTED", "SUBMITTED", "APPROVED", "REJECTED"])
        for (const paymentStatus of ["NOT_DUE", "PENDING", "PAID"])
          for (const fulfilment of ["COURIER", "STORE_PICKUP"])
            for (const extra of [{}, mismatch, { totalInr: 52000 }, { totalInr: 48000 }]) {
              const o = row({ side, status, paymentStatus, fulfilment, dispatchedAt: status === "DISPATCHED" ? new Date() : null, ...extra }, { status: kyc });
              const m = toMachineOrder(o);
              const a = orderActions(o);
              const dispatch = transition(m, { type: "DISPATCH", courierName: "BlueDart", awb: "123" }).ok;
              // whatever staff could send: no mode, a counter payment or a payout
              const hand = ([undefined, "CARD_OR_UPI_AT_STORE", "BANK_TRANSFER_PAYOUT"] as const).some(
                (paymentMode) => transition(m, { type: "HAND_OVER", originalsSighted: true, inPerson: true, paymentMode, cashAtStoreAllowed: false }).ok,
              );
              expect(a.release?.ready && a.release.action === "DISPATCH" ? true : false).toBe(dispatch);
              expect(a.release?.ready && a.release.action === "HAND_OVER" ? true : false).toBe(hand);
              expect(!!a.settle).toBe(transition(m, { type: "SETTLE_BALANCE" }).ok);
              expect(!!a.cancel).toBe(transition(m, { type: "CANCEL" }).ok);
              n++;
            }
    expect(n).toBe(2 * 9 * 4 * 3 * 2 * 4);
  });

  it("offers payer, balance and cancel actions with what the dialogs must show", () => {
    expect(orderActions(row())).toMatchObject({ confirmPayer: null, withdrawPayer: null, settle: null, cancel: { refundInr: 50000, dispatched: false } });
    expect(orderActions(row(mismatch)).confirmPayer).toEqual({ payerName: "Ravi Kumar", kycName: "Asha Verma" });
    expect(orderActions(row({ ...mismatch, payerMatchesApplicant: true }))).toMatchObject({ confirmPayer: null, withdrawPayer: { payerName: "Ravi Kumar" } });
    expect(orderActions(row({ totalInr: 52500.5 })).settle).toEqual({ kind: "COLLECT", amountInr: 2500.5 });
    expect(orderActions(row({ totalInr: 48000 })).settle).toEqual({ kind: "RETURN", amountInr: 2000 });
    expect(orderActions(row({ status: "PLACED", paymentStatus: "NOT_DUE" })).cancel).toEqual({ refundInr: 0, dispatched: false });
    expect(orderActions(row({ status: "CANCELLED", ...mismatch, refundDueAt: new Date() }))).toEqual({ release: null, confirmPayer: null, withdrawPayer: null, settle: null, cancel: null });
  });
});

describe("Refund due filter", () => {
  it("is a quick filter in the URL", () => {
    expect(historyWhere(parseHistoryFilters({ chip: "refund" }))).toEqual({ AND: [{ refundDueAt: { not: null } }] });
    expect(parseHistoryFilters({ chip: "nonsense" }).chip).toBeUndefined();
  });
});

describe("admin action routes", () => {
  const ctx = (id = "o1") => ({ params: Promise.resolve({ id }) });
  const req = (body: unknown, method = "POST") => new Request("http://localhost/api", { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const read = async (r: Response) => ({ status: r.status, body: await r.json() });
  const settleBody = { reference: "UPI 4411", kind: "COLLECT", amount_inr: 2000 };

  beforeEach(() => {
    vi.stubEnv("ADMIN_AUTH_ENABLED", "false");
    h.order = row();
    h.events = [];
    h.audits = [];
  });
  afterEach(() => vi.unstubAllEnvs());

  it("all need the owner login, and change nothing without it", async () => {
    vi.stubEnv("ADMIN_AUTH_ENABLED", "true");
    vi.stubEnv("ADMIN_EMAIL", "owner@example.com");
    vi.stubEnv("ADMIN_PASSWORD", "test only password");
    const before = structuredClone(h.order);
    expect((await cancel(req({ reason: "Customer asked" }), ctx())).status).toBe(401);
    expect((await settle(req(settleBody), ctx())).status).toBe(401);
    expect((await PATCH(req({ payer_matches_applicant: true }, "PATCH"), ctx())).status).toBe(401);
    expect(h.order).toEqual(before);
    expect(h.audits).toHaveLength(0);
  });

  it("cancel: marks a paid order refund due, with reason and audit", async () => {
    const r = await read(await cancel(req({ reason: "  Trip called off " }), ctx()));
    expect(r).toEqual({ status: 200, body: { ok: true, status: "CANCELLED", refundDueInr: 50000 } });
    expect(h.order).toMatchObject({ status: "CANCELLED", paymentStatus: "PAID", refundDueAt: expect.any(Date) });
    expect(h.events[0]).toMatchObject({ type: "order.cancelled", message: "Cancelled: Trip called off - refund due", actor: "ADMIN", meta: { reason: "Trip called off" } });
    expect(h.audits).toEqual([expect.objectContaining({ action: "order.cancel", entityId: "o1", actor: "Admin (auth disabled)" })]);
  });

  it("cancel: an unpaid order has no refund; a reason is required; a closed order is refused", async () => {
    h.order = row({ status: "PLACED", paymentStatus: "NOT_DUE", amountPaidInr: null }, { status: "NOT_SUBMITTED" });
    expect((await cancel(req({ reason: " " }), ctx())).status).toBe(400);
    expect((await read(await cancel(req({ reason: "Duplicate" }), ctx()))).body.refundDueInr).toBe(0);
    expect((await read(await cancel(req({ reason: "Again" }), ctx()))).body.error.code).toBe("TERMINAL");
    expect((await cancel(req({ reason: "Duplicate" }), ctx("nope"))).status).toBe(404);
    expect(h.audits).toHaveLength(1);
  });

  it("settle: records a balance with its reference, once", async () => {
    h.order = row({ totalInr: 52000 });
    expect((await settle(req({ ...settleBody, reference: "" }), ctx())).status).toBe(400);
    expect((await settle(req(settleBody), ctx())).status).toBe(200);
    expect(h.order).toMatchObject({ amountPaidInr: 52000, status: "PAID" });
    expect(h.events).toEqual([expect.objectContaining({ type: "payment.balance_settled", message: "Balance of INR 2,000 received", meta: { reference: "UPI 4411", kind: "COLLECT", amountInr: 2000 } })]);
    expect(h.audits).toEqual([expect.objectContaining({ action: "order.settle_balance" })]);
    expect(await read(await settle(req(settleBody), ctx()))).toMatchObject({ status: 409, body: { error: { code: "NO_BALANCE" } } });
    expect(h.audits).toHaveLength(1);
  });

  it("settle: refuses when the amount or direction is no longer what staff saw", async () => {
    h.order = row({ totalInr: 53000 });
    expect((await read(await settle(req(settleBody), ctx()))).body.error.code).toBe("AMOUNT_CHANGED");
    h.order = row({ totalInr: 48000 });
    expect((await read(await settle(req(settleBody), ctx()))).body.error.code).toBe("AMOUNT_CHANGED");
    expect(h.audits).toHaveLength(0);
    expect((await settle(req({ ...settleBody, kind: "RETURN" }), ctx())).status).toBe(200);
    expect(h.events[0].message).toBe("Excess of INR 2,000 returned to the customer");
  });

  it("payer: confirmed once, audited, and refused without a mismatch or when a name changed", async () => {
    const names = { payer_name: "Ravi Kumar", kyc_name: "Asha Verma" };
    const patch = async (b: Rec) => read(await PATCH(req(b, "PATCH"), ctx()));
    expect((await patch({ payer_matches_applicant: true })).body.error.code).toBe("NO_MISMATCH");
    h.order = row(mismatch);
    expect((await patch({ payer_matches_applicant: true, ...names, kyc_name: "Someone Else" })).body.error.code).toBe("NAMES_CHANGED");
    expect(h.audits).toHaveLength(0);
    expect((await patch({ payer_matches_applicant: true, ...names })).status).toBe(200);
    expect(h.order!.payerMatchesApplicant).toBe(true);
    expect(h.audits).toEqual([expect.objectContaining({ action: "order.payer_matches_applicant", actor: "Admin (auth disabled)", after: { payerMatchesApplicant: true } })]);
    expect(JSON.stringify(h.audits)).not.toMatch(/Ravi|Asha/); // no KYC values in the audit log
    expect((await patch({ payer_matches_applicant: true, ...names })).status).toBe(409);
    expect((await patch({ payer_matches_applicant: false })).status).toBe(200);
    expect(h.order!.payerMatchesApplicant).toBe(false);
  });

  it("hand-over: refuses counter money for an order paid online meanwhile, and saves nothing", async () => {
    const body = { originals_sighted: true, in_person: true };
    h.order = row({ fulfilment: "STORE_PICKUP" });
    expect(await read(await handOver(req({ ...body, payment_mode: "CARD_OR_UPI_AT_STORE" }), ctx()))).toMatchObject({
      status: 409,
      body: { error: { code: "ALREADY_PAID", message: expect.stringMatching(/already paid online/i) } },
    });
    expect(h.order).toMatchObject({ status: "PAID", paymentMode: "ONLINE" });
    expect(h.audits).toHaveLength(0);
    expect((await handOver(req(body), ctx())).status).toBe(200);
    expect(h.order).toMatchObject({ status: "HANDED_OVER", paymentMode: "ONLINE" });
  });

  it("hand-over never changes the payer confirmation", async () => {
    const body = { originals_sighted: true, in_person: true };
    const sent = { status: "DISPATCHED", dispatchedAt: new Date() };
    h.order = row({ ...sent, ...mismatch });
    expect(await read(await handOver(req({ ...body, payer_matches_applicant: true }), ctx()))).toMatchObject({ status: 409, body: { error: { rule_id: "PAY-2" } } });
    expect(h.order!.payerMatchesApplicant).toBe(false);
    h.order = row({ ...sent, ...mismatch, payerMatchesApplicant: true });
    expect((await handOver(req({ ...body, payer_matches_applicant: false }), ctx())).status).toBe(200);
    expect(h.order).toMatchObject({ status: "HANDED_OVER", payerMatchesApplicant: true });
  });
});
