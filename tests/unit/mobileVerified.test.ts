import { afterEach, describe, expect, it, vi } from "vitest";
import { mobileEvent, verifiedEvent } from "@/lib/mobileVerified";

afterEach(() => void vi.unstubAllEnvs());
const under = <T>(provider: string, f: () => T, live = false): T => {
  vi.stubEnv("OTP_PROVIDER", provider);
  vi.stubEnv("VERCEL_ENV", live ? "production" : "");
  return f();
};
/** Does this event count as proof under the provider in use now? The same filter goes to the database. */
const counts = (e: { type: string; message: string }) => {
  const w = verifiedEvent() as { type: string; message?: { not: string } };
  return e.type === w.type && e.message !== w.message?.not;
};

describe("what the order says about its mobile number", () => {
  it("staff can tell no code, a demo code and a real SMS apart", () => {
    expect(under("demo", mobileEvent)).toEqual({ type: "mobile.verified", message: "Mobile number verified (demo code, no SMS)" });
    expect(under("startmessaging", mobileEvent)).toEqual({ type: "mobile.verified", message: "Mobile number verified by OTP" });
    for (const e of [under("off", mobileEvent), under("demo", mobileEvent, true), under("", mobileEvent, true)])
      expect(e).toEqual({ type: "mobile.not_verified", message: expect.stringMatching(/^Mobile number not verified/) });
  });
  it("only a real SMS counts as proof, whenever it was sent; a demo code only in demo mode; no code never", () => {
    const [none, demo, sms] = [under("off", mobileEvent), under("demo", mobileEvent), under("startmessaging", mobileEvent)];
    expect(under("startmessaging", () => [none, demo, sms].map(counts))).toEqual([false, false, true]);
    expect(under("off", () => [none, demo, sms].map(counts))).toEqual([false, false, true]);
    expect(under("demo", () => [none, demo, sms].map(counts))).toEqual([false, true, true]);
  });
});
