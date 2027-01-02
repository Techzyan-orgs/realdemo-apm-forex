import { guardAdmin } from "@/lib/adminGuard";
import { orderActions } from "@/lib/adminOrderActions";
import { customerLink } from "@/lib/adminCustomerLink";
import { apiError, clientIp, json } from "@/lib/api";
import { audit } from "@/lib/audit";
import { prisma } from "@/lib/db";
import { configuredSiteUrl } from "@/lib/siteUrl";

export const dynamic = "force-dynamic";

/** POST, not GET: it hands out access to the customer's private order page, and every time is audited (without the link). */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const g = await guardAdmin(req);
  if ("response" in g) return g.response;
  const { id } = await ctx.params;
  const order = await prisma.order.findUnique({ where: { id }, include: { kyc: true, extraPayments: true } });
  if (!order) return apiError(404, "NOT_FOUND", "Order not found");
  if (!orderActions(order).customerLink) return apiError(409, "ORDER_CLOSED", "This order is closed, so the customer no longer needs its link.");
  await audit(prisma, { actor: g.admin.name, action: "order.customer_link", entity: "Order", entityId: id, ip: clientIp(req) });
  return json({ ...customerLink(order, configuredSiteUrl() || new URL(req.url).origin), mobile: order.mobile });
}
