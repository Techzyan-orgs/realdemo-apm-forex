import { COMPLIANCE } from "@/config/compliance";
import { saveAddress } from "@/lib/addressSave";
import { apiError, clientIp, json, validationError } from "@/lib/api";
import { prisma } from "@/lib/db";
import { addressErrors } from "@/lib/deliveryAddress";
import { rateLimit } from "@/lib/rateLimit";
import { handleRouteError } from "@/lib/routeErrors";
import { addressSchema } from "@/lib/schemas";
import { verifyOrderToken } from "@/lib/tokens";

export const dynamic = "force-dynamic";

/** POST /api/orders/[ref]/address {token, address_line1, ...} - for a courier order paid before the address was asked. */
export async function POST(req: Request, { params }: { params: Promise<{ ref: string }> }) {
  const { ref } = await params;
  const ip = clientIp(req);
  if (!rateLimit(`orders:${ip}`, COMPLIANCE.rateLimits.orders).ok) return apiError(429, "RATE_LIMITED", "Too many attempts. Please try later.");
  const parsed = addressSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return validationError(parsed.error);
  const { token, ...address } = parsed.data;
  const order = await prisma.order.findUnique({ where: { ref: ref.toUpperCase() }, select: { id: true, ref: true, mobile: true } });
  if (!order || !verifyOrderToken(order.ref, order.mobile, token)) return apiError(404, "NOT_FOUND", "Order not found.");
  const errors = addressErrors(address);
  if (Object.keys(errors).length) return apiError(400, "VALIDATION", "Please check the highlighted fields.", { fields: errors as Record<string, string> });
  try {
    await prisma.$transaction((tx) => saveAddress(tx, order.id, address, "on the order page", ip));
    return json({ ok: true });
  } catch (e) {
    return handleRouteError(e);
  }
}
