import { COMPLIANCE } from "@/config/compliance";
import { apiError, clientIp, json } from "@/lib/api";
import { createOrder } from "@/lib/orderService";
import { otpOn } from "@/lib/otpEnv";
import { rateLimit } from "@/lib/rateLimit";
import { handleRouteError } from "@/lib/routeErrors";
import { checkTurnstile, requestHost } from "@/lib/turnstile";
import { turnstileKeys } from "@/lib/turnstileEnv";

export const dynamic = "force-dynamic";
/** documents are stored a few at a time; a storage service that is down is given up after about 25 seconds */
export const maxDuration = 60;

/**
 * POST /api/orders (multipart: draft, kyc, mode=FULL|SKIP, otp proof from /api/otp/verify, turnstile_token, doc_<CODE> files)
 * -> {ref, token}
 *
 * With codes on, the proof is required, and the bot check came before the code. With codes off there is no
 * proof, so the bot check (if it is set up) comes here, before anything is stored or created.
 */
export async function POST(req: Request) {
  const ip = clientIp(req);
  const rl = rateLimit(`orders:${ip}`, COMPLIANCE.rateLimits.orders);
  if (!rl.ok) return apiError(429, "RATE_LIMITED", "Too many orders from this network. Please try again later.");
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return apiError(400, "VALIDATION", "Expected a multipart form.");
  }
  try {
    const keys = otpOn() ? null : turnstileKeys();
    if (keys) {
      const t = form.get("turnstile_token");
      const check = await checkTurnstile(keys.secret, typeof t === "string" ? t : undefined, requestHost(req), "order");
      if (!check.ok) return apiError(check.status, check.code, check.message);
    }
    const { ref, token } = await createOrder(form, { ip, userAgent: req.headers.get("user-agent") ?? "" });
    return json({ ref, token, redirect: `/order/${ref}?t=${token}` }, { status: 201 });
  } catch (e) {
    return handleRouteError(e);
  }
}
