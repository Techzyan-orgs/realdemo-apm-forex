import { z } from "zod";
import { guardAdmin } from "@/lib/adminGuard";
import { adminActor, transitionErrorResponse } from "@/lib/adminActions";
import { lockedOrderActions } from "@/lib/adminOrderActions";
import { json, validationError } from "@/lib/api";
import { prisma } from "@/lib/db";
import { applyTransition, TransitionError } from "@/lib/orderMachine";
import { paymentFacts } from "@/lib/paymentFacts";
import { rejectSchema } from "@/lib/schemas";

export const dynamic = "force-dynamic";

const schema = rejectSchema.extend({
  /** the dialog warned that the customer reported a payment nobody has checked */
  payment_to_check_seen: z.boolean().default(false),
});

/** Cancel an order (reason required). A paid order becomes "Refund due"; nothing is sent back from here. */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const g = await guardAdmin(req);
  if ("response" in g) return g.response;
  const { id } = await ctx.params;
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return validationError(parsed.error);
  try {
    const { order } = await prisma.$transaction(async (tx) => {
      const { cancel } = (await lockedOrderActions(tx, id)).actions;
      if (cancel?.paymentToCheck && !parsed.data.payment_to_check_seen)
        throw new TransitionError("PAYMENT_TO_CHECK", "The customer has just reported a UPI payment. Nothing was cancelled. Close this and check the payment first.");
      return applyTransition(id, { type: "CANCEL", reason: parsed.data.reason }, adminActor(g.admin, req), { meta: { reason: parsed.data.reason }, tx });
    });
    return json({ ok: true, status: order.status, refundDueInr: paymentFacts(order).refundDueInr });
  } catch (e) {
    return transitionErrorResponse(e);
  }
}
