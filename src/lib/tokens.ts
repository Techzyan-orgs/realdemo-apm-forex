/** HMAC order-access tokens (security.order_access): token = HMAC(ref + mobile). */
import { createHmac, timingSafeEqual } from "node:crypto";

const secret = () => {
  const s = process.env.ORDER_TOKEN_SECRET;
  if (!s || s.length < 32) {
    if (process.env.NODE_ENV === "production") throw new Error("ORDER_TOKEN_SECRET must be set (32+ chars)");
    return "dev-only-insecure-order-token-secret-change-me";
  }
  return s;
};

export const orderToken = (ref: string, mobile: string) =>
  createHmac("sha256", secret()).update(`${ref}|${mobile}`).digest("base64url").slice(0, 32);

/** Keyed one-way hash. `label` separates uses, so a hash made for one purpose is useless for another. */
export const keyedHash = (label: string, ...parts: string[]) => createHmac("sha256", secret()).update(JSON.stringify([label, ...parts])).digest("base64url");

/** Constant-time comparison of two hashes. */
export function sameHash(x: string, y: string) {
  const a = Buffer.from(x);
  const b = Buffer.from(y);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function verifyOrderToken(ref: string, mobile: string, token: string | null | undefined) {
  return !!token && sameHash(orderToken(ref, mobile), token);
}
