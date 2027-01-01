import { z } from "zod";
import { guardAdmin } from "@/lib/adminGuard";
import { adminActor, transitionErrorResponse } from "@/lib/adminActions";
import { json, validationError } from "@/lib/api";
import { applyTransition } from "@/lib/orderMachine";

export const dynamic = "force-dynamic";

const schema = z.object({
  /** paymentReport.version on screen; refused if the customer sent something newer */
  report: z.string().min(1).max(100),
  /** for staff only */
  reason: z.string().trim().max(500).optional(),
});

/** Staff looked for a reported payment and it is not in the shop's UPI app. The customer can report it again. */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const g = await guardAdmin(req);
  if ("response" in g) return g.response;
  const { id } = await ctx.params;
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return validationError(parsed.error);
  const { report, reason } = parsed.data;
  try {
    const { order } = await applyTransition(id, { type: "PAYMENT_NOT_RECEIVED", report, reason }, adminActor(g.admin, req));
    return json({ ok: true, status: order.status });
  } catch (e) {
    return transitionErrorResponse(e);
  }
}
