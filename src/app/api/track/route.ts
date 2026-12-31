import { COMPLIANCE } from "@/config/compliance";
import { apiError, clientIp, json } from "@/lib/api";
import { prisma } from "@/lib/db";
import { liveOrderInclude, toTrackStatus } from "@/lib/orderDto";
import { rateLimit } from "@/lib/rateLimit";
import { ORDER_NOT_FOUND, trackSchema } from "@/lib/schemas";
import { trackOpensOrders } from "@/lib/trackSetting";

export const dynamic = "force-dynamic";

/**
 * POST /api/track {ref, mobile} -> {order, can_open}: the status only. Order IDs are easy to guess, so nothing
 * private and no access token here; those need a code sent to the mobile number (POST /api/track/open).
 */
export async function POST(req: Request) {
  const rl = rateLimit(`track:${clientIp(req)}`, COMPLIANCE.rateLimits.track);
  if (!rl.ok) return apiError(429, "RATE_LIMITED", "Too many attempts. Please try again in a few minutes.");
  const parsed = trackSchema.safeParse(await req.json().catch(() => null));
  // same generic error for malformed input, unknown ref and mobile mismatch
  if (!parsed.success) return apiError(404, "NOT_FOUND", ORDER_NOT_FOUND);
  const order = await prisma.order.findUnique({ where: { ref: parsed.data.ref }, include: liveOrderInclude });
  if (!order || order.mobile !== parsed.data.mobile) return apiError(404, "NOT_FOUND", ORDER_NOT_FOUND);
  return json({ order: toTrackStatus(order), can_open: trackOpensOrders() });
}
