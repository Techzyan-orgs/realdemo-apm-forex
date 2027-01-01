import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UPI } from "@/config/upi";

type Row = Record<string, unknown>;
const db = vi.hoisted(() => ({ order: {} as Row, kyc: {} as Row, events: [] as Row[], audits: [] as Row[], others: [] as Row[] }));
vi.mock("@/lib/audit", () => ({ audit: async (_: unknown, e: Row) => void db.audits.push(e) }));
vi.mock("@/lib/tokens", () => ({ verifyOrderToken: (_r: string, _m: string, t: string) => t === "right-token" }));
vi.mock("@/lib/db", () => {
  const read = async () => ({ ...db.order, kyc: { ...db.kyc } });
  const tx = {
    $executeRaw: async () => 1,
    order: {
      findUnique: read,
      findUniqueOrThrow: read,
      findFirst: async ({ where }: { where: { paymentReference: string } }) => db.others.find((o) => o.paymentReference === where.paymentReference) ?? null,
      update: async ({ data }: { data: Row }) => ({ ...Object.assign(db.order, data) }),
    },
    kycRecord: {
      update: async ({ data }: { data: Row }) => Object.assign(db.kyc, data),
      updateMany: async ({ data }: { data: Row }) => (Object.assign(db.kyc, data), { count: 1 }),
    },
    extraPayment: { findFirst: async () => null },
    orderEvent: { findFirst: async () => null, findMany: async () => [], create: async ({ data }: { data: Row }) => db.events.push(data) },
  };
  return { prisma: { ...tx, $transaction: (f: (t: typeof tx) => unknown) => f(tx) }, num: Number };
});
const { upiLink, upiReferenceError, upiOrderReference } = await import("@/lib/upi");
const { qrShape } = await import("@/lib/qr");
const { paymentProviderName, paymentProvider, MockProvider } = await import("@/lib/payments");
const { applyTransition, transition, toMachineOrder } = await import("@/lib/orderMachine");
const { paymentFacts } = await import("@/lib/paymentFacts");
const { orderActions } = await import("@/lib/adminOrderActions");
const { toPublicStatus, toTrackStatus, toLiveOrderDto } = await import("@/lib/orderDto");
const { historyWhere, parseHistoryFilters } = await import("@/lib/adminOrders");
const { POST: payRoute } = await import("@/app/api/orders/[ref]/pay/route");
const { POST: reportRoute } = await import("@/app/api/orders/[ref]/pay/report/route");
const { POST: webhook } = await import("@/app/api/payments/webhook/route");

const UTR = "412345678901";
const LIVE = { VERCEL_ENV: "production" };
const post = async (route: typeof payRoute, body: Row) => {
  const res = await route(new Request("http://x", { method: "POST", body: JSON.stringify({ token: "right-token", ...body }) }), { params: Promise.resolve({ ref: "APB-270101-0001" }) });
  return { status: res.status, body: await res.json() };
};
const start = (extra: Row = {}) => post(payRoute, { payer_name: "Asha Verma", payer_confirmed: true, pan: "ABCDE1234F", ...extra });
const done = (extra: Row = {}) => post(reportRoute, extra);
/** from a tab opened before "Done" stopped sending the amount */
const oldDone = (extra: Row = {}) => done({ amount_inr: 47000, ...extra });
const staff = { kind: "ADMIN" as const, name: "Owner" };
const received = (extra: Row = {}) => applyTransition("o1", { type: "PAYMENT_RECEIVED", amountInr: 47000, reference: UTR, ...extra }, staff);
const notReceived = (report = facts().paymentReport!.version, reason?: string) => applyTransition("o1", { type: "PAYMENT_NOT_RECEIVED", report, reason }, staff);
const row = () => ({ ...db.order, kyc: { ...db.kyc } }) as never;
const facts = () => paymentFacts(row());
const actions = () => orderActions(row());
const page = () => toPublicStatus(row());
const types = () => db.events.map((e) => e.type);

beforeEach(() => {
  vi.stubEnv("VERCEL_ENV", "production"); // as on the live site, where the setting is still "mock"
  vi.stubEnv("PAYMENT_PROVIDER", "mock");
  vi.stubEnv("DISABLE_RATE_LIMIT", "true");
  Object.assign(db, { events: [], audits: [], others: [] });
  db.order = {
    id: "o1", ref: "APB-270101-0001", mobile: "+919811100000", side: "BUY", status: "PLACED", fulfilment: "STORE_PICKUP", purpose: "LEISURE", paymentStatus: "NOT_DUE", paymentMode: null,
    payerName: null, payerMatchesApplicant: false, totalInr: 47000, amountPaidInr: null, refundDueAt: null, dispatchedAt: null, travelDate: new Date(Date.now() + 10 * 86400000), pickupDate: null, pan: null,
    createdAt: new Date(), lines: [], flags: [],
  };
  db.kyc = { id: "k1", status: "NOT_SUBMITTED", pan: null, fullName: null, residentialStatus: null, originalsSighted: false };
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("UPI link and QR code", () => {
  const order = { orderRef: "APB-270101-0001" };
  it("has the shop's details and the order in tr and the note, and no amount", () => {
    expect(upiLink(order)).toBe("upi://pay?pa=8335842778@cnrb&pn=APB%20FOREX%20PRIVATE%20LIMITED&mc=2842&tr=APB2701010001&cu=INR&tn=APB-270101-0001");
    expect(upiLink(order)).not.toMatch(/[?&]m?am=/);
  });
  it("mc and tr can each be left out in the config", () => {
    expect(upiLink(order, { ...UPI, merchantCode: null })).not.toContain("mc=");
    const bare = upiLink(order, { ...UPI, merchantCode: null, sendReference: false });
    expect(bare).toBe("upi://pay?pa=8335842778@cnrb&pn=APB%20FOREX%20PRIVATE%20LIMITED&cu=INR&tn=APB-270101-0001");
  });
  it("a different tr for each order", () => {
    expect(upiOrderReference("APB-270101-0001")).not.toBe(upiOrderReference("APB-270101-0002"));
  });
  it("draws a QR code inside its quiet zone", () => {
    const qr = qrShape(upiLink(order));
    expect((qr.size - 8 - 17) % 4).toBe(0);
    const xy = [...qr.path.matchAll(/M(\d+) (\d+)h(\d+)/g)].map((m) => m.slice(1).map(Number));
    expect(Math.min(...xy.flatMap(([x, y]) => [x, y]))).toBe(4);
    expect(Math.max(...xy.flatMap(([x, y, w]) => [x + w, y + 1]))).toBe(qr.size - 4);
  });
  it("the reference is optional, but 12 digits if given", () => {
    for (const ok of ["", null, UTR, "4123 4567 8901"]) expect(upiReferenceError(ok)).toBeNull();
    for (const bad of ["123", "4123456789012", "41234567890A"]) expect(upiReferenceError(bad)).toMatch(/12 digits/);
  });
});

describe("which payment method", () => {
  it("a live server never uses mock payments, whatever the setting says", () => {
    for (const PAYMENT_PROVIDER of [undefined, "", "mock", "upi", "typo"]) {
      for (const live of [LIVE, { VERCEL_ENV: "preview" }, { NODE_ENV: "production", NEXT_PUBLIC_SITE_URL: "https://apbforex.com" }]) expect(paymentProviderName({ ...live, PAYMENT_PROVIDER })).toBe("upi");
    }
    const local = { NODE_ENV: "development", NEXT_PUBLIC_SITE_URL: "http://localhost:3000" };
    expect([undefined, "mock", "upi", "typo", "razorpay"].map((PAYMENT_PROVIDER) => paymentProviderName({ ...local, PAYMENT_PROVIDER }))).toEqual(["mock", "mock", "upi", "upi", "razorpay"]);
  });
  it("on a live server the mock refuses to start, and a webhook call marks nothing paid", async () => {
    await expect(new MockProvider().start({ orderRef: "x", amountInr: 1, payerName: "x", returnUrl: "" })).rejects.toThrow();
    expect(paymentProvider().name).toBe("upi");
    const res = await webhook(new Request("http://x", { method: "POST", body: JSON.stringify({ orderRef: db.order.ref }) }));
    expect([res.status, db.order.paymentStatus]).toEqual([400, "NOT_DUE"]);
  });
});

describe("the customer pays by UPI", () => {
  it("the details are saved first; nothing is paid or reported", async () => {
    expect(await start()).toEqual({ status: 200, body: { status: "SHOW_UPI", provider: "upi" } });
    expect(db.order).toMatchObject({ paymentReportName: "Asha Verma", paymentStatus: "NOT_DUE", payerName: null, pan: "ABCDE1234F" });
    expect([facts().paymentReport, page().canPay, types()]).toEqual([null, true, ["payment.started", "kyc.pan_added"]]);
    await start({ pan: undefined });
    expect(types()).toHaveLength(2); // the same again adds nothing
  });
  it("Done: the order says we are checking, and is not paid", async () => {
    await start();
    expect((await done({ reference: "4123 4567 8901" })).body).toEqual({ status: "CHECKING" });
    expect(db.order).toMatchObject({ paymentStatus: "NOT_DUE", status: "PLACED", amountPaidInr: null });
    expect(db.order.paidAt).toBeUndefined();
    expect(facts().paymentReport).toMatchObject({ state: "CHECKING", amountInr: null, differenceInr: 0, payerName: "Asha Verma", reference: UTR, notFoundAt: null });
    expect(page()).toMatchObject({ canPay: false, paid: false, paymentReported: "CHECKING", nextStep: expect.stringMatching(/checking your payment\. Please do not pay again/) });
    expect(page().notices[0]).toMatch(/that you paid by UPI\. .*do not pay again/);
    expect(page().notices.join()).not.toMatch(/₹/);
    expect(db.events.at(-1)).toMatchObject({ message: expect.stringMatching(/paid by UPI \(amount not stated\).*order total is INR 47,000/), meta: { amountInr: null, totalInr: 47000 } });
    expect(db.audits.at(-1)).toMatchObject({ action: "order.report_payment", actor: "customer" });
  });
  it("Done in a tab opened before this release: its amount is kept, as a stated one", async () => {
    await start();
    expect((await oldDone({ amount_inr: 46000 })).body).toEqual({ status: "CHECKING" });
    expect(facts().paymentReport).toMatchObject({ amountInr: 46000, differenceInr: -1000 });
    expect(page().notices[0]).toMatch(/you paid ₹46,000 by UPI.*total is now ₹47,000/);
  });
  it("the total changed since Done: the customer is told, still without an amount they paid", async () => {
    await start();
    await done();
    expect(toPublicStatus(row(), 47000).notices[0]).not.toMatch(/₹/);
    db.order.totalInr = 48000;
    const [notice] = toPublicStatus(row(), 47000).notices;
    expect(notice).toMatch(/total is now ₹48,000/);
    expect(notice).not.toMatch(/47,000/);
  });
  it("Done twice, or from a second tab without the number, changes nothing", async () => {
    await start();
    await done({ reference: UTR });
    const before = { ...db.order };
    for (const again of [{}, { reference: UTR }, { amount_inr: 1 }]) expect((await done(again)).body).toEqual({ status: "CHECKING" });
    expect(db.order).toEqual(before);
    expect(types().filter((t) => t === "payment.reported")).toHaveLength(1);
  });
  it("the number can be added and corrected while we check, and the time of the report stays", async () => {
    vi.useFakeTimers({ now: new Date("2027-01-02T06:00:00Z"), toFake: ["Date"] });
    await start();
    await done();
    const at = db.order.paymentReportedAt;
    vi.setSystemTime(new Date("2027-01-02T07:00:00Z"));
    await done({ reference: UTR });
    await done({ reference: "512345678901" });
    expect(db.order).toMatchObject({ paymentReportedAt: at, paymentReportRef: "512345678901" });
    expect(types().slice(-3)).toEqual(["payment.reported", "payment.reference_given", "payment.reference_given"]);
  });
  it("refuses a wrong number, a wrong link, a report before the details, and paying again while we check", async () => {
    expect(await done()).toMatchObject({ status: 409, body: { error: { code: "PAYMENT_NOT_STARTED" } } });
    await start();
    expect(await done({ reference: "123" })).toMatchObject({ status: 400, body: { error: { fields: { reference: expect.stringMatching(/12 digits/) } } } });
    expect((await done({ token: "wrong-token" })).status).toBe(404);
    for (const amount_inr of [0, -5, "47000"]) expect((await done({ amount_inr })).status).toBe(400);
    expect(facts().paymentReport).toBeNull();
    await done();
    expect(await start()).toMatchObject({ status: 409, body: { error: { code: "PAYMENT_REPORTED" } } });
  });
  it("a report after staff already found the money is harmless", async () => {
    await start();
    await received();
    expect((await done()).body).toEqual({ status: "PAID" });
    expect(facts()).toMatchObject({ paymentReport: null, amountPaidInr: 47000 });
  });
  it("Track Order never shows the name, the amount or the number", async () => {
    await start();
    await done({ reference: UTR });
    expect(toTrackStatus(row())).toMatchObject({ canPay: false, paymentReported: "CHECKING", hasMessage: true });
    expect(JSON.stringify(toTrackStatus(row()))).not.toMatch(/Asha|47,?000|4123/);
  });
  it("stops somebody who keeps pressing", async () => {
    vi.stubEnv("DISABLE_RATE_LIMIT", "false");
    db.order.id = "o-limit";
    const codes = [];
    for (let i = 0; i < 11; i++) codes.push((await done()).status);
    expect([codes[9], codes[10]]).toEqual([409, 429]);
  });
});

describe("staff check the payment", () => {
  beforeEach(async () => {
    await start();
    await done({ reference: UTR });
    db.events = [];
  });
  it("received: paid, with what arrived and who checked it", async () => {
    expect(actions()).toMatchObject({ paymentReceived: { totalInr: 47000, afterCancel: false, report: { reference: UTR } }, paymentNotReceived: { report: { state: "CHECKING" } } });
    await received();
    expect(db.order).toMatchObject({ paymentStatus: "PAID", paymentMode: "ONLINE", status: "PLACED", amountPaidInr: 47000, paymentReference: UTR, payerName: "Asha Verma", paidAt: expect.any(Date) });
    expect(db.events).toMatchObject([{ type: "payment.received", actor: "ADMIN", meta: { amountInr: 47000, reference: UTR, totalInr: 47000 } }]);
    expect(db.audits.at(-1)).toMatchObject({ actor: "Owner", action: "order.payment_received" });
    expect(actions()).toMatchObject({ paymentReceived: null, paymentNotReceived: null });
    expect(page()).toMatchObject({ paid: true, canPay: false, paymentReported: null });
  });
  it("two staff press at once: only the first counts", async () => {
    const seen = facts().paymentReport!.version;
    await received();
    await expect(received()).rejects.toMatchObject({ code: "ALREADY_PAID" });
    await expect(notReceived(seen)).rejects.toMatchObject({ code: "ALREADY_PAID" });
    expect(db.events).toHaveLength(1);
  });
  it("not received twice, or after the customer sent something new, is refused", async () => {
    const seen = facts().paymentReport!.version;
    await done({ reference: "512345678901" });
    await expect(notReceived(seen)).rejects.toMatchObject({ code: "REPORT_CHANGED" });
    await notReceived(undefined, "No entry today");
    await expect(notReceived()).rejects.toMatchObject({ code: "NO_PAYMENT_REPORT" });
  });
  it("not received: the customer is told not to pay twice, can report again, and never sees the staff's reason", async () => {
    await notReceived(undefined, "Suspicious customer");
    expect(actions()).toMatchObject({ paymentNotReceived: null, paymentReceived: { report: { state: "NOT_FOUND", notFoundReason: "Suspicious customer" } } });
    expect(page()).toMatchObject({ canPay: true, paid: false, paymentReported: "NOT_FOUND" });
    expect(page().notices.join()).toMatch(/could not find.*do not pay again.*call us on \+91/);
    expect(JSON.stringify(page())).not.toContain("Suspicious");
    expect((await done()).body).toEqual({ status: "CHECKING" });
    expect(facts().paymentReport).toMatchObject({ state: "CHECKING", reference: UTR, notFoundAt: null, notFoundReason: null });
    expect(db.events.at(-1)!.message).toMatch(/reports again/);
  });
  it("found later after all: can still be recorded", async () => {
    await notReceived();
    await received();
    expect(facts()).toMatchObject({ amountPaidInr: 47000, paymentReport: null });
  });
  it("less, more, or a total changed by the KYC afterwards: the existing balance rules apply", async () => {
    await received({ amountInr: 46000.5 });
    expect([facts().balanceDueInr, types()]).toEqual([999.5, ["payment.received", "payment.balance_due"]]);
    expect(db.events[1].message).toMatch(/Amount received differs/);
    Object.assign(db.order, { paymentStatus: "NOT_DUE", amountPaidInr: null, totalInr: 45000 }); // KYC lowered the total after the report
    expect(facts().paymentReport).toMatchObject({ amountInr: null });
    await received();
    expect(facts()).toMatchObject({ excessPaidInr: 2000, balanceDueInr: 0 });
  });
  it("needs an amount and a reference, and refuses one already used for another order", async () => {
    for (const amountInr of [0, -1, NaN]) await expect(received({ amountInr })).rejects.toMatchObject({ code: "AMOUNT_REQUIRED" });
    for (const reference of ["", "12"]) await expect(received({ reference })).rejects.toMatchObject({ code: "REFERENCE_REQUIRED" });
    db.others = [{ ref: "APB-270101-0009", paymentReference: UTR }];
    await expect(received()).rejects.toMatchObject({ code: "REFERENCE_USED", message: expect.stringContaining("APB-270101-0009") });
    expect(db.order.paymentStatus).toBe("NOT_DUE");
  });
  it("a sender name from the UPI app replaces the one given, and is compared with the KYC", async () => {
    Object.assign(db.order, { status: "KYC_SUBMITTED" });
    Object.assign(db.kyc, { status: "SUBMITTED", fullName: "Asha Verma" });
    await received({ payerName: "Ravi Kumar" });
    expect(facts()).toMatchObject({ payerCheck: "MISMATCH", payerName: "Ravi Kumar" });
    expect(types()).toEqual(["payment.received", "payment.payer_mismatch"]);
  });
});

describe("the order moves on while a payment is reported", () => {
  const report = async () => {
    await start();
    await done();
  };
  it("KYC rejected: the report stays, the money can be recorded, and no QR code is offered", async () => {
    Object.assign(db.order, { status: "KYC_SUBMITTED" });
    Object.assign(db.kyc, { status: "SUBMITTED", fullName: "Asha Verma", pan: "ABCDE1234F", residentialStatus: "Resident Indian" });
    await report();
    await applyTransition("o1", { type: "REJECT_KYC", reason: "Blurred" }, staff);
    expect(page()).toMatchObject({ canPay: false, needsKyc: true, nextStep: expect.stringMatching(/do not pay again.*correct your documents/) });
    await received();
    expect(db.order).toMatchObject({ status: "KYC_REJECTED", paymentStatus: "PAID" });
  });
  it("KYC approved: still not paid, and the customer is told both", async () => {
    Object.assign(db.order, { status: "KYC_SUBMITTED" });
    Object.assign(db.kyc, { status: "SUBMITTED", fullName: "Asha Verma", pan: "ABCDE1234F", residentialStatus: "Resident Indian" });
    await report();
    await applyTransition("o1", { type: "APPROVE_KYC" }, staff);
    expect([db.order.status, db.order.paymentStatus, page().canPay]).toEqual(["PAYMENT_PENDING", "PENDING", false]);
    expect(page().nextStep).toMatch(/documents are approved.*checking your payment/);
    // the counter must not take the money a second time
    const handOver = { type: "HAND_OVER" as const, originalsSighted: true, inPerson: true, paymentMode: "CHEQUE_DD" as const, cashAtStoreAllowed: true };
    await expect(applyTransition("o1", handOver, staff)).rejects.toMatchObject({ code: "PAYMENT_TO_CHECK" });
    expect(actions().release).toMatchObject({ ready: false, note: "Hand over after the reported payment is checked" });
    await received();
    expect([db.order.status, actions().release?.ready]).toEqual(["PAID", true]);
  });
  it("cancelled: the payment is still checked, and becomes a refund if it arrived", async () => {
    await report();
    expect(actions().cancel).toMatchObject({ paymentToCheck: true, refundInr: 0 });
    await applyTransition("o1", { type: "CANCEL", reason: "Trip called off" }, staff);
    expect(db.events.at(-1)!.message).toMatch(/still has to be checked/);
    expect(facts()).toMatchObject({ refundDue: false, paymentReport: { state: "CHECKING" } });
    expect(page()).toMatchObject({ status: "CANCELLED", canPay: false, nextStep: expect.stringMatching(/cancelled.*checking/) });
    expect(actions()).toMatchObject({ paymentReceived: { afterCancel: true }, paymentNotReceived: {}, customerLink: true });
    await received();
    expect(db.order).toMatchObject({ status: "CANCELLED", paymentStatus: "PAID", refundDueAt: expect.any(Date) });
    expect(facts()).toMatchObject({ refundDue: true, refundDueInr: 47000 });
  });
  it("cancelled while the customer was paying: their Done still reaches us", async () => {
    await start();
    await applyTransition("o1", { type: "CANCEL" }, staff);
    expect((await done()).body).toEqual({ status: "CHECKING" });
    expect(db.events.at(-1)!.message).toMatch(/after the order was cancelled/);
  });
  it("staff can find every open report in Order History, cancelled ones too", () => {
    expect(historyWhere(parseHistoryFilters({ chip: "payment_check" }))).toEqual({
      AND: [{ side: "BUY", paymentReportedAt: { not: null }, OR: [{ paymentStatus: { not: "PAID" }, paymentNotFoundAt: null }, { paymentStatus: "PAID", paymentLateReport: "CHECKING" }] }],
    });
  });
  it("the live list carries the report", async () => {
    await report();
    expect(toLiveOrderDto({ ...db.order, kyc: db.kyc, side: "BUY" } as never).paymentReport).toMatchObject({ state: "CHECKING" });
  });
});

it("a customer's report never pays, releases or reopens an order, in any state", () => {
  for (const side of ["BUY", "SELL"])
    for (const status of ["PLACED", "KYC_SUBMITTED", "KYC_REJECTED", "KYC_APPROVED", "PAYMENT_PENDING", "PAID", "DISPATCHED", "HANDED_OVER", "CANCELLED"])
      for (const paymentStatus of ["NOT_DUE", "PENDING", "PAID"])
        for (const extra of [{}, { paymentReportedAt: new Date() }, { paymentReportedAt: new Date(), paymentNotFoundAt: new Date() }]) {
          const m = toMachineOrder({ ...db.order, paymentReportName: "Asha", side, status, paymentStatus, ...extra, kyc: db.kyc } as never);
          const r = transition(m, { type: "REPORT_PAYMENT", amountInr: null, reference: UTR });
          if (r.ok) expect([r.status, r.paymentStatus, r.paymentMode, r.refundDue]).toEqual([status, paymentStatus, undefined, undefined]);
          else expect(side === "SELL" || paymentStatus === "PAID" || status === "HANDED_OVER").toBe(true);
        }
});
