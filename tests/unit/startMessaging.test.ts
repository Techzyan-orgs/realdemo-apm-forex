import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { checkOtpEnv, otpDailyLimit } from "@/lib/otpEnv";
import { codeForScreen, OtpSendError, otpProvider, StartMessagingOtpProvider } from "@/lib/otpProvider";
import { FAKE_KEY, startFake, type Scenario } from "../fakeStartMessaging";

const MESSAGE = { id: "11111111-2222-4333-8444-555555555555", mobile: "+919811112222", code: "048213", ttlMinutes: 5 };
let fake: Awaited<ReturnType<typeof startFake>>;
let logged: string[];

beforeEach(async () => {
  fake = await startFake({ hangMs: 400 });
  logged = [];
  for (const m of ["error", "warn", "log", "info"] as const) vi.spyOn(console, m).mockImplementation((...a) => void logged.push(a.join(" ")));
});
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await fake.close();
});

const provider = (o: { key?: string; url?: string } = {}) => new StartMessagingOtpProvider(o.key ?? FAKE_KEY, { url: o.url ?? fake.url, timeoutMs: 120, retryDelayMs: 5, attempts: 3 });
const failure = async (s: Scenario, p = provider()) => {
  fake.set(s);
  const e = await p.send(MESSAGE).then(() => null, (e: unknown) => e);
  expect(e).toBeInstanceOf(OtpSendError);
  return e as OtpSendError;
};
/** No code, number or key in an error or the log. */
const leaks = (text: string) => [MESSAGE.code, MESSAGE.mobile, "9811112222", FAKE_KEY].filter((x) => text.includes(x));

describe("StartMessaging: what is sent", () => {
  it("our own code, with the key and one idempotency key per code", async () => {
    expect(await provider().send(MESSAGE)).toBe("SENT");
    expect(fake.calls).toEqual([{ key: FAKE_KEY, idempotencyKey: MESSAGE.id, body: { phoneNumber: MESSAGE.mobile, variables: { otp: MESSAGE.code } } }]);
    expect(fake.sms).toEqual([{ to: MESSAGE.mobile, code: MESSAGE.code }]);
  });
  it("never shows the code in the browser", () => expect(codeForScreen(provider(), MESSAGE.code)).toBeUndefined());
});

describe("StartMessaging: refused, so nothing was sent", () => {
  it.each<[Scenario, OtpSendError["kind"], RegExp]>([
    ["forbidden", "UNAVAILABLE", /403 FORBIDDEN.*not approved/],
    ["balance", "UNAVAILABLE", /INSUFFICIENT_BALANCE.*wallet is empty/],
    ["invalid", "NUMBER", /VALIDATION_ERROR/],
    ["number_limit", "BUSY", /400 RATE_LIMIT_EXCEEDED/],
    ["busy", "BUSY", /429 RATE_LIMIT_EXCEEDED/],
    ["failed", "FAILED", /OTP_SEND_FAILED/],
  ])("%s -> %s, asked once", async (scenario, kind, log) => {
    const e = await failure(scenario);
    expect(e.kind).toBe(kind);
    expect(e.message).toMatch(log);
    expect(leaks(e.message)).toEqual([]);
    expect(fake.calls).toHaveLength(1);
    expect(fake.sms).toHaveLength(0);
  });
  it("says when to come back after a limit", async () => {
    expect((await failure("number_limit")).retryAfterSec).toBe(300);
    expect((await failure("busy")).retryAfterSec).toBe(45);
  });
  it("wrong key: our problem, not the customer's", async () => {
    const e = await failure("ok", provider({ key: "sm_wrong" }));
    expect(e).toMatchObject({ kind: "UNAVAILABLE", message: expect.stringContaining("STARTMESSAGING_API_KEY is wrong") });
    expect(e.message).not.toContain("sm_wrong");
  });
  it("their server is down: tried three times, then a clear failure", async () => {
    expect((await failure("down")).kind).toBe("FAILED");
    expect(fake.calls).toHaveLength(3);
  });
  it("their server cannot be reached at all", async () => {
    const gone = await startFake();
    await gone.close();
    const e = await failure("ok", provider({ url: gone.url }));
    expect(e).toMatchObject({ kind: "FAILED", message: "server not reached" });
  });
});

describe("StartMessaging: a timeout never sends two messages", () => {
  const oneSmsOneKey = () => {
    expect(fake.sms).toHaveLength(1);
    expect(new Set(fake.calls.map((c) => c.idempotencyKey))).toEqual(new Set([MESSAGE.id]));
    expect(new Set(fake.calls.map((c) => JSON.stringify(c.body))).size).toBe(1);
  };
  it("the first answer is late: asked again with the same key", async () => {
    fake.set("slow_once");
    expect(await provider().send(MESSAGE)).toBe("SENT");
    expect(fake.calls).toHaveLength(2);
    oneSmsOneKey();
  });
  it("still running: waits and asks again", async () => {
    fake.set("in_progress_once");
    expect(await provider().send(MESSAGE)).toBe("SENT");
    oneSmsOneKey();
  });
  it.each<Scenario>(["garbage", "limit_after_timeout"])("%s: the code may be on its way, so it is kept", async (s) => {
    fake.set(s);
    expect(await provider().send(MESSAGE)).toBe("UNSURE");
    oneSmsOneKey();
    expect(leaks(logged.join("\n"))).toEqual([]);
  });
  it("no answer at all, then their server is gone: unsure, not failed", async () => {
    const real = globalThis.fetch;
    let n = 0;
    vi.stubGlobal("fetch", async (...a: Parameters<typeof fetch>) => {
      if (n++) throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } });
      fake.set("slow_once");
      return real(...a);
    });
    try {
      expect(await provider().send(MESSAGE)).toBe("UNSURE");
      expect(fake.sms).toHaveLength(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("settings", () => {
  const env = { OTP_PROVIDER: "startmessaging", STARTMESSAGING_API_KEY: "k" };
  it("a missing key fails with the name of the setting, and never becomes demo mode", () => {
    for (const key of [undefined, "", "  "]) expect(() => checkOtpEnv({ ...env, STARTMESSAGING_API_KEY: key })).toThrow(/STARTMESSAGING_API_KEY is not set/);
    vi.stubEnv("STARTMESSAGING_API_KEY", "");
    expect(() => otpProvider("startmessaging")).toThrow(/STARTMESSAGING_API_KEY is not set/);
    vi.stubEnv("STARTMESSAGING_API_KEY", "k");
    expect(otpProvider("startmessaging")).toBeInstanceOf(StartMessagingOtpProvider);
  });
  it("an unknown provider fails; demo needs no other setting", () => {
    expect(() => checkOtpEnv({ OTP_PROVIDER: "StartMessaging" })).toThrow(/demo, startmessaging/);
    expect(() => checkOtpEnv({})).not.toThrow();
    expect(() => checkOtpEnv({ OTP_PROVIDER: "demo" })).not.toThrow();
  });
  it("daily limit: 500 unless set, and nonsense is refused rather than read as no limit", () => {
    expect([otpDailyLimit({}), otpDailyLimit({ OTP_DAILY_LIMIT: "" }), otpDailyLimit({ OTP_DAILY_LIMIT: "50" })]).toEqual([500, 500, 50]);
    for (const bad of ["0", "-1", "many", "1.5", "Infinity"]) expect(() => checkOtpEnv({ ...env, OTP_DAILY_LIMIT: bad })).toThrow(/OTP_DAILY_LIMIT/);
  });
  it("the address of the fake server is ignored in production", async () => {
    vi.stubEnv("STARTMESSAGING_API_URL", fake.url);
    vi.stubEnv("NODE_ENV", "production");
    const urls: string[] = [];
    vi.stubGlobal("fetch", async (u: string) => (urls.push(u), new Response('{"success":true}', { status: 201 })));
    try {
      await new StartMessagingOtpProvider("k").send(MESSAGE);
      expect(urls).toEqual(["https://api.startmessaging.com/otp/send"]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
