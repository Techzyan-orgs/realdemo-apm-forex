/** OTP rules. Pure - no IO. src/lib/otp.ts applies them to rows it has locked. Limits: COMPLIANCE.otp. */
import { COMPLIANCE } from "@/config/compliance";
import { keyedHash, sameHash } from "@/lib/tokens";

const LIMITS = COMPLIANCE.otp;

export type OtpFailCode = "OTP_WAIT" | "OTP_LIMIT" | "OTP_EXPIRED" | "OTP_WRONG" | "OTP_LOCKED" | "OTP_USED" | "OTP_REQUIRED" | "OTP_NUMBER" | "OTP_SEND_FAILED" | "OTP_UNAVAILABLE" | "OTP_OFF";

/** Codes are switched off: nobody can get one, and an older proof counts for nothing. Seen only on a page opened before the switch. */
export const OTP_IS_OFF = { ok: false, code: "OTP_OFF", message: "No code is needed any more. Please reload the page and try again." } as const;
export type OtpFail = { ok: false; code: OtpFailCode; message: string; retryAfterSec?: number };

export type ChallengeState = {
  id: string;
  mobile: string;
  codeHash: string;
  attempts: number;
  expiresAt: Date;
  verifiedAt: Date | null;
  consumedAt: Date | null;
};

/** The challenge id and mobile are part of the hash, so a code is only good for its own challenge. */
export const hashCode = (id: string, mobile: string, code: string) => keyedHash("otp-code", id, mobile, code);

/* ---------------- sending ---------------- */

/** Codes sent in the last hour, newest first (`forMobile`), and how many went to this IP. */
/** `failed`: never went out, so it does not use up one of the customer's codes; the short wait still applies. */
export type SendHistory = { forMobile: { createdAt: Date; verifiedAt: Date | null; failed?: boolean }[]; forIp: { createdAt: Date }[] };

export function checkSend(h: SendHistory, now: Date): { ok: true } | OtpFail {
  const last = h.forMobile[0];
  const waitMs = last && !last.verifiedAt ? last.createdAt.getTime() + LIMITS.resendWaitMs - now.getTime() : 0;
  if (waitMs > 0) {
    const s = Math.ceil(waitMs / 1000);
    return { ok: false, code: "OTP_WAIT", message: `Please wait ${s} second${s === 1 ? "" : "s"} before asking for another code.`, retryAfterSec: s };
  }
  for (const [rows, max] of [
    [h.forMobile.filter((r) => !r.failed), LIMITS.maxPerMobile],
    [h.forIp, LIMITS.maxPerIp],
  ] as const) {
    if (rows.length < max) continue;
    // a slot frees up when the oldest of the last `max` codes leaves the window
    const freeAt = rows[max - 1].createdAt.getTime() + LIMITS.capWindowMs;
    const s = Math.max(1, Math.ceil((freeAt - now.getTime()) / 1000));
    return { ok: false, code: "OTP_LIMIT", message: `Too many codes requested. Please try again in about ${Math.ceil(s / 60)} minutes.`, retryAfterSec: s };
  }
  return { ok: true };
}

/** Paid messages in the last 24 hours, over all customers (OTP_DAILY_LIMIT). */
export const checkDaily = (sent: number, max: number): { ok: true } | OtpFail =>
  sent < max ? { ok: true } : { ok: false, code: "OTP_UNAVAILABLE", message: "We cannot send codes at the moment. Please try again later." };

/* ---------------- verifying ---------------- */

export type VerifyResult = { ok: true } | (OtpFail & { countAttempt?: boolean });

export function checkCode(c: ChallengeState | null, input: { mobile: string; code: string }, now: Date): VerifyResult {
  // an unknown challenge and one for another number look the same from outside
  if (!c || c.mobile !== input.mobile) return { ok: false, code: "OTP_EXPIRED", message: "This code has expired. Please ask for a new one." };
  if (c.consumedAt || c.verifiedAt) return { ok: false, code: "OTP_USED", message: "This code has already been used. Please ask for a new one." };
  if (c.attempts >= LIMITS.maxWrongAttempts) return { ok: false, code: "OTP_LOCKED", message: "Too many wrong codes. Please ask for a new one." };
  if (c.expiresAt <= now) return { ok: false, code: "OTP_EXPIRED", message: "This code has expired. Please ask for a new one." };
  if (!sameHash(hashCode(c.id, c.mobile, input.code), c.codeHash)) {
    const left = LIMITS.maxWrongAttempts - c.attempts - 1;
    return left > 0
      ? { ok: false, code: "OTP_WRONG", message: `That code is not correct. ${left} attempt${left === 1 ? "" : "s"} left.`, countAttempt: true }
      : { ok: false, code: "OTP_LOCKED", message: "Too many wrong codes. Please ask for a new one.", countAttempt: true };
  }
  return { ok: true };
}

/* ---------------- proof of verification, sent with the order ---------------- */

const proofSig = (id: string, mobile: string) => keyedHash("otp-proof", id, mobile);
export const makeProof = (id: string, mobile: string) => `${id}.${proofSig(id, mobile)}`;

/** Challenge id from a genuine proof for this mobile, else null. */
export function readProof(proof: string | null | undefined, mobile: string): string | null {
  const [id, sig, extra] = (proof ?? "").split(".");
  return id && sig && extra === undefined && sameHash(proofSig(id, mobile), sig) ? id : null;
}

/** May this verified challenge be used to place an order for `mobile` now? */
export function checkConsume(c: ChallengeState | null, mobile: string, now: Date): { ok: true } | OtpFail {
  if (!c || c.mobile !== mobile || !c.verifiedAt) return { ok: false, code: "OTP_REQUIRED", message: "Please verify your mobile number first." };
  if (c.consumedAt) return { ok: false, code: "OTP_USED", message: "This verification was already used. Please verify your mobile number again." };
  if (now.getTime() - c.verifiedAt.getTime() > LIMITS.verifiedWindowMs)
    return { ok: false, code: "OTP_EXPIRED", message: "Your mobile verification has expired. Please verify your number again." };
  return { ok: true };
}
