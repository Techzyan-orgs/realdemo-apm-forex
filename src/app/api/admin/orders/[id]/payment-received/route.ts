import { guardAdmin } from "@/lib/adminGuard";
import { adminActor, transitionErrorResponse } from "@/lib/adminActions";
import { lockedOrderActions } from "@/lib/adminOrderActions";
import { receivedPayment } from "@/lib/adminOrderPaymentInput";
import { json, validationError } from "@/lib/api";
import { prisma } from "@/lib/db";
import { applyTransition } from "@/lib/orderMachine";
import { paymentFacts } from "@/lib/paymentFacts";

export const dynamic = "force-dynamic";

/** Staff saw the money in the shop's UPI app. Also without a report from the customer, and after a cancellation (refund due). */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const g = await guardAdmin(req);
  if ("response" in g) return g.response;
  const { id } = await ctx.params;
  const parsed = receivedPayment.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return validationError(parsed.error);
  const { amount_inr, reference, payer_name } = parsed.data;
  try {
    const order = await prisma.$transaction(async (tx) => {
      // the order lock does not stop two staff from recording one payment on two orders at the same moment
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`payment-reference:${reference}`}))`;
      await applyTransition(id, { type: "PAYMENT_RECEIVED", amountInr: amount_inr, reference, payerName: payer_name }, adminActor(g.admin, req), { tx });
      return (await lockedOrderActions(tx, id)).order;
    });
    const { payerCheck, balanceDueInr, excessPaidInr, refundDueInr } = paymentFacts(order);
    return json({ ok: true, status: order.status, payerCheck, balanceDueInr, excessPaidInr, refundDueInr });
  } catch (e) {
    return transitionErrorResponse(e);
  }
}
