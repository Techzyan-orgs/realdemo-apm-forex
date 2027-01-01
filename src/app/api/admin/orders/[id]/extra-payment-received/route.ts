import { z } from "zod";
import { guardAdmin } from "@/lib/adminGuard";
import { adminActor, transitionErrorResponse } from "@/lib/adminActions";
import { receivedPayment } from "@/lib/adminOrderPaymentInput";
import { json, validationError } from "@/lib/api";
import { applyTransition } from "@/lib/orderMachine";
import { paymentFacts } from "@/lib/paymentFacts";

export const dynamic = "force-dynamic";

const schema = receivedPayment.extend({
  /** extraPaymentReceived.reportVersion on screen: the open report this answers, null if there was none. Refused if the customer sent something newer */
  report: z.string().min(1).max(100).nullable(),
});

/** Staff saw ANOTHER payment for an order that is already paid, in any status. It is kept beside the order's own payment, to be returned. */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const g = await guardAdmin(req);
  if ("response" in g) return g.response;
  const { id } = await ctx.params;
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return validationError(parsed.error);
  const { amount_inr, reference, payer_name, report } = parsed.data;
  try {
    // takes its own locks, the reference before the order: do not lock the order here first
    const { order } = await applyTransition(id, { type: "EXTRA_PAYMENT_RECEIVED", amountInr: amount_inr, reference, payerName: payer_name, report }, adminActor(g.admin, req));
    return json({ ok: true, status: order.status, extraToReturnInr: paymentFacts(order).extraToReturnInr });
  } catch (e) {
    return transitionErrorResponse(e);
  }
}
