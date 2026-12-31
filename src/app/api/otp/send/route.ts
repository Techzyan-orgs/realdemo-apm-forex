import { clientIp, json, validationError } from "@/lib/api";
import { sendOtp } from "@/lib/otp";
import type { OtpFailCode } from "@/lib/otpRules";
import { handleRouteError } from "@/lib/routeErrors";
import { otpSendSchema } from "@/lib/schemas";

export const dynamic = "force-dynamic";

/** the SMS service gets up to three tries of 5 seconds (src/lib/otpProvider.ts) */
export const maxDuration = 30;

const STATUS: Partial<Record<OtpFailCode, number>> = { OTP_NUMBER: 422, OTP_SEND_FAILED: 502, OTP_UNAVAILABLE: 503 };

/** POST /api/otp/send {mobile} -> {challenge_id, expires_in, resend_in, sms_from?, unsure?, demo_code?} (demo_code: demo provider only) */
export async function POST(req: Request) {
  const parsed = otpSendSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return validationError(parsed.error);
  try {
    const r = await sendOtp(parsed.data.mobile, clientIp(req));
    if (!r.ok) return json({ error: { code: r.code, message: r.message, retry_after: r.retryAfterSec } }, { status: STATUS[r.code] ?? 429 });
    return json({ challenge_id: r.challengeId, expires_in: r.expiresInSec, resend_in: r.resendInSec, ...(r.smsFrom ? { sms_from: r.smsFrom } : {}), ...(r.unsure ? { unsure: true } : {}), ...(r.demoCode ? { demo_code: r.demoCode } : {}) });
  } catch (e) {
    return handleRouteError(e);
  }
}
