/**
 * Server side of Cloudflare Turnstile (https://developers.cloudflare.com/turnstile, read 2026-12-31).
 * The browser only solves the check; a token means nothing until siteverify has confirmed it here.
 * Never log a token or the secret.
 */
import { randomUUID } from "node:crypto";
import { TURNSTILE_ACTION } from "@/lib/turnstileAction";
import { isTestKey } from "@/lib/turnstileEnv";

const VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const MAX_TOKEN = 2048;

export type CheckFail = { ok: false; status: number; code: "OTP_CHECK_REQUIRED" | "OTP_CHECK_FAILED" | "OTP_CHECK_EXPIRED" | "OTP_UNAVAILABLE"; message: string };
export type CheckResult = { ok: true; /** Cloudflare gave no answer, so the token was not confirmed */ unconfirmed?: true } | CheckFail;

const REQUIRED: CheckFail = { ok: false, status: 403, code: "OTP_CHECK_REQUIRED", message: "The security check is missing. Please reload the page and try again." };
const FAILED: CheckFail = { ok: false, status: 403, code: "OTP_CHECK_FAILED", message: "The security check did not pass. Please try again." };
const EXPIRED: CheckFail = { ok: false, status: 403, code: "OTP_CHECK_EXPIRED", message: "The security check has expired. Please try again." };
const SETUP: CheckFail = { ok: false, status: 503, code: "OTP_UNAVAILABLE", message: "We cannot send codes at the moment. Please try again later." };

type Answer = { success?: boolean; hostname?: string; action?: string; "error-codes"?: unknown };

/**
 * Confirm a token once. `host` is the Host of our own request: the widget must have been solved on that site.
 *
 * If Cloudflare cannot be reached, a request that carries a token is let through: refusing would stop every
 * order during their outage, and the limits per number, per address and per day still hold. A request
 * without a token is always refused, whatever happens at Cloudflare.
 */
export async function checkTurnstile(secret: string, token: string | undefined, host: string | null, o = { timeoutMs: 4000, retryDelayMs: 300 }): Promise<CheckResult> {
  if (!token) return REQUIRED;
  if (token.length > MAX_TOKEN) return FAILED;
  // the same key makes a repeated question about one token count as one
  const body = JSON.stringify({ secret, response: token, idempotency_key: randomUUID() });
  let trouble = "";
  for (let i = 0; i < 2; i++) {
    if (i) await new Promise((r) => setTimeout(r, o.retryDelayMs));
    let a: Answer | null = null;
    try {
      const res = await fetch(VERIFY_URL, { method: "POST", headers: { "Content-Type": "application/json" }, body, cache: "no-store", signal: AbortSignal.timeout(o.timeoutMs) });
      trouble = `status ${res.status}`;
      if (res.status < 500 && res.status !== 429) {
        a = (await res.json().catch(() => null)) as Answer | null;
        // an answer we cannot read is not an outage: a strange token may have caused it
        if (typeof a?.success !== "boolean") {
          console.warn(`[turnstile] refused: ${trouble}`);
          return FAILED;
        }
      }
    } catch (e) {
      trouble = e instanceof Error && e.name === "TimeoutError" ? "no answer in time" : "not reached";
    }
    if (!a) continue;

    if (a.success) return isTestKey(secret) ? { ok: true } : sameSite(a, host);
    const codes = (Array.isArray(a["error-codes"]) ? a["error-codes"] : []).filter((c): c is string => typeof c === "string" && /^[a-z-]{1,40}$/.test(c));
    if (codes.includes("internal-error")) {
      trouble = "internal-error";
      continue;
    }
    if (codes.some((c) => c.endsWith("input-secret"))) {
      console.error(`[turnstile] ${codes.join(", ")}: TURNSTILE_SECRET_KEY is wrong, so no codes are sent at checkout`);
      return SETUP;
    }
    console.warn(`[turnstile] refused: ${codes.join(", ") || "no reason given"}`);
    return codes.includes("timeout-or-duplicate") ? EXPIRED : FAILED;
  }
  console.error(`[turnstile] Cloudflare ${trouble}: let through without confirmation, the limits still apply`);
  return { ok: true, unconfirmed: true };
}

/** Cloudflare's test keys answer without our action and host name; real ones must match both. */
function sameSite(a: Answer, host: string | null): CheckResult {
  const ours = host?.split(":")[0].toLowerCase();
  const wrong = a.action !== TURNSTILE_ACTION ? "action" : a.hostname?.toLowerCase() !== ours ? "host name" : null;
  if (!wrong) return { ok: true };
  console.warn(`[turnstile] refused: solved for another ${wrong}`);
  return FAILED;
}
