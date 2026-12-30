import { guardAdmin } from "@/lib/adminGuard";
import { getOrderDrawer } from "@/lib/adminOrderDetail";
import { apiError, json } from "@/lib/api";

export const dynamic = "force-dynamic";

/** GET: read-only details for the expandable order drawer. Identity and account numbers are masked. */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const g = await guardAdmin(req);
  if ("response" in g) return g.response;
  const { id } = await ctx.params;
  const order = await getOrderDrawer(id);
  return order ? json({ order }) : apiError(404, "NOT_FOUND", "Order not found");
}
