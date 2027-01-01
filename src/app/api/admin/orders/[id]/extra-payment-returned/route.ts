import { z } from "zod";
import { guardAdmin } from "@/lib/adminGuard";
import { adminActor, transitionErrorResponse } from "@/lib/adminActions";
import { json, validationError } from "@/lib/api";
import { applyTransition } from "@/lib/orderMachine";
import { paymentFacts } from "@/lib/paymentFacts";

export const dynamic = "force-dynamic";

const schema = z.object({
  /** ExtraPayment.id; the state machine refuses one of another order */
  extra_payment_id: z.string().min(1).max(100),
  /** bank UTR or similar; its length is checked by the state machine */
  reference: z.string().max(200).default(""),
});

/** Record that staff returned an extra payment. Moves no money itself, and cannot be undone. */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const g = await guardAdmin(req);
  if ("response" in g) return g.response;
  const { id } = await ctx.params;
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return validationError(parsed.error);
  try {
    const { order } = await applyTransition(id, { type: "EXTRA_PAYMENT_RETURNED", id: parsed.data.extra_payment_id, reference: parsed.data.reference }, adminActor(g.admin, req));
    return json({ ok: true, status: order.status, extraToReturnInr: paymentFacts(order).extraToReturnInr });
  } catch (e) {
    return transitionErrorResponse(e);
  }
}
