import { describe, expect, it } from "vitest";
import { isFullName, isKycName, isValidPan, maskPan, panStep, resolvePan } from "@/lib/payIdentity";
import { payStartSchema } from "@/lib/schemas";

const RESIDENT = "Resident Indian";
const NRI = "NRI / PIO / OCI";
const FOREIGN = "Foreign national";

describe("PAN format and masking", () => {
  it("accepts AAAAA9999A in any case and nothing else", () => {
    expect(isValidPan("ABCDE1234F")).toBe(true);
    expect(isValidPan(" abcde1234f ")).toBe(true);
    for (const bad of ["", null, "ABCDE1234", "ABCD11234F", "ABCDE12345", "ABCDE1234FX"]) expect(isValidPan(bad)).toBe(false);
  });
  it("shows only the first and last two characters", () => {
    expect(maskPan("ABCDE1234F")).toBe("ABXXXXXX4F");
  });
});

describe("panStep: what the payment page asks", () => {
  it("shows a PAN on file masked, whatever the residency", () => {
    for (const residentialStatus of [RESIDENT, NRI, FOREIGN]) expect(panStep({ residentialStatus, panOnFile: "ABCDE1234F" })).toEqual({ kind: "ON_FILE", masked: "ABXXXXXX4F" });
  });
  it("asks residents (and unknown residency) but not NRIs or foreign nationals", () => {
    expect(panStep({ residentialStatus: RESIDENT, panOnFile: null })).toEqual({ kind: "ASK", beforeKyc: false });
    expect(panStep({ residentialStatus: null, panOnFile: "" })).toEqual({ kind: "ASK", beforeKyc: true });
    expect(panStep({ residentialStatus: NRI, panOnFile: null }).kind).toBe("NOT_NEEDED");
    expect(panStep({ residentialStatus: FOREIGN, panOnFile: null }).kind).toBe("NOT_NEEDED");
  });
});

describe("resolvePan: what the server accepts", () => {
  it("refuses a resident without a valid PAN and returns a new one to save", () => {
    expect(resolvePan({ residentialStatus: RESIDENT, panOnFile: null, entered: undefined })).toMatchObject({ ok: false });
    expect(resolvePan({ residentialStatus: RESIDENT, panOnFile: null, entered: "ABCDE12345" })).toMatchObject({ ok: false });
    expect(resolvePan({ residentialStatus: RESIDENT, panOnFile: null, entered: "abcde1234f" })).toEqual({ ok: true, newPan: "ABCDE1234F" });
  });
  it("before KYC everyone needs a PAN, and those without one are sent to KYC first", () => {
    const r = resolvePan({ residentialStatus: null, panOnFile: null, entered: undefined });
    expect(r).toMatchObject({ ok: false, message: expect.stringContaining("complete your KYC first") });
    expect(resolvePan({ residentialStatus: null, panOnFile: null, entered: "ABCDE1234F" })).toEqual({ ok: true, newPan: "ABCDE1234F" });
  });
  it("never lets the client override a PAN on file", () => {
    const onFile = { residentialStatus: RESIDENT, panOnFile: "ABCDE1234F" };
    expect(resolvePan({ ...onFile, entered: undefined })).toEqual({ ok: true, newPan: null });
    expect(resolvePan({ ...onFile, entered: "ABCDE1234F" })).toEqual({ ok: true, newPan: null });
    expect(resolvePan({ ...onFile, entered: "ZZZZZ9999Z" })).toMatchObject({ ok: false });
  });
  it("lets NRIs and foreign nationals pay without one", () => {
    for (const residentialStatus of [NRI, FOREIGN]) expect(resolvePan({ residentialStatus, panOnFile: null, entered: undefined })).toEqual({ ok: true, newPan: null });
  });
});

describe("payer name and request body", () => {
  it("PAY-2: matches the KYC name ignoring case and spacing; an empty name never matches", () => {
    expect(isKycName("  asha   VERMA ", "Asha Verma")).toBe(true);
    expect(isKycName("Asha", "Asha Verma")).toBe(false);
    expect(isKycName("", "")).toBe(false);
    for (const [n, ok] of [["Al", true], ["রবি কুমার", true], ["A", false], ["12", false], ["  ", false]] as const) {
      expect(isFullName(n)).toBe(ok);
      expect(payStartSchema.safeParse({ token: "x".repeat(32), payer_name: n, payer_confirmed: true }).success).toBe(ok);
    }
  });
  it("rejects a malformed PAN and treats a blank one as not given", () => {
    const body = { token: "x".repeat(32), payer_name: "Asha Verma", payer_confirmed: true };
    expect(payStartSchema.safeParse({ ...body, pan: "nope" }).success).toBe(false);
    expect(payStartSchema.parse({ ...body, pan: "abcde1234f" }).pan).toBe("ABCDE1234F");
    expect(payStartSchema.parse({ ...body, pan: "" }).pan).toBeUndefined();
  });
});
