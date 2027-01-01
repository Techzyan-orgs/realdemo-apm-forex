import { COMPLIANCE } from "@/config/compliance";
import { apiError, clientIp, json, validationError } from "@/lib/api";
import { prisma } from "@/lib/db";
import { sendOtp } from "@/lib/otp";
import { otpOn } from "@/lib/otpEnv";
import { OTP_IS_OFF, type OtpFailCode } from "@/lib/otpRules";
import { rateLimit } from "@/lib/rateLimit";
import { handleRouteError } from "@/lib/routeErrors";
import { otpSendSchema } from "@/lib/schemas";
import { checkTurnstile, requestHost } from "@/lib/turnstile";
import { turnstileKeys } from "@/lib/turnstileEnv";

export const dynamic = "force-dynamic";

/** the SMS service gets up to three tries of 5 seconds (src/lib/otpProvider.ts), Cloudflare two of 4 seconds */
export const maxDuration = 30;

const STATUS: Partial<Record<OtpFailCode, number>> = { OTP_NUMBER: 422, OTP_SEND_FAILED: 502, OTP_UNAVAILABLE: 503 };

/**
 * POST /api/otp/send {mobile, order_ref?, turnstile_token?} -> {challenge_id, expires_in, resend_in, sms_from?, unsure?, demo_code?}
 * (demo_code: demo provider only)
 *
 * With Turnstile on, a code goes to any number only after a confirmed token. The one exception is a number
 * that already has an order here (Track Order, late KYC), and that is looked up, never taken from what the
 * browser says it is doing: a claimed purpose would let a script skip the check.
 */
export async function POST(req: Request) {
  if (!otpOn()) return apiError(403, OTP_IS_OFF.code, OTP_IS_OFF.message);
  const parsed = otpSendSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return validationError(parsed.error);
  const { mobile, order_ref: ref, turnstile_token: token } = parsed.data;
  const ip = clientIp(req);
  try {
    const keys = turnstileKeys();
    if (keys) {
      // the answer tells whether an order ID and a number belong together, so guessing is limited as in Track Order
      if (ref && !rateLimit(`otp-order:${ip}`, COMPLIANCE.rateLimits.otpForOrder).ok) return apiError(429, "RATE_LIMITED", "Too many attempts. Please try again in a few minutes.");
      const known = ref ? await prisma.order.findUnique({ where: { ref }, select: { mobile: true } }) : null;
      if (known?.mobile !== mobile) {
        const check = await checkTurnstile(keys.secret, token, requestHost(req), "code");
        if (!check.ok) return apiError(check.status, check.code, check.message);
      }
    }
    const r = await sendOtp(mobile, ip);
    if (!r.ok) return json({ error: { code: r.code, message: r.message, retry_after: r.retryAfterSec } }, { status: STATUS[r.code] ?? 429 });
    return json({ challenge_id: r.challengeId, expires_in: r.expiresInSec, resend_in: r.resendInSec, ...(r.smsFrom ? { sms_from: r.smsFrom } : {}), ...(r.unsure ? { unsure: true } : {}), ...(r.demoCode ? { demo_code: r.demoCode } : {}) });
  } catch (e) {
    return handleRouteError(e);
  }
}
