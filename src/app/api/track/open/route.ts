import { COMPLIANCE } from "@/config/compliance";
import { apiError, clientIp, json } from "@/lib/api";
import { audit } from "@/lib/audit";
import { prisma } from "@/lib/db";
import { assertOtpVerified, consumeOtp } from "@/lib/otp";
import { rateLimit } from "@/lib/rateLimit";
import { handleRouteError } from "@/lib/routeErrors";
import { ORDER_NOT_FOUND, trackOpenSchema } from "@/lib/schemas";
import { orderToken } from "@/lib/tokens";
import { trackOpensOrders } from "@/lib/trackSetting";

export const dynamic = "force-dynamic";

/**
 * POST /api/track/open {ref, mobile, otp} -> {token}: the key to the order's own pages, for whoever just
 * entered a code sent to its mobile number. The proof is checked before the order is looked up, so this
 * says nothing about an order to anyone else, and it is used up here.
 */
export async function POST(req: Request) {
  if (!trackOpensOrders()) return apiError(403, "TRACK_STATUS_ONLY", "Track Order shows the status only. For anything else, please contact the store.");
  const ip = clientIp(req);
  if (!rateLimit(`track-open:${ip}`, COMPLIANCE.rateLimits.trackOpen).ok) return apiError(429, "RATE_LIMITED", "Too many attempts. Please try again in a few minutes.");
  const parsed = trackOpenSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return apiError(404, "NOT_FOUND", ORDER_NOT_FOUND);
  const { ref, mobile, otp } = parsed.data;
  try {
    await assertOtpVerified(otp, mobile);
    const order = await prisma.order.findUnique({ where: { ref }, select: { id: true, ref: true, mobile: true } });
    if (!order || order.mobile !== mobile) return apiError(404, "NOT_FOUND", ORDER_NOT_FOUND);
    await prisma.$transaction(async (tx) => {
      await consumeOtp(tx, otp, mobile);
      await audit(tx, { actor: "customer", action: "order.opened_by_otp", entity: "Order", entityId: order.id, ip });
    });
    return json({ token: orderToken(order.ref, order.mobile) });
  } catch (e) {
    return handleRouteError(e);
  }
}
