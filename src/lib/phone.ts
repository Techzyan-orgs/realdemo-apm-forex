/**
 * Phone numbers of the callback and enquiry forms: any country code, stored as E.164. +91 keeps the
 * strict mobile check; other countries get a length check only. Pure, shared by client and server.
 */
import { DIAL_COUNTRIES, type DialCountry } from "@/data/dialCodes";

const MOBILE_IN = /^[6-9]\d{9}$/;
/** the leading 0 is part of the number here, also from abroad: Italy, San Marino, Ivory Coast, Congo, Benin */
const KEEPS_ZERO = new Set(["39", "378", "225", "242", "229"]);
/** shared codes: whose country to pick when only the number is known */
const MAIN: Record<string, string> = { "1": "US", "7": "RU", "39": "IT" };

export const PHONE_MESSAGE = {
  IN: "Enter a valid 10-digit mobile number starting with 6-9",
  OTHER: "Enter your full number without the country code",
  CODE: "Choose a country code",
};

/** The country whose code starts this number (digits only, no +); the longest code wins. */
export function countryOfNumber(digits: string): DialCountry | null {
  for (let n = 4; n > 0; n--) {
    const same = DIAL_COUNTRIES.filter((c) => c.dial === digits.slice(0, n));
    if (same.length) return same.find((c) => c.iso2 === MAIN[same[0].dial]) ?? same[0];
  }
  return null;
}

/** Digits after the country code, without the 0 that is only dialled inside the country (07911... in the UK). */
const national = (typed: string, dial: string) => {
  const digits = typed.replace(/\D/g, "");
  return KEEPS_ZERO.has(dial) ? digits : digits.replace(/^0/, "");
};

export type PhoneResult = { ok: true; e164: string } | { ok: false; message: string };

export function toE164(dial: string, typed: string): PhoneResult {
  const n = national(typed, dial);
  if (dial === "91") return MOBILE_IN.test(n) ? { ok: true, e164: `+91${n}` } : { ok: false, message: PHONE_MESSAGE.IN };
  // E.164 allows 15 digits in all; the shortest national numbers in use have 4 to 5
  if (n.length < 4 || dial.length + n.length < 7 || dial.length + n.length > 15) return { ok: false, message: PHONE_MESSAGE.OTHER };
  return { ok: true, e164: `+${dial}${n}` };
}

/** Server side: "+<code><number>", or a bare Indian number as older pages send it. */
export function parsePhone(raw: string): PhoneResult {
  const v = raw.trim().replace(/^00/, "+");
  const digits = v.replace(/\D/g, "");
  if (!v.startsWith("+")) return toE164("91", digits.length === 12 && digits.startsWith("91") ? digits.slice(2) : digits);
  const c = countryOfNumber(digits);
  return c ? toE164(c.dial, digits.slice(c.dial.length)) : { ok: false, message: PHONE_MESSAGE.CODE };
}

/** A pasted or auto-filled full number ("+44 7911 123456"): its country and the rest; null for a plain number. */
export function splitPasted(raw: string, current: DialCountry): { country: DialCountry; rest: string } | null {
  const v = raw.trim().replace(/^00(?=[1-9])/, "+");
  if (!v.startsWith("+")) return null;
  const digits = v.replace(/\D/g, "");
  const found = countryOfNumber(digits);
  if (!found) return null;
  const country = found.dial === current.dial ? current : found;
  return { country, rest: digits.slice(country.dial.length) };
}
