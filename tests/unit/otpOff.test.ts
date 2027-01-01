import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** Codes switched off: orders without one, the bot check at the order, and everything that needs a proven number closed. */
type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const h = vi.hoisted(() => ({ orders: [] as Row[], stored: [] as string[], asked: [] as string[], onNumber: 0, fromAddress: 0, limits: [] as Row[], verified: true }));
vi.mock("@/lib/documentImage", () => ({ finishDocumentImage: async (data: Buffer) => ({ data, mime: "image/webp", ext: "webp" }) }));
vi.mock("@/lib/storage", async (o) => ({ ...(await o<typeof import("@/lib/storage")>()), storage: () => ({ put: async () => (h.stored.push("x"), { key: "k", size: 1, sha256: "" }) }) }));
vi.mock("@/lib/audit", () => ({ audit: async () => {} }));
vi.mock("@/lib/orderRef", () => ({ nextOrderRef: async () => "APB-270101-0001" }));
vi.mock("@/lib/quoteService", () => ({
  aggregatePriorBuyInr: async () => 0,
  buildQuote: async () => (h.asked.push("quote"), { quote: { grossInr: 1000, serviceChargeInr: 0, gstTaxableValueInr: 0, gstInr: 0, tcsInr: 0, totalInr: 1000, usdEquivalent: 10, lines: [{ currency: "USD", forexAmount: 10, rate: 100, inrAmount: 1000 }] }, compliance: { results: [] }, settings: { highValueThresholdInr: 1e9 } }),
}));
vi.mock("@/lib/db", () => {
  const tx = {
    $executeRaw: async () => 1,
    order: {
      count: async ({ where }: Row) => (where.mobile ? (h.limits.push(where), h.onNumber) : 0),
      create: async ({ data }: Row) => (h.orders.push(data), { ...data, id: "o1" }),
      findUnique: async () => (h.asked.push("order"), { id: "o1", ref: "APB-270101-0001", mobile: "+919811100001", kyc: null }),
    },
    orderEvent: { count: async ({ where }: Row) => (h.limits.push(where), h.fromAddress), findFirst: async () => (h.verified ? { id: "e" } : null) },
    kycRecord: { findFirst: async () => (h.asked.push("saved details"), { id: "k", fullName: "Asha Verma", pan: "ABCDE1234F", submittedAt: new Date(), documents: [], order: { ref: "APB-1" } }) },
    otpChallenge: { findUnique: async () => (h.asked.push("code"), null) },
  };
  return { prisma: { ...tx, $transaction: (f: (t: typeof tx) => unknown) => f(tx) }, num: Number };
});

const { POST: place } = await import("@/app/api/orders/route");
const { POST: send } = await import("@/app/api/otp/send/route");
const { POST: verify } = await import("@/app/api/otp/verify/route");
const { POST: unlock } = await import("@/app/api/saved-details/route");
const { POST: openOrder } = await import("@/app/api/track/open/route");
const { otpOn, otpProviderName } = await import("@/lib/otpEnv");
const { otpProvider } = await import("@/lib/otpProvider");
const { assertOtpVerified, consumeOtp } = await import("@/lib/otp");
const { makeProof } = await import("@/lib/otpRules");
const { loadSaved, savedDetailsEnabled, savedForPayment, savedForSubmit } = await import("@/lib/savedDetails");
const { trackOpensOrders } = await import("@/lib/trackSetting");

const M = "+919811100001";
const TOKEN = "0.token-for-tests";
const good = { success: true, hostname: "shop.example", action: "place-order" };
let cloudflare: Row[];
let ip = 0;
const answer = (a: Row | Error) =>
  vi.stubGlobal("fetch", async (_: string, init: { body: string }) => {
    cloudflare.push(JSON.parse(init.body));
    if (a instanceof Error) throw a;
    return Response.json(a);
  });
const keys = (on: boolean) => {
  vi.stubEnv("NEXT_PUBLIC_TURNSTILE_SITE_KEY", on ? "0x4AAAsite" : "");
  vi.stubEnv("TURNSTILE_SECRET_KEY", on ? "0x4AAAsecret" : "");
};
/** The live site as it is set up today. */
const live = () => {
  vi.stubEnv("VERCEL_ENV", "production");
  vi.stubEnv("OTP_PROVIDER", "demo");
  vi.stubEnv("SAVED_DETAILS", "on");
  vi.stubEnv("TRACK_ORDER_DETAILS", "on");
};
const order = async (extra: Record<string, string | Blob> = {}, from = `10.7.0.${++ip}`) => {
  const f = new FormData();
  f.set("mode", "SKIP");
  f.set("draft", JSON.stringify({ side: "BUY", purpose: "LEISURE", destination_country: "US", mobile: M, fulfilment: "COURIER", lines: [{ currency: "USD", forex_amount: 10 }] }));
  f.set("kyc", JSON.stringify({ destination_country: "US", pan: "ABCDE1234F" }));
  for (const [k, v] of Object.entries(extra)) f.set(k, v);
  const r = await place(new Request("http://x/api/orders", { method: "POST", headers: { host: "shop.example", "x-forwarded-for": from }, body: f }));
  return { status: r.status, body: await r.json() };
};
const post = async (route: (r: Request) => Promise<Response>, body: Row) => {
  const r = await route(new Request("http://x", { method: "POST", headers: { "x-forwarded-for": `10.6.0.${++ip}` }, body: JSON.stringify(body) }));
  return { status: r.status, code: (await r.json()).error?.code };
};
const nothingHappened = () => expect([h.orders, h.stored, h.asked]).toEqual([[], [], []]);

beforeEach(() => {
  Object.assign(h, { orders: [], stored: [], asked: [], onNumber: 0, fromAddress: 0, limits: [], verified: true });
  cloudflare = [];
  for (const m of ["error", "warn"] as const) vi.spyOn(console, m).mockImplementation(() => {});
  live();
  keys(false);
  answer(good);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("when codes are off", () => {
  const site = { NODE_ENV: "production", NEXT_PUBLIC_SITE_URL: "https://shop.example" };
  it.each([
    ["live, demo", { VERCEL_ENV: "production", OTP_PROVIDER: "demo" }, "off"],
    ["live, not set", { VERCEL_ENV: "production" }, "off"],
    ["live, off", { VERCEL_ENV: "production", OTP_PROVIDER: "off" }, "off"],
    ["live, real SMS", { VERCEL_ENV: "production", OTP_PROVIDER: "startmessaging" }, "startmessaging"],
    ["a preview uses the live database", { VERCEL_ENV: "preview", OTP_PROVIDER: "demo" }, "off"],
    ["VERCEL_ENV is not passed on", { ...site, OTP_PROVIDER: "demo" }, "off"],
    ["local", { OTP_PROVIDER: "demo" }, "demo"],
    ["local, not set", {}, "demo"],
    ["local, off", { OTP_PROVIDER: "off" }, "off"],
    ["vercel dev", { VERCEL_ENV: "development" }, "demo"],
    ["local production build", { ...site, NEXT_PUBLIC_SITE_URL: "http://localhost:3000" }, "demo"],
    ["next dev with the public address", { ...site, NODE_ENV: "development" }, "demo"],
  ])("%s -> %s", (_n, env, name) => {
    expect(otpProviderName(env)).toBe(name);
    expect(otpOn(env)).toBe(name !== "off");
  });
  it("an unknown name is still an error on the live site", () => expect(() => otpProviderName({ VERCEL_ENV: "production", OTP_PROVIDER: "sms" })).toThrow(/does not exist/));
  it("no code can be made, asked for or entered, and an older proof is worth nothing", async () => {
    expect(() => otpProvider()).toThrow(/switched off/);
    expect(await post(send, { mobile: M })).toEqual({ status: 403, code: "OTP_OFF" });
    expect(await post(verify, { challenge_id: "challenge-0001", mobile: M, code: "123456" })).toEqual({ status: 403, code: "OTP_OFF" });
    const proof = makeProof("challenge-0001", M);
    await expect(assertOtpVerified(proof, M)).rejects.toMatchObject({ code: "OTP_OFF" });
    await expect(consumeOtp({} as never, proof, M)).rejects.toMatchObject({ code: "OTP_OFF" });
    nothingHappened();
  });
});

describe("what needs a proven number is closed, whatever its own switch says", () => {
  const proof = makeProof("challenge-0001", M);
  const saved = () => {
    const f = new FormData();
    f.set("saved", JSON.stringify({ version: "v", reuse: [] }));
    return f;
  };
  it("saved details: at checkout, in a late KYC and on the payment page", async () => {
    expect(savedDetailsEnabled()).toBe(false);
    expect(await post(unlock, { mobile: M, otp: proof })).toEqual({ status: 404, code: "NOT_FOUND" });
    await expect(savedForSubmit(saved(), M, "o1")).rejects.toMatchObject({ code: "SAVED_CHANGED" });
    expect(await savedForPayment({ id: "o1", mobile: M, kyc: null })).toBeNull();
    expect(await loadSaved(M)).toBeNull();
    nothingHappened();
  });
  it("Track Order opens nothing", async () => {
    expect(trackOpensOrders()).toBe(false);
    expect(await post(openOrder, { ref: "APB-270101-0001", mobile: M, otp: proof })).toEqual({ status: 403, code: "TRACK_STATUS_ONLY" });
    nothingHappened();
  });
  it("an order that claims saved details is refused", async () => {
    expect(await order({ mode: "FULL", saved: JSON.stringify({ version: "v", reuse: [] }) })).toMatchObject({ status: 409, body: { error: { code: "SAVED_CHANGED" } } });
    nothingHappened();
  });
  it("with real SMS they follow their own switches again", async () => {
    vi.stubEnv("OTP_PROVIDER", "startmessaging");
    expect([savedDetailsEnabled(), trackOpensOrders(), !!(await savedForPayment({ id: "o1", mobile: M, kyc: null }))]).toEqual([true, true, true]);
    vi.stubEnv("SAVED_DETAILS", "off");
    vi.stubEnv("TRACK_ORDER_DETAILS", "off");
    expect([savedDetailsEnabled(), trackOpensOrders(), await savedForPayment({ id: "o1", mobile: M, kyc: null })]).toEqual([false, false, null]);
  });
});

describe("placing an order", () => {
  const types = () => h.orders[0].events.create.map((e: Row) => e.type);
  it("codes off, no keys: placed at once, and the history says that the number was not verified", async () => {
    expect((await order()).status).toBe(201);
    expect(types()).toEqual(["order.created", "mobile.not_verified", "kyc.pan_added"]);
    expect(h.asked).toEqual(["quote"]);
    expect(cloudflare).toEqual([]);
  });
  it("codes off, keys set: the token is confirmed once, then the order is placed", async () => {
    keys(true);
    expect((await order({ turnstile_token: TOKEN })).status).toBe(201);
    expect(cloudflare).toEqual([{ secret: "0x4AAAsecret", response: TOKEN, idempotency_key: expect.any(String) }]);
    expect(h.orders).toHaveLength(1);
  });
  it.each([
    ["no token", {}, good, "OTP_CHECK_REQUIRED", 0],
    ["a file as the token", { turnstile_token: new Blob(["x"]) }, good, "OTP_CHECK_REQUIRED", 0],
    ["not passed", { turnstile_token: TOKEN }, { success: false, "error-codes": ["invalid-input-response"] }, "OTP_CHECK_FAILED", 1],
    ["used before or too old", { turnstile_token: TOKEN }, { success: false, "error-codes": ["timeout-or-duplicate"] }, "OTP_CHECK_EXPIRED", 1],
    ["solved for a code", { turnstile_token: TOKEN }, { ...good, action: "order-otp" }, "OTP_CHECK_FAILED", 1],
    ["solved on another site", { turnstile_token: TOKEN }, { ...good, hostname: "evil.example" }, "OTP_CHECK_FAILED", 1],
    ["wrong secret key", { turnstile_token: TOKEN }, { success: false, "error-codes": ["invalid-input-secret"] }, "OTP_UNAVAILABLE", 1],
  ])("%s: refused before anything is read, stored or created, and the message is about the order", async (_n, extra, a, code, asked) => {
    keys(true);
    answer(a);
    for (const mode of ["SKIP", "FULL"]) {
      cloudflare = [];
      const r = await order({ ...(extra as Record<string, string>), mode, doc_PASSPORT_FRONT: new File(["RIFF0000WEBP"], "a.webp", { type: "image/webp" }), otp: "claimed", otp_on: "false" });
      expect(r.body.error.code).toBe(code);
      expect(r.status).toBe(code === "OTP_UNAVAILABLE" ? 503 : 403);
      expect(r.body.error.message).toMatch(/order/);
      expect(r.body.error.message).not.toMatch(/code|turnstile|secret/i);
      expect(cloudflare).toHaveLength(asked);
    }
    expect(h.limits).toEqual([]);
    nothingHappened();
  });
  it("Cloudflare cannot be reached: a request with a token is let through, one without is not", async () => {
    keys(true);
    answer(new TypeError("fetch failed"));
    expect((await order({ turnstile_token: TOKEN })).status).toBe(201);
    expect((await order()).status).toBe(403);
    expect(h.orders).toHaveLength(1);
  });
  it("codes on: the proof is required as before, with or without keys, and no token can replace it", async () => {
    vi.stubEnv("OTP_PROVIDER", "startmessaging");
    for (const k of [false, true]) {
      keys(k);
      expect(await order({ turnstile_token: TOKEN })).toMatchObject({ status: 403, body: { error: { code: "OTP_REQUIRED" } } });
    }
    expect([cloudflare, h.orders]).toEqual([[], []]);
  });
});

describe("a PAN with every order", () => {
  const draft = (side: string, fulfilment: string) => JSON.stringify({ side, purpose: "LEISURE", destination_country: "US", mobile: M, fulfilment, lines: [{ currency: "USD", forex_amount: 10 }] });
  const all = ["SKIP", "FULL"].flatMap((mode) => [["BUY", "COURIER"], ["BUY", "STORE_PICKUP"], ["SELL", "STORE_PICKUP"]].flatMap(([side, f]) => ["Resident Indian", "NRI / PIO / OCI", "Foreign national"].map((r) => [mode, side, f, r])));
  it.each(all)("%s %s %s %s: without one nothing is stored, and the store's phone is given", async (mode, side, fulfilment, residential_status) => {
    for (const pan of [undefined, "", "ABCDE12345"]) {
      const r = await order({ mode, draft: draft(side, fulfilment), kyc: JSON.stringify({ destination_country: "US", residential_status, pan }), doc_PASSPORT_FRONT: new File(["RIFF0000WEBP"], "a.webp", { type: "image/webp" }) });
      expect(r.status).toBe(400);
      expect(JSON.stringify(r.body)).toMatch(/PAN/);
      if (!pan) expect(r.body.error).toMatchObject({ message: expect.stringContaining("+91"), fields: { pan: expect.stringMatching(/Enter your PAN/) } });
      expect([h.orders, h.stored]).toEqual([[], []]);
    }
  });
  it("skipped: kept in capitals on the order and its KYC, noted without the number, and never sent back", async () => {
    const r = await order({ kyc: JSON.stringify({ destination_country: "US", pan: " abcde1234f " }) });
    expect(r.status).toBe(201);
    expect(h.orders[0]).toMatchObject({ pan: "ABCDE1234F", kyc: { create: { pan: "ABCDE1234F" } } });
    const note = h.orders[0].events.create.at(-1);
    expect(note).toMatchObject({ type: "kyc.pan_added", meta: { withOrder: true } });
    expect(JSON.stringify([note, r.body])).not.toMatch(/ABCDE1234F/i);
  });
});

describe("limits", () => {
  it("orders on one number and from one address are counted over an hour, the address only as a hash", async () => {
    await order({}, "203.0.113.9");
    expect(h.limits).toEqual([
      { mobile: M, createdAt: { gt: expect.any(Date) } },
      { type: "order.created", order: { createdAt: { gt: expect.any(Date) } }, meta: { path: ["from"], equals: expect.any(String) } },
    ]);
    const { from } = h.orders[0].events.create[0].meta;
    expect(from).toBe(h.limits[1].meta.equals);
    expect(JSON.stringify(h.orders[0])).not.toContain("203.0.113.9");
  });
  it("the last one allowed goes through, the next one is refused before anything is stored", async () => {
    Object.assign(h, { onNumber: 4, fromAddress: 29 });
    expect((await order()).status).toBe(201);
    for (const [full, text] of [[{ onNumber: 5, fromAddress: 0 }, /with this mobile number/], [{ onNumber: 0, fromAddress: 30 }, /from this network/]] as const) {
      Object.assign(h, { orders: [], asked: [] }, full);
      expect(await order()).toMatchObject({ status: 429, body: { error: { code: "RATE_LIMITED", message: expect.stringMatching(text) } } });
      nothingHappened();
    }
  });
  it("one address may try 30 times in ten minutes, and other addresses are not affected", async () => {
    keys(true);
    const got: number[] = [];
    for (let i = 0; i < 31; i++) got.push((await order({}, "203.0.113.50")).status);
    expect([got.filter((s) => s === 403).length, got[30]]).toEqual([30, 429]);
    expect((await order({}, "203.0.113.51")).status).toBe(403);
  });
});
