import { guardAdmin } from "@/lib/adminGuard";
import { adminActor, transitionErrorResponse } from "@/lib/adminActions";
import { json, validationError } from "@/lib/api";
import { applyTransition } from "@/lib/orderMachine";
import { paymentFacts } from "@/lib/paymentFacts";
import { rejectSchema } from "@/lib/schemas";

export const dynamic = "force-dynamic";

/** Cancel an order (reason required). A paid order becomes "Refund due"; nothing is sent back from here. */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const g = await guardAdmin(req);
  if ("response" in g) return g.response;
  const { id } = await ctx.params;
  const parsed = rejectSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return validationError(parsed.error);
  try {
    const { order } = await applyTransition(id, { type: "CANCEL", reason: parsed.data.reason }, adminActor(g.admin, req), { meta: { reason: parsed.data.reason } });
    return json({ ok: true, status: order.status, refundDueInr: paymentFacts(order).refundDueInr });
  } catch (e) {
    return transitionErrorResponse(e);
  }
}
