import { describe, expect, it } from "vitest";
import { DIAL_COUNTRIES, dialCountry } from "@/data/dialCodes";
import { COUNTRIES } from "@/data/countries";
import { parsePhone, splitPasted, toE164 } from "@/lib/phone";
import { callbackSchema, mobileSchema } from "@/lib/schemas";

const e164 = (dial: string, n: string) => {
  const r = toE164(dial, n);
  return r.ok ? r.e164 : r.message;
};

describe("callback phone numbers", () => {
  it("+91 keeps the strict mobile check", () => {
    expect(e164("91", "98765 43210")).toBe("+919876543210");
    for (const bad of ["", "12345", "5876543210", "98765432101", "987654321"]) expect(e164("91", bad)).toMatch(/10-digit/);
  });
  it("other countries: sensible length, stored as E.164, without the 0 dialled only inside the country", () => {
    expect(e164("44", "07911 123456")).toBe("+447911123456");
    expect(e164("1", "(415) 555-2671")).toBe("+14155552671");
    expect(e164("39", "06 698 12345")).toBe("+390669812345"); // Italy keeps the 0
    expect(e164("65", "8123 4567")).toBe("+6581234567");
    for (const bad of ["", "12", "1234567890123456"]) expect(e164("44", bad)).toMatch(/full number/);
  });
  it("the server accepts any known country code and the plain Indian number older pages send", () => {
    const parse = (v: string) => callbackSchema.safeParse({ name: "Asha", mobile: v });
    expect(parse("+447911123456").data?.mobile).toBe("+447911123456");
    expect(parse("9876543210").data?.mobile).toBe("+919876543210");
    expect(parse("919876543210").data?.mobile).toBe("+919876543210");
    for (const bad of ["+915876543210", "+99912345678", "+44", "hello", "123"]) expect(parse(bad).success).toBe(false);
    expect(parsePhone("+99912345678")).toMatchObject({ message: "Choose a country code" });
  });
  it("orders and OTP stay +91 only", () => {
    expect(mobileSchema.safeParse("+447911123456").success).toBe(false);
  });
  it("a pasted full number brings its country; a shared code keeps the chosen one", () => {
    const from = (raw: string, iso: string) => {
      const r = splitPasted(raw, dialCountry(iso));
      return r && [r.country.iso2, r.rest];
    };
    expect(from("+44 7911 123456", "IN")).toEqual(["GB", "7911123456"]);
    expect(from("+91 98765 43210", "IN")).toEqual(["IN", "9876543210"]);
    expect(from("+1 416 555 0100", "CA")).toEqual(["CA", "4165550100"]);
    expect(from("+1 246 555 0100", "IN")).toEqual(["BB", "5550100"]);
    expect(from("98765 43210", "IN")).toBeNull();
  });
  it("has every country once, India first, with a usable code", () => {
    expect(DIAL_COUNTRIES[0].iso2).toBe("IN");
    expect(new Set(DIAL_COUNTRIES.map((c) => c.iso2)).size).toBe(DIAL_COUNTRIES.length);
    for (const c of COUNTRIES) expect(dialCountry(c.iso2).iso2).toBe(c.iso2);
    for (const c of DIAL_COUNTRIES) expect(c.dial).toMatch(/^[1-9]\d{0,3}$/);
  });
});
