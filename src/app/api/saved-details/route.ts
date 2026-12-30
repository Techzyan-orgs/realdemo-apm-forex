import { COMPLIANCE } from "@/config/compliance";
import { apiError, clientIp, json, validationError } from "@/lib/api";
import { audit } from "@/lib/audit";
import { prisma } from "@/lib/db";
import { assertOtpVerified } from "@/lib/otp";
import { rateLimit } from "@/lib/rateLimit";
import { handleRouteError } from "@/lib/routeErrors";
import { loadSaved, savedDetailsEnabled, savedForBrowser } from "@/lib/savedDetails";
import { savedDetailsSchema } from "@/lib/schemas";
import { verifyOrderToken } from "@/lib/tokens";

export const dynamic = "force-dynamic";

/**
 * POST /api/saved-details {mobile, otp, ref?, token?} -> {found, details?}
 * Needs the proof of an OTP just entered for this mobile, and looks only at that mobile's orders. The
 * proof is not used up here: the same one then places the order (or submits the late KYC).
 * ref + token: the order a late KYC is for; it is left out of the search and its own PAN wins.
 */
export async function POST(req: Request) {
  if (!savedDetailsEnabled()) return apiError(404, "NOT_FOUND", "Not available.");
  const ip = clientIp(req);
  if (!rateLimit(`saved:${ip}`, COMPLIANCE.rateLimits.savedDetails).ok) return apiError(429, "RATE_LIMITED", "Too many attempts. Please try again in a few minutes.");
  const parsed = savedDetailsSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return validationError(parsed.error);
  const { mobile, otp, ref, token } = parsed.data;
  try {
    await assertOtpVerified(otp, mobile);
    const order = ref ? await prisma.order.findUnique({ where: { ref }, select: { id: true, ref: true, mobile: true, kyc: { select: { pan: true } } } }) : null;
    if (ref && (!order || order.mobile !== mobile || !verifyOrderToken(order.ref, order.mobile, token))) return apiError(404, "NOT_FOUND", "Order not found.");
    const source = await loadSaved(mobile, order?.id);
    if (!source) return json({ found: false });
    await audit(prisma, { actor: "customer", action: "saved_details.opened", entity: "Order", entityId: source.details.order.id, ip });
    return json({ found: true, details: savedForBrowser(mobile, source, order?.kyc?.pan ?? null) });
  } catch (e) {
    return handleRouteError(e);
  }
}
