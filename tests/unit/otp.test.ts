import { describe, expect, it } from "vitest";
import { COMPLIANCE } from "@/config/compliance";
import { codeForScreen, DemoOtpProvider, otpProvider, type OtpProvider } from "@/lib/otpProvider";
import { checkCode, checkConsume, checkSend, hashCode, makeProof, readProof, type ChallengeState } from "@/lib/otpRules";

const now = new Date("2026-11-15T06:00:00Z");
const at = (ms: number) => new Date(now.getTime() + ms);
const MOBILE = "+919811112222";
const OTHER = "+919833334444";
const MIN = 60_000;

const challenge = (o: Partial<ChallengeState> = {}): ChallengeState => ({
  id: "challenge-1",
  mobile: MOBILE,
  codeHash: hashCode("challenge-1", MOBILE, "123456"),
  attempts: 0,
  expiresAt: at(5 * MIN),
  verifiedAt: null,
  consumedAt: null,
  ...o,
});
const enter = (code: string, mobile = MOBILE) => ({ code, mobile });

describe("checkCode", () => {
  it("accepts the right code in time", () => {
    expect(checkCode(challenge(), enter("123456"), now)).toEqual({ ok: true });
  });
  it("stores a hash that depends on the challenge and the mobile, not the code itself", () => {
    expect(challenge().codeHash).not.toContain("123456");
    expect(hashCode("challenge-2", MOBILE, "123456")).not.toBe(challenge().codeHash);
    expect(hashCode("challenge-1", OTHER, "123456")).not.toBe(challenge().codeHash);
  });
  it("expires at 5 minutes, even for the right code", () => {
    expect(COMPLIANCE.otp.ttlMs).toBe(5 * MIN);
    expect(checkCode(challenge(), enter("123456"), at(5 * MIN - 1))).toEqual({ ok: true });
    expect(checkCode(challenge(), enter("123456"), at(5 * MIN))).toMatchObject({ ok: false, code: "OTP_EXPIRED" });
  });
  it("counts wrong codes and locks after five, even for the right code", () => {
    expect(checkCode(challenge(), enter("000000"), now)).toMatchObject({ code: "OTP_WRONG", countAttempt: true, message: expect.stringContaining("4 attempts left") });
    expect(checkCode(challenge({ attempts: 3 }), enter("000000"), now)).toMatchObject({ code: "OTP_WRONG", message: expect.stringContaining("1 attempt left") });
    expect(checkCode(challenge({ attempts: 4 }), enter("000000"), now)).toMatchObject({ code: "OTP_LOCKED", countAttempt: true });
    expect(checkCode(challenge({ attempts: 4 }), enter("123456"), now)).toEqual({ ok: true });
    expect(checkCode(challenge({ attempts: 5 }), enter("123456"), now)).toMatchObject({ ok: false, code: "OTP_LOCKED" });
  });
  it("refuses another mobile, an unknown challenge and a code that was already used", () => {
    expect(checkCode(challenge(), enter("123456", OTHER), now)).toMatchObject({ ok: false });
    expect(checkCode(null, enter("123456"), now)).toMatchObject({ ok: false });
    expect(checkCode(challenge({ verifiedAt: now }), enter("123456"), now)).toMatchObject({ ok: false, code: "OTP_USED" });
  });
});

describe("placing the order", () => {
  const verified = (o: Partial<ChallengeState> = {}) => challenge({ verifiedAt: now, ...o });

  it("accepts a recent verification for the same mobile once", () => {
    expect(checkConsume(verified(), MOBILE, at(10 * MIN))).toEqual({ ok: true });
    expect(checkConsume(verified({ consumedAt: now }), MOBILE, at(MIN))).toMatchObject({ ok: false, code: "OTP_USED" });
  });
  it("refuses a missing, unverified, old or other-mobile verification", () => {
    expect(checkConsume(null, MOBILE, now)).toMatchObject({ code: "OTP_REQUIRED" });
    expect(checkConsume(challenge(), MOBILE, now)).toMatchObject({ code: "OTP_REQUIRED" });
    expect(checkConsume(verified(), OTHER, now)).toMatchObject({ code: "OTP_REQUIRED" });
    expect(checkConsume(verified(), MOBILE, at(COMPLIANCE.otp.verifiedWindowMs + 1))).toMatchObject({ code: "OTP_EXPIRED" });
  });
  it("proof: only a genuine one for the same mobile is read", () => {
    const proof = makeProof("challenge-1", MOBILE);
    expect(readProof(proof, MOBILE)).toBe("challenge-1");
    expect(readProof(proof, OTHER)).toBeNull();
    for (const bad of [null, "", "challenge-1", "challenge-1.", `${proof}x`, `${proof}.x`, proof.replace("challenge-1", "challenge-2")]) expect(readProof(bad, MOBILE)).toBeNull();
  });
});

describe("checkSend", () => {
  const sent = (agoMs: number, verified = false) => ({ createdAt: at(-agoMs), verifiedAt: verified ? now : null });

  it("allows the first code and makes the next one wait 30 seconds", () => {
    expect(checkSend({ forMobile: [], forIp: [] }, now)).toEqual({ ok: true });
    expect(checkSend({ forMobile: [sent(10_000)], forIp: [] }, now)).toMatchObject({ code: "OTP_WAIT", retryAfterSec: 20 });
    expect(checkSend({ forMobile: [sent(30_000)], forIp: [] }, now)).toEqual({ ok: true });
  });
  it("does not wait after a successful verification (second order straight away)", () => {
    expect(checkSend({ forMobile: [sent(10_000, true)], forIp: [] }, now)).toEqual({ ok: true });
  });
  it("a code that never went out costs none of the five, but the short wait still applies", () => {
    const failed = (agoMs: number) => ({ ...sent(agoMs), failed: true });
    expect(checkSend({ forMobile: Array.from({ length: 8 }, (_, i) => failed((i + 1) * MIN)), forIp: [] }, now)).toEqual({ ok: true });
    expect(checkSend({ forMobile: [failed(5_000)], forIp: [] }, now)).toMatchObject({ code: "OTP_WAIT" });
    expect(checkSend({ forMobile: [], forIp: Array.from({ length: 20 }, () => failed(MIN)) }, now)).toMatchObject({ code: "OTP_LIMIT" });
  });
  it("caps codes per mobile and per IP, and says when to come back", () => {
    const mins = (n: number) => Array.from({ length: n }, (_, i) => sent((i + 1) * MIN, true));
    expect(checkSend({ forMobile: mins(4), forIp: mins(19) }, now)).toEqual({ ok: true });
    expect(checkSend({ forMobile: mins(5), forIp: [] }, now)).toMatchObject({ code: "OTP_LIMIT", retryAfterSec: 55 * 60 });
    expect(checkSend({ forMobile: [], forIp: mins(20) }, now)).toMatchObject({ code: "OTP_LIMIT", retryAfterSec: 40 * 60 });
  });
});

describe("provider", () => {
  it("defaults to demo and refuses unknown names instead of falling back to it", () => {
    for (const name of [undefined, "", "demo"]) expect(otpProvider(name).name).toBe("demo");
    for (const name of ["sms", "Demo", "mock"]) expect(() => otpProvider(name)).toThrow();
  });
  it("only the demo provider reveals the code, even if another one calls itself demo", () => {
    const sms: OtpProvider = { name: "demo", paid: true, send: async () => "SENT" };
    expect(codeForScreen(new DemoOtpProvider(), "123456")).toBe("123456");
    expect(codeForScreen(sms, "123456")).toBeUndefined();
  });
});
