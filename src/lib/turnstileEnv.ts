/**
 * Settings of Cloudflare Turnstile, the bot check at checkout: before a code is sent, or, while codes are
 * switched off, when the order is placed. next.config.ts calls turnstileKeys(), so a half-finished setup stops the build. No imports, so next.config.ts can load it.
 */
type Env = Record<string, string | undefined>;
export type TurnstileKeys = { siteKey: string; secret: string };

const SITE = "NEXT_PUBLIC_TURNSTILE_SITE_KEY";
const SECRET = "TURNSTILE_SECRET_KEY";

/** Cloudflare's published keys for testing: they pass, or fail, for everybody. */
export const isTestKey = (key: string) => /^[123]x0+[A-F]{2}$/i.test(key);

/** Null when neither key is set: the check is off and the site works without it. */
export function turnstileKeys(env: Env = process.env): TurnstileKeys | null {
  const siteKey = env[SITE]?.trim() ?? "";
  const secret = env[SECRET]?.trim() ?? "";
  if (!siteKey && !secret) return null;
  if (!siteKey || !secret) throw new Error(`Cloudflare Turnstile is only partly set up: ${siteKey ? SECRET : SITE} is not set. Set both ${SITE} and ${SECRET}, or neither.`);
  if (siteKey === secret) throw new Error(`${SITE} and ${SECRET} have the same value. The site key is public, the secret key must be the other one.`);
  if (env.VERCEL_ENV === "production" && (isTestKey(siteKey) || isTestKey(secret))) throw new Error("Cloudflare's test keys do not protect anything. Use the keys of your own Turnstile widget in production.");
  return { siteKey, secret };
}
