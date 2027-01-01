import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** sendOtp and Track Order around the provider: what is stored, counted, told to the customer and logged. */
type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const db = vi.hoisted(() => ({ otps: [] as Row[], orders: [] as Row[], audits: [] as Row[], send: null as null | ((m: Row) => Promise<string>), paid: true }));

vi.mock("@/lib/db", () => {
  const CREATED = Symbol("created_at");
  const hit = (r: Row, w: Row): boolean =>
    Object.entries(w).every(([k, c]) => {
      if (c === null || typeof c !== "object") return r[k] === c;
      const val = (x: unknown) => +((x === CREATED ? r.createdAt : x) as Date);
      return (!("gt" in c) || +r[k] > val(c.gt)) && (!("lt" in c) || +r[k] < val(c.lt));
    });
  const tx = {
    $executeRaw: async () => 1,
    otpChallenge: {
      fields: { createdAt: CREATED },
      findMany: async ({ where }: Row) => db.otps.filter((r) => hit(r, where)).sort((a, b) => b.createdAt - a.createdAt),
      findUnique: async ({ where }: Row) => db.otps.find((r) => r.id === where.id) ?? null,
      count: async ({ where }: Row) => db.otps.filter((r) => hit(r, where)).length,
      create: async ({ data }: Row) => void db.otps.push({ attempts: 0, verifiedAt: null, consumedAt: null, ...data }),
      update: async ({ where, data }: Row) => {
        const r = db.otps.find((x) => x.id === where.id)!;
        for (const [k, v] of Object.entries(data as Row)) r[k] = v?.increment ? r[k] + v.increment : v;
      },
      updateMany: async ({ where, data }: Row) => db.otps.filter((r) => hit(r, where)).forEach((r) => Object.assign(r, data)),
      deleteMany: async ({ where }: Row) => void (db.otps = db.otps.filter((r) => !hit(r, where))),
    },
    order: { findUnique: async ({ where }: Row) => db.orders.find((o) => o.ref === where.ref) ?? null },
  };
  return { prisma: { ...tx, $transaction: (f: (t: typeof tx) => unknown) => f(tx) }, num: (v: unknown) => Number(v ?? 0) };
});
vi.mock("@/lib/audit", () => ({ audit: async (_: unknown, e: Row) => void db.audits.push(e) }));
vi.mock("@/lib/otpProvider", async (original) => {
  const real = await original<typeof import("@/lib/otpProvider")>();
  return { ...real, otpProvider: () => (db.send ? { name: "startmessaging", paid: db.paid, smsFrom: "Start Messaging", send: db.send } : real.otpProvider()) };
});

const { sendOtp, verifyOtp } = await import("@/lib/otp");
const { OtpSendError } = await import("@/lib/otpProvider");
const { POST: sendRoute } = await import("@/app/api/otp/send/route");
const { POST: track } = await import("@/app/api/track/route");
const { POST: open } = await import("@/app/api/track/open/route");
const { orderToken, verifyOrderToken } = await import("@/lib/tokens");
const { trackOpensOrders } = await import("@/lib/trackSetting");
const { loadOrderForCustomer } = await import("@/lib/orderAccess");

const now = new Date("2027-01-01T06:00:00Z");
const at = (ms: number) => new Date(now.getTime() + ms);
const mobileNo = (i: number) => `+9198${String(i).padStart(8, "0")}`;
const M = mobileNo(1);
let sent: Row[];
let logged: string[];

beforeEach(() => {
  Object.assign(db, { otps: [], orders: [], audits: [], paid: true });
  sent = [];
  logged = [];
  db.send = async (m) => (sent.push(m), "SENT");
  vi.spyOn(console, "error").mockImplementation((...a) => void logged.push(a.join(" ")));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});
const failWith = (e: Error) => (db.send = async (m) => (sent.push(m), Promise.reject(e)));

describe("sending", () => {
  it("the code goes to the provider only; the answer to the browser and the row do not hold it", async () => {
    const r = await sendOtp(M, "ip", now);
    expect(r).toMatchObject({ ok: true, smsFrom: "Start Messaging", demoCode: undefined });
    expect(sent[0]).toMatchObject({ mobile: M, code: expect.stringMatching(/^\d{6}$/) });
    expect(sent[0].id).toBe((r as Row).challengeId);
    expect(JSON.stringify([r, db.otps, logged])).not.toContain(sent[0].code);
  });

  it.each([
    [new OtpSendError("NUMBER", "x"), "OTP_NUMBER", /check that it is a working Indian mobile/],
    [new OtpSendError("UNAVAILABLE", "x"), "OTP_UNAVAILABLE", /cannot send codes at the moment/],
    [new OtpSendError("BUSY", "x", 300), "OTP_LIMIT", /about 5 minutes/],
    [new OtpSendError("FAILED", "x"), "OTP_SEND_FAILED", /try again in a moment/],
    [new Error("boom"), "OTP_SEND_FAILED", /try again in a moment/],
  ])("%s -> %s: a clear message, no code, and it costs neither a try nor the daily total", async (error, code, text) => {
    failWith(error);
    const r = await sendOtp(M, "ip", now);
    expect(r).toMatchObject({ ok: false, code, message: expect.stringMatching(text) });
    expect(JSON.stringify([r, logged])).not.toContain(sent[0].code);
    expect(+db.otps[0].expiresAt).toBe(+db.otps[0].createdAt);
    expect(await verifyOtp({ challengeId: db.otps[0].id, mobile: M, code: sent[0].code }, now)).toMatchObject({ ok: false, code: "OTP_EXPIRED" });
    db.send = async (m) => (sent.push(m), "SENT");
    vi.stubEnv("OTP_DAILY_LIMIT", "1");
    expect(await sendOtp(M, "ip", at(10_000))).toMatchObject({ code: "OTP_WAIT" });
    expect(await sendOtp(M, "ip", at(31_000))).toMatchObject({ ok: true });
  });

  it("an error of unknown origin is logged by type only: its text may hold the request", async () => {
    db.send = async (m) => Promise.reject(new TypeError(`failed for ${m.mobile} ${m.code}`));
    await sendOtp(M, "ip", now);
    expect(logged).toEqual(["[otp] startmessaging did not send a code: TypeError"]);
  });

  it("no answer in time: the code stays valid and the customer is told", async () => {
    db.send = async (m) => (sent.push(m), "UNSURE");
    const r = await sendOtp(M, "ip", now);
    expect(r).toMatchObject({ ok: true, unsure: true });
    expect(await verifyOtp({ challengeId: (r as Row).challengeId, mobile: M, code: sent[0].code }, at(1000))).toMatchObject({ ok: true });
  });

  it("missing key: refused and logged, nothing sent or stored, no demo code", async () => {
    db.send = null;
    vi.stubEnv("OTP_PROVIDER", "startmessaging");
    vi.stubEnv("STARTMESSAGING_API_KEY", "");
    const res = await sendRoute(new Request("http://x", { method: "POST", body: JSON.stringify({ mobile: M }) }));
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: { code: "OTP_UNAVAILABLE", message: expect.stringContaining("cannot send codes at the moment"), retry_after: 30 } });
    expect(db.otps).toHaveLength(0);
    expect(logged.join()).toContain("STARTMESSAGING_API_KEY is not set");
  });

  it("demo works as before: no SMS, code on screen", async () => {
    db.send = null;
    vi.stubEnv("OTP_PROVIDER", "demo");
    vi.stubEnv("OTP_DAILY_LIMIT", "1");
    for (const i of [1, 2, 3]) expect(await sendOtp(mobileNo(i), "ip", now)).toMatchObject({ ok: true, demoCode: expect.stringMatching(/^\d{6}$/) });
  });
});

describe("daily total", () => {
  it("stops every number and address at the limit, and frees up after 24 hours", async () => {
    vi.stubEnv("OTP_DAILY_LIMIT", "3");
    for (const i of [1, 2, 3]) expect(await sendOtp(mobileNo(i), `ip${i}`, at(i * 1000))).toMatchObject({ ok: true });
    expect(await sendOtp(mobileNo(4), "ip4", at(5000))).toMatchObject({ ok: false, code: "OTP_UNAVAILABLE" });
    expect(sent).toHaveLength(3);
    expect(logged.join()).toContain("OTP_DAILY_LIMIT reached");
    expect(await sendOtp(mobileNo(4), "ip4", at(24 * 3_600_000 + 1500))).toMatchObject({ ok: true });
  });
  it("a new code to the same number still counts the old one: both were paid", async () => {
    vi.stubEnv("OTP_DAILY_LIMIT", "2");
    await sendOtp(M, "ip", now);
    await sendOtp(M, "ip", at(31_000));
    expect(await sendOtp(M, "ip", at(62_000))).toMatchObject({ code: "OTP_UNAVAILABLE" });
  });
});

describe("Track Order", () => {
  const REF = "APB-270101-0001";
  const order = {
    id: "o1", ref: REF, mobile: M, side: "BUY", status: "DISPATCHED", fulfilment: "COURIER", paymentStatus: "PAID", createdAt: now, paidAt: now, dispatchedAt: now,
    courierName: "BlueDart", courierAwb: "AWB998877", totalInr: 45678, amountPaidInr: 45678, pan: "ABCDE1234F", lines: [{ currency: "USD", forexAmount: 500 }], customerName: "Asha Verma",
    kyc: { status: "REJECTED", fullName: "Asha Verma", rejectionReason: "Passport Z1234567 is not readable", addressLine1: "12 Example Road", city: "Kolkata", state: "West Bengal", pincode: "700028" },
  };
  let ip = 0;
  const call = async (route: (r: Request) => Promise<Response>, body: object) => {
    const r = await route(new Request("http://x", { method: "POST", headers: { "x-forwarded-for": `10.0.0.${++ip}` }, body: JSON.stringify(body) }));
    return { status: r.status, body: await r.json() };
  };
  const proofFor = async (mobile: string) => {
    const s = (await sendOtp(mobile, "ip")) as Row;
    return ((await verifyOtp({ challengeId: s.challengeId, mobile, code: sent.at(-1)!.code })) as Row).proof as string;
  };
  beforeEach(() => void db.orders.push(order));

  it("before the code: the status and nothing else", async () => {
    const r = await call(track, { ref: REF, mobile: M });
    expect(r.status).toBe(200);
    expect(Object.keys(r.body)).toEqual(["order", "can_open"]);
    expect(r.body.can_open).toBe(true);
    expect(Object.keys(r.body.order).sort()).toEqual(["canPay", "hasMessage", "kycRejected", "needsAddress", "needsKyc", "nextStep", "paymentReported", "ref", "timeline"]);
    expect(r.body.order).toMatchObject({ hasMessage: true, needsKyc: true });
    for (const secret of ["Asha", "Example Road", "700028", "Z1234567", "AWB998877", "45678", "45,678", "ABCDE", "9800000001"]) expect(JSON.stringify(r.body)).not.toContain(secret);
  });

  it("TRACK_ORDER_DETAILS=off: the status still shows, but even a right code opens nothing; links already given keep working", async () => {
    const otp = await proofFor(M);
    vi.stubEnv("TRACK_ORDER_DETAILS", "off");
    expect(await call(track, { ref: REF, mobile: M })).toMatchObject({ status: 200, body: { can_open: false, order: { ref: REF } } });
    const real = await call(open, { ref: REF, mobile: M, otp });
    expect(real).toMatchObject({ status: 403, body: { error: { code: "TRACK_STATUS_ONLY" } } });
    expect(real.body.token).toBeUndefined();
    expect(await call(open, { ref: "APB-270101-0002", mobile: M, otp })).toEqual(real);
    expect((await loadOrderForCustomer(REF, orderToken(REF, M)))?.order.ref).toBe(REF);
  });
  it("TRACK_ORDER_DETAILS is on unless switched off", () => {
    expect([undefined, "", "on", "off", "OFF", "false"].map((v) => trackOpensOrders(v))).toEqual([true, true, true, false, false, false]);
  });

  it("a code to the order's number gives the key once", async () => {
    const otp = await proofFor(M);
    const r = await call(open, { ref: REF, mobile: M, otp });
    expect(r.status).toBe(200);
    expect(verifyOrderToken(REF, M, r.body.token)).toBe(true);
    expect(db.audits).toMatchObject([{ action: "order.opened_by_otp", entityId: "o1" }]);
    expect(await call(open, { ref: REF, mobile: M, otp })).toMatchObject({ status: 403, body: { error: { code: "OTP_USED" } } });
  });

  it("without a code, or with one for another number, the answer is the same whether the order exists or not", async () => {
    const other = mobileNo(2);
    const mine = await proofFor(other);
    for (const otp of ["no-proof-at-all", mine]) {
      const real = await call(open, { ref: REF, mobile: M, otp });
      expect(real.status).toBe(403);
      expect(await call(open, { ref: "APB-270101-0002", mobile: M, otp })).toEqual(real);
    }
    // my own number is verified, but this is not my order
    const real = await call(open, { ref: REF, mobile: other, otp: mine });
    expect(real.status).toBe(404);
    expect(await call(open, { ref: "APB-270101-0002", mobile: other, otp: mine })).toEqual(real);
  });
});
