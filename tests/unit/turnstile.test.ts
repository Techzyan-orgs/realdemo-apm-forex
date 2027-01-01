import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** The bot check before a code is sent at checkout: what Cloudflare says, and who may do without it. */
type Row = Record<string, unknown>;
const h = vi.hoisted(() => ({ orders: [] as { ref: string; mobile: string }[], sent: [] as string[] }));
vi.mock("@/lib/db", () => ({ prisma: { order: { findUnique: async ({ where }: { where: { ref: string } }) => h.orders.find((o) => o.ref === where.ref) ?? null } }, num: Number }));
vi.mock("@/lib/otp", () => ({ sendOtp: async (mobile: string) => (h.sent.push(mobile), { ok: true, challengeId: "c1", expiresInSec: 300, resendInSec: 30 }) }));

const { POST } = await import("@/app/api/otp/send/route");
const { turnstileKeys } = await import("@/lib/turnstileEnv");
const { checkTurnstile } = await import("@/lib/turnstile");

const SECRET = "0x4AAAsecret-for-tests";
const TOKEN = "0.token-for-tests";
const M = "+919811100001";
const good = { success: true, "error-codes": [], hostname: "shop.example", action: "order-otp" };
const no = (...codes: string[]) => ({ success: false, "error-codes": codes });
let asked: { url: string; body: Row }[];
let logged: string[];
let ip = 0;

/** Cloudflare's answers, one per request; the last one repeats. */
const cloudflare = (...answers: (Row | Error | Response)[]) =>
  vi.stubGlobal("fetch", async (url: string, init: { body: string }) => {
    asked.push({ url, body: JSON.parse(init.body) });
    const a = answers[Math.min(asked.length, answers.length) - 1];
    if (a instanceof Error) throw a;
    return a instanceof Response ? a.clone() : Response.json(a);
  });
const ask = async (body: Row, headers: Record<string, string> = {}) => {
  const r = await POST(new Request("http://x/api/otp/send", { method: "POST", headers: { host: "shop.example", "x-forwarded-for": `10.9.0.${++ip}`, ...headers }, body: JSON.stringify({ mobile: "9811100001", ...body }) }));
  return { status: r.status, body: await r.json() };
};
const code = (r: { body: { error?: { code: string } } }) => r.body.error?.code;

beforeEach(() => {
  Object.assign(h, { orders: [], sent: [] });
  asked = [];
  logged = [];
  for (const m of ["error", "warn", "log"] as const) vi.spyOn(console, m).mockImplementation((...a) => void logged.push(a.join(" ")));
  vi.stubEnv("NEXT_PUBLIC_TURNSTILE_SITE_KEY", "0x4AAAsite");
  vi.stubEnv("TURNSTILE_SECRET_KEY", SECRET);
  cloudflare(good);
});
afterEach(() => {
  const all = logged.join("\n");
  expect(all).not.toContain(SECRET);
  expect(all).not.toContain(TOKEN);
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("asking for a code at checkout", () => {
  it("a confirmed token: the code is sent, after Cloudflare was asked once", async () => {
    expect((await ask({ turnstile_token: TOKEN })).status).toBe(200);
    expect(asked).toEqual([{ url: "https://challenges.cloudflare.com/turnstile/v0/siteverify", body: { secret: SECRET, response: TOKEN, idempotency_key: expect.any(String) } }]);
    expect(h.sent).toEqual([M]);
  });
  it.each([
    ["not passed", no("invalid-input-response"), 403, "OTP_CHECK_FAILED", /did not pass/],
    ["expired or used before", no("timeout-or-duplicate"), 403, "OTP_CHECK_EXPIRED", /has expired/],
    ["no reason", { success: false }, 403, "OTP_CHECK_FAILED", /did not pass/],
    ["solved on another site", { ...good, hostname: "evil.example" }, 403, "OTP_CHECK_FAILED", /did not pass/],
    ["solved for placing an order", { ...good, action: "place-order" }, 403, "OTP_CHECK_FAILED", /did not pass/],
    ["an answer without an action", { success: true, hostname: "shop.example" }, 403, "OTP_CHECK_FAILED", /did not pass/],
  ])("%s: refused with a clear message, nothing is sent", async (_n, answer, status, c, text) => {
    cloudflare(answer);
    const r = await ask({ turnstile_token: TOKEN });
    expect([r.status, code(r)]).toEqual([status, c]);
    expect(r.body.error.message).toMatch(text);
    expect(r.body.error.message).toContain("try again");
    expect(h.sent).toEqual([]);
    expect(asked).toHaveLength(1);
  });
  it("no token: refused without asking Cloudflare; a far too long one as well", async () => {
    for (const t of [undefined, ""]) expect(code(await ask({ turnstile_token: t }))).toBe("OTP_CHECK_REQUIRED");
    expect(code(await ask({ turnstile_token: "x".repeat(3000) }))).toBe("OTP_CHECK_FAILED");
    expect([asked.length, h.sent.length]).toEqual([0, 0]);
  });
  it("the wrong secret key stops the codes and says so in the log, not to the customer", async () => {
    cloudflare(no("invalid-input-secret"));
    const r = await ask({ turnstile_token: TOKEN });
    expect([r.status, code(r)]).toEqual([503, "OTP_UNAVAILABLE"]);
    expect(JSON.stringify(r.body)).not.toMatch(/turnstile|secret/i);
    expect(logged.join()).toContain("TURNSTILE_SECRET_KEY is wrong");
  });
  it("the host is the one the customer used, also behind Vercel, whatever its port or case", async () => {
    expect((await ask({ turnstile_token: TOKEN }, { host: "internal", "x-forwarded-host": "Shop.Example:443" })).status).toBe(200);
  });
});

describe("Cloudflare cannot be reached from the server", () => {
  const quick = { timeoutMs: 50, retryDelayMs: 1 };
  it.each([
    ["no connection", new TypeError("fetch failed")],
    ["no answer in time", Object.assign(new Error("t"), { name: "TimeoutError" })],
    ["503", new Response("busy", { status: 503 })],
    ["too many requests", new Response("{}", { status: 429 })],
    ["internal-error", no("internal-error")],
  ])("%s: tried twice as one question, then let through and logged", async (_n, answer) => {
    cloudflare(answer);
    expect(await checkTurnstile(SECRET, TOKEN, "shop.example", "code", quick)).toEqual({ ok: true, unconfirmed: true });
    expect(asked).toHaveLength(2);
    expect(asked[0].body.idempotency_key).toBe(asked[1].body.idempotency_key);
    expect(logged.join()).toContain("let through without confirmation");
  });
  it("a short problem: the second answer counts", async () => {
    cloudflare(new TypeError("fetch failed"), no("invalid-input-response"));
    expect(await checkTurnstile(SECRET, TOKEN, "shop.example", "code", quick)).toMatchObject({ ok: false, code: "OTP_CHECK_FAILED" });
  });
  it("still no code without a token, and an unreadable refusal is not taken for an outage", async () => {
    cloudflare(new TypeError("fetch failed"));
    expect(await checkTurnstile(SECRET, undefined, "shop.example", "code", quick)).toMatchObject({ code: "OTP_CHECK_REQUIRED" });
    for (const r of [new Response("<html>blocked</html>", { status: 403 }), new Response("{}", { status: 400 })]) {
      cloudflare(r);
      expect(await checkTurnstile(SECRET, TOKEN, "shop.example", "code", quick)).toMatchObject({ code: "OTP_CHECK_FAILED" });
    }
  });
});

describe("pages without the check", () => {
  beforeEach(() => void h.orders.push({ ref: "APB-270101-0001", mobile: M }));
  it("Track Order and late KYC: the order's own number needs no token", async () => {
    expect((await ask({ order_ref: "apb-270101-0001" })).status).toBe(200);
    expect(asked).toHaveLength(0);
    expect(h.sent).toEqual([M]);
  });
  it("a script cannot skip the check: claimed purposes, unknown orders and other numbers get the same refusal", async () => {
    const plain = await ask({});
    for (const claim of [{ purpose: "track" }, { purpose: "kyc", token: "x" }, { order_ref: "APB-270101-0002" }, { order_ref: "" }, { order_ref: "APB-270101-0001", mobile: "9811100002" }]) expect(await ask(claim)).toEqual(plain);
    expect(code(plain)).toBe("OTP_CHECK_REQUIRED");
    expect(h.sent).toEqual([]);
  });
  it("trying order IDs is limited per address", async () => {
    const same = { "x-forwarded-for": "10.8.8.8" };
    const got: (string | undefined)[] = [];
    for (let i = 0; i < 12; i++) got.push(code(await ask({ order_ref: `APB-270101-1${String(i).padStart(3, "0")}` }, same)));
    expect(got.filter((c) => c === "OTP_CHECK_REQUIRED")).toHaveLength(10);
    expect(got.slice(-2)).toEqual(["RATE_LIMITED", "RATE_LIMITED"]);
  });
});

describe("settings", () => {
  const both = { NEXT_PUBLIC_TURNSTILE_SITE_KEY: "0x4site", TURNSTILE_SECRET_KEY: "0x4secret" };
  it("neither key: no check, as before", async () => {
    vi.stubEnv("NEXT_PUBLIC_TURNSTILE_SITE_KEY", "");
    vi.stubEnv("TURNSTILE_SECRET_KEY", " ");
    expect(turnstileKeys()).toBeNull();
    expect((await ask({})).status).toBe(200);
    expect(asked).toHaveLength(0);
  });
  it("only one key, or the same one twice, fails and names the setting, not the value", () => {
    expect(turnstileKeys(both)).toEqual({ siteKey: "0x4site", secret: "0x4secret" });
    const fails = (env: Record<string, string>) => { try { turnstileKeys(env); } catch (e) { return (e as Error).message; } return "passed"; };
    expect(fails({ TURNSTILE_SECRET_KEY: "0x4secret" })).toMatch(/NEXT_PUBLIC_TURNSTILE_SITE_KEY is not set/);
    expect(fails({ NEXT_PUBLIC_TURNSTILE_SITE_KEY: "0x4site" })).toMatch(/TURNSTILE_SECRET_KEY is not set/);
    expect(fails({ ...both, NEXT_PUBLIC_TURNSTILE_SITE_KEY: "0x4secret" })).toMatch(/same value/);
    expect(fails({ TURNSTILE_SECRET_KEY: "0x4secret" })).not.toContain("0x4secret");
  });
  it("Cloudflare's test keys work locally, but not in production", async () => {
    const test = { NEXT_PUBLIC_TURNSTILE_SITE_KEY: "1x00000000000000000000AA", TURNSTILE_SECRET_KEY: "1x0000000000000000000000000000000AA" };
    expect(turnstileKeys(test)).not.toBeNull();
    expect(turnstileKeys({ ...test, VERCEL_ENV: "preview" })).not.toBeNull();
    for (const k of Object.keys(test) as (keyof typeof test)[]) expect(() => turnstileKeys({ ...both, [k]: test[k], VERCEL_ENV: "production" })).toThrow(/test keys/);
    cloudflare({ success: true, hostname: "example.com", "error-codes": [] }); // as documented: no action, their host name
    expect(await checkTurnstile(test.TURNSTILE_SECRET_KEY, TOKEN, "localhost", "code")).toEqual({ ok: true });
  });
});
