import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Every action that changes a live row must be found by the next check. The real routes run against a
 * one-order database that stamps `updatedAt` on the record written, as Prisma does.
 */
type Rec = Record<string, unknown>;
const h = vi.hoisted(() => ({ order: {} as Record<string, unknown>, kyc: {} as Record<string, unknown>, callbacks: [] as Record<string, unknown>[], reads: 0 }));

vi.mock("@/lib/db", () => {
  const stamp = (o: Rec, data: Rec) => structuredClone(Object.assign(o, data, { documents: undefined, updatedAt: new Date() }));
  const row = () => structuredClone({ ...h.order, lines: [], events: [], kyc: { ...h.kyc, documents: [], savedFrom: null } });
  const newer = (o: Rec, w?: Rec) => !w || (o.updatedAt as Date) >= (w.updatedAt as { gte: Date }).gte;
  const matches = (w: { OR?: [Rec, { kyc: Rec }]; id?: { in: string[] }; status?: { notIn?: string[] } }) =>
    (!w.OR || newer(h.order, w.OR[0]) || newer(h.kyc, w.OR[1].kyc)) && (!w.id || w.id.in.includes(h.order.id as string)) && (!w.status || !w.status.notIn?.includes(h.order.status as string));
  // PAYMENT_TO_CHECK among closed orders
  const closedReport = () => (["CANCELLED", "HANDED_OVER"].includes(h.order.status as string) && h.order.paymentStatus !== "PAID" && h.order.paymentReportedAt && !h.order.paymentNotFoundAt ? [row()] : []);
  const tx = {
    $executeRaw: async () => 1,
    order: {
      findUnique: async () => row(),
      findUniqueOrThrow: async () => row(),
      findFirst: async () => null,
      // the live list and its changes; the PAY-1 total of other orders asks by `side`
      findMany: async ({ where }: { where: Rec }) => (h.reads++, "paymentReportedAt" in where ? closedReport() : !("side" in where) && matches(where) ? [row()] : []),
      update: async ({ data }: { data: Rec }) => stamp(h.order, data),
    },
    kycRecord: { update: async ({ data }: { data: Rec }) => stamp(h.kyc, data), findFirst: async () => null },
    kycDocument: { findFirst: async () => null, findMany: async () => [], updateMany: async () => ({}) },
    extraPayment: { findFirst: async () => null },
    orderEvent: { findFirst: async () => null, findMany: async () => [], create: async () => ({}) },
    auditLog: { create: async () => ({}) },
    callbackRequest: {
      findUnique: async ({ where }: { where: Rec }) => h.callbacks.find((c) => c.id === where.id) ?? null,
      findMany: async ({ where }: { where: Rec }) => h.callbacks.filter((c) => ("handled" in where ? c.handled === where.handled : newer(c, where))),
      update: async ({ where, data }: { where: Rec; data: Rec }) => stamp(h.callbacks.find((c) => c.id === where.id)!, data),
    },
  };
  return { prisma: { ...tx, $transaction: (f: (t: typeof tx) => unknown) => f(tx) }, num: (v: unknown) => Number(v ?? 0) };
});
/** the picture itself is tested in documentImage.test.ts */
vi.mock("@/lib/documentImage", () => ({ finishDocumentImage: async (data: Buffer) => ({ data, mime: "image/webp", ext: "webp" }) }));
vi.mock("@/lib/storage", async (original) => ({ ...(await original<typeof import("@/lib/storage")>()), storage: () => ({ put: async (d: Buffer) => ({ key: "k", size: d.length, sha256: "x" }) }) }));

import { GET as getCallbacks } from "@/app/api/admin/callbacks/route";
import { PATCH as patchCallback } from "@/app/api/admin/callbacks/[id]/route";
import { PATCH as patchOrder } from "@/app/api/admin/orders/[id]/route";
import { POST as cancel } from "@/app/api/admin/orders/[id]/cancel/route";
import { POST as dispatch } from "@/app/api/admin/orders/[id]/dispatch/route";
import { POST as doorCheck } from "@/app/api/admin/orders/[id]/door-check/route";
import { POST as handOver } from "@/app/api/admin/orders/[id]/hand-over/route";
import { POST as approve } from "@/app/api/admin/orders/[id]/kyc/approve/route";
import { POST as reject } from "@/app/api/admin/orders/[id]/kyc/reject/route";
import { POST as staffKyc } from "@/app/api/admin/orders/[id]/kyc/route";
import { POST as refundSent } from "@/app/api/admin/orders/[id]/refund-sent/route";
import { POST as settle } from "@/app/api/admin/orders/[id]/settle-balance/route";
import { DEFAULT_SETTINGS } from "@/config/compliance";
import { saveAddress } from "@/lib/addressSave";
import { LIST_OMIT, listLive, withActions } from "@/lib/adminOrders";
import { prisma } from "@/lib/db";
import { submitKycForOrder } from "@/lib/kycSubmit";
import { applyTransition } from "@/lib/orderMachine";

const T0 = new Date("2026-12-31T06:00:00Z");
const MIN = 60_000;
const day = (n: number) => new Date(T0.getTime() + n * 86400_000).toISOString().slice(0, 10);
const ctx = { params: Promise.resolve({ id: "o1" }) };
const req = (body: unknown = {}, method = "POST") => new Request("http://localhost/api", { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const values = {
  full_name: "Asha Verma", date_of_birth: "1990-01-15", nationality: "Indian", residential_status: "Resident Indian", email: "a@example.com", passport_number: "Z1234567", pan: "ABCDE1234F",
  passport_issue_date: "2020-01-01", passport_expiry_date: "2099-01-01", passport_place_of_issue: "Kolkata", visa_status: "Visa not required", occupation: "Eng", source_of_funds: "Salary / Savings",
  address_line1: "12 Lake Road", city: "Kolkata", state: "West Bengal", pincode: "700029", travel_date: day(20), ticket_pnr_or_number: "P1",
  lrs_declaration: true, self_use: true, privacy_consent: true, declaration_name: "Asha Verma",
};
const kycForm = () => {
  const form = new FormData();
  form.set("kyc", JSON.stringify(values));
  for (const code of ["PASSPORT_FRONT", "PASSPORT_BACK", "PAN_CARD", "AIR_TICKET", "ADDRESS_PROOF", "PHOTO"]) form.append(`doc_${code}`, new File(["RIFF0000WEBP test"], `${code}.webp`));
  return form;
};
const set = (order: Rec, kyc: Rec = {}) => {
  Object.assign(h.order, order);
  Object.assign(h.kyc, kyc);
};
const sent = { status: "DISPATCHED", dispatchedAt: T0 };
const approved = { status: "APPROVED", fullName: "Asha Verma" };
const ok = async (r: Promise<Response>) => expect((await r).status).toBe(200);

beforeEach(() => {
  vi.useFakeTimers({ now: T0, toFake: ["Date"] });
  vi.stubEnv("ADMIN_AUTH_ENABLED", "false");
  h.order = {
    id: "o1", ref: "APB-1", side: "BUY", status: "PLACED", fulfilment: "COURIER", purpose: "LEISURE", destinationCountry: "US", mobile: "+919811112222", paymentStatus: "PAID", paymentMode: "ONLINE",
    payerName: "Asha Verma", payerMatchesApplicant: true, totalInr: 47000, amountPaidInr: 47000, grossInr: 46000, usdEquivalent: 500, serviceChargeInr: 0, gstInr: 1000, tcsInr: 0, flags: [],
    refundDueAt: null, refundSentAt: null, dispatchedAt: null, travelDate: new Date(`${day(20)}T00:00:00Z`), storeId: null, pickupDate: null, settingsSnapshot: DEFAULT_SETTINGS, quoteSnapshot: {}, createdAt: T0, updatedAt: T0,
  };
  h.kyc = { id: "k1", status: "NOT_SUBMITTED", pan: null, submittedAt: null, fullName: null, originalsSighted: false, addressLine1: "12 Lake Road", city: "Kolkata", state: "West Bengal", pincode: "700029", updatedAt: T0 };
  h.callbacks = [{ id: "c1", name: "A", handled: false, createdAt: T0, updatedAt: T0 }];
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

const unpaid = { paymentStatus: "NOT_DUE", amountPaidInr: null, payerName: null, paymentMode: null };
const ACTIONS: [name: string, prepare: () => void, act: () => Promise<unknown>][] = [
  ["KYC submitted by the customer", () => {}, () => submitKycForOrder("o1", kycForm(), { staff: false, actorName: "customer", ip: "x", userAgent: "x" })],
  ["KYC entered by staff", () => set(sent, { originalsSighted: true }), () => ok(staffKyc(new Request("http://localhost/api", { method: "POST", body: kycForm() }), ctx))],
  ["KYC approved", () => set({ status: "KYC_SUBMITTED" }, { status: "SUBMITTED" }), () => ok(approve(req(), ctx))],
  ["KYC approved after dispatch", () => set(sent, { status: "SUBMITTED" }), () => ok(approve(req(), ctx))],
  ["KYC rejected", () => set({ status: "KYC_SUBMITTED" }, { status: "SUBMITTED" }), () => ok(reject(req({ reason: "Blurred" }), ctx))],
  ["payment", () => set({ paymentStatus: "NOT_DUE", amountPaidInr: null, payerName: null }), () => applyTransition("o1", { type: "MARK_PAID", amountInr: 47000, payerName: "Asha Verma" }, { kind: "CUSTOMER", name: "customer" })],
  ["UPI payment reported", () => set({ ...unpaid, paymentReportName: "Asha Verma" }), () => applyTransition("o1", { type: "REPORT_PAYMENT", amountInr: 47000, reference: null }, { kind: "CUSTOMER", name: "customer" })],
  ["UPI payment received", () => set(unpaid), () => applyTransition("o1", { type: "PAYMENT_RECEIVED", amountInr: 47000, reference: "412345678901" }, { kind: "ADMIN", name: "Owner" })],
  ["UPI payment not received", () => set({ ...unpaid, paymentReportedAt: T0 }), () => applyTransition("o1", { type: "PAYMENT_NOT_RECEIVED", report: `${T0.getTime()}.` }, { kind: "ADMIN", name: "Owner" })],
  ["payer confirmed", () => set({ status: "PAID", payerName: "Ravi Kumar", payerMatchesApplicant: false }, approved), () => ok(patchOrder(req({ payer_matches_applicant: true, payer_name: "Ravi Kumar", kyc_name: "Asha Verma" }, "PATCH"), ctx))],
  ["delivery address added", () => set({}, { addressLine1: null }), () => saveAddress(prisma as never, "o1", { address_line1: "9 New Road", city: "Kolkata", state: "West Bengal", pincode: "700029" }, "on the order page", "x")],
  ["dispatch", () => {}, () => ok(dispatch(req({ courier_name: "BlueDart", awb: "AWB1" }), ctx))],
  ["door check", () => set(sent), () => ok(doorCheck(req({ originals_seen: true, photocopies_collected: true }), ctx))],
  ["balance settled", () => set({ status: "PAID", totalInr: 48000 }, approved), () => ok(settle(req({ reference: "UPI 1", kind: "COLLECT", amount_inr: 1000 }), ctx))],
];
const CLOSING: typeof ACTIONS = [
  ["hand-over", () => set(sent, approved), () => ok(handOver(req({ originals_sighted: true, in_person: true }), ctx))],
  ["cancellation", () => {}, () => ok(cancel(req({ reason: "Trip called off" }), ctx))],
  ["refund sent", () => set({ status: "CANCELLED", refundDueAt: T0 }), () => ok(refundSent(req({ reference: "UTR 1234", amount_inr: 47000 }), ctx))],
];

describe("live orders since the last check", () => {
  /** a check 5 minutes after the order last changed, then the action, then the next check */
  async function around(prepare: () => void, act: () => Promise<unknown>) {
    prepare();
    vi.setSystemTime(T0.getTime() + 5 * MIN);
    const before = await listLive();
    const quiet = await listLive(before.cursor);
    expect(quiet).toMatchObject({ orders: [], closed: [], full: false }); // nothing yet
    vi.setSystemTime(T0.getTime() + 6 * MIN);
    await act();
    vi.setSystemTime(T0.getTime() + 6 * MIN + 5000);
    return { before, after: await listLive(quiet.cursor) };
  }

  it.each(ACTIONS)("%s: the order is sent again, with a new version", async (_, prepare, act) => {
    const { before, after } = await around(prepare, act);
    expect(after).toMatchObject({ full: false, closed: [] });
    expect(after.orders.map((o) => o.id)).toEqual(["o1"]);
    expect(after.orders[0].version).not.toBe(before.orders[0].version);
  });

  it.each(CLOSING)("%s: the order is sent as closed", async (_, prepare, act) => {
    const { after } = await around(prepare, act);
    expect(after).toMatchObject({ full: false, orders: [], closed: ["o1"] });
  });

  it("reads once when nothing changed, and stops repeating an order after the overlap", async () => {
    const { cursor } = await listLive();
    vi.setSystemTime(T0.getTime() + 30_000);
    const repeat = await listLive(cursor);
    expect(repeat.orders).toHaveLength(1); // may be a late commit; the browser knows the version
    vi.setSystemTime(T0.getTime() + 2 * MIN);
    const { cursor: later } = await listLive(repeat.cursor);
    h.reads = 0;
    expect((await listLive(later)).orders).toEqual([]);
    expect(h.reads).toBe(1);
  });

  it("finds an order whose transaction committed after a check had passed its time", async () => {
    vi.setSystemTime(T0.getTime() + 10 * MIN);
    const missed = await listLive((await listLive()).cursor); // read while the transaction was open
    set({ updatedAt: new Date(T0.getTime() + 10 * MIN - 15_000) }); // now visible, stamped 15 s before that check
    vi.setSystemTime(T0.getTime() + 10 * MIN + 12_000);
    expect((await listLive(missed.cursor)).orders).toHaveLength(1);
  });

  it("reads the reported payments of cancelled orders in full answers, and only when a closed order changed", async () => {
    const report = { ...unpaid, paymentReportedAt: T0, paymentReportedInr: 46000 };
    set({ status: "CANCELLED", ...report });
    vi.setSystemTime(T0.getTime() + 5 * MIN);
    const full = await listLive();
    expect(full).toMatchObject({ orders: [], closedReports: [{ id: "o1", ref: "APB-1", reportedAt: T0.toISOString(), amountInr: 46000 }] });
    expect((await listLive(full.cursor)).closedReports).toBeNull(); // unchanged
    set({ updatedAt: new Date() });
    expect((await listLive(full.cursor)).closedReports).toHaveLength(1);
    set({ status: "PLACED" }); // open again in this test only: an open order carries its own report
    expect(await listLive(full.cursor)).toMatchObject({ closedReports: null, orders: [{ paymentReport: { state: "CHECKING" } }] });
  });

  it("sends everything without a usable cursor", async () => {
    vi.setSystemTime(T0.getTime() + 60 * MIN);
    for (const since of [null, "nonsense"]) expect(await listLive(since)).toMatchObject({ full: true, closed: [], orders: [{ id: "o1" }] });
  });

  it("shows a passed departure date in a full answer, without any write", async () => {
    const { version, actions } = (await listLive()).orders[0];
    expect(actions.departurePassed).toBeNull();
    vi.setSystemTime(T0.getTime() + 22 * 86400_000);
    expect((await listLive()).orders[0]).toMatchObject({ version, actions: { departurePassed: day(20) } });
  });

  it("does not read the columns it leaves out", () => {
    const row = { ...h.order, lines: [], kyc: { ...h.kyc, savedFrom: null } } as Rec;
    for (const column of Object.keys(LIST_OMIT))
      Object.defineProperty(row, column, { get: () => { throw new Error(`${column} is left out of the admin lists (LIST_OMIT)`); } });
    expect(withActions(row as never)).toMatchObject({ id: "o1", ref: "APB-1", actions: { release: { ready: true } } });
  });
});

describe("callback requests since the last check", () => {
  const get = async (since?: string) => (await getCallbacks(new Request(`http://localhost/api/admin/callbacks${since ? `?since=${since}` : ""}`))).json();

  it("sends new ones, and handled ones as closed", async () => {
    vi.setSystemTime(T0.getTime() + 5 * MIN);
    const first = await get();
    expect(first).toMatchObject({ full: true, closed: [], callbacks: [{ id: "c1" }] });
    expect(await get(first.cursor)).toMatchObject({ full: false, callbacks: [], closed: [] });
    h.callbacks.push({ id: "c2", name: "B", handled: false, createdAt: new Date(), updatedAt: new Date() });
    await ok(patchCallback(req({ handled: true }, "PATCH"), { params: Promise.resolve({ id: "c1" }) }));
    expect(await get(first.cursor)).toMatchObject({ full: false, callbacks: [{ id: "c2" }], closed: ["c1"] });
    expect(await get()).toMatchObject({ full: true, callbacks: [{ id: "c2" }], closed: [] });
  });
});
