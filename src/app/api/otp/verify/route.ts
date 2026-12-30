import { apiError, json, validationError } from "@/lib/api";
import { verifyOtp } from "@/lib/otp";
import { handleRouteError } from "@/lib/routeErrors";
import { otpVerifySchema } from "@/lib/schemas";

export const dynamic = "force-dynamic";

/** POST /api/otp/verify {challenge_id, mobile, code} -> {proof, valid_for}; the proof goes with POST /api/orders. */
export async function POST(req: Request) {
  const parsed = otpVerifySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return validationError(parsed.error);
  try {
    const r = await verifyOtp({ challengeId: parsed.data.challenge_id, mobile: parsed.data.mobile, code: parsed.data.code });
    if (!r.ok) return apiError(422, r.code, r.message);
    return json({ proof: r.proof, valid_for: r.validForSec });
  } catch (e) {
    return handleRouteError(e);
  }
}
