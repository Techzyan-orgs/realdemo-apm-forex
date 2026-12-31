import { afterEach, describe, expect, it, vi } from "vitest";
import { verifiedEvent, verifiedMessage } from "@/lib/mobileVerified";

afterEach(() => void vi.unstubAllEnvs());

describe("what the order says about its mobile number", () => {
  it("staff can tell a demo code from a real SMS", () => {
    vi.stubEnv("OTP_PROVIDER", "demo");
    expect(verifiedMessage()).toBe("Mobile number verified (demo code, no SMS)");
    vi.stubEnv("OTP_PROVIDER", "startmessaging");
    expect(verifiedMessage()).toBe("Mobile number verified by OTP");
  });
  it("after the switch to real SMS, an order placed with a demo code is no proof of the number", () => {
    vi.stubEnv("OTP_PROVIDER", "demo");
    const demo = verifiedMessage();
    expect(verifiedEvent()).toEqual({ type: "mobile.verified" });
    vi.stubEnv("OTP_PROVIDER", "startmessaging");
    expect(verifiedEvent()).toEqual({ type: "mobile.verified", message: { not: demo } });
  });
});
