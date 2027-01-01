import { z } from "zod";
import { guardAdmin } from "@/lib/adminGuard";
import { adminActor, transitionErrorResponse } from "@/lib/adminActions";
import { lockedOrderActions } from "@/lib/adminOrderActions";
import { json, validationError } from "@/lib/api";
import { prisma } from "@/lib/db";
import { applyTransition } from "@/lib/orderMachine";
import { paymentFacts } from "@/lib/paymentFacts";
import { cleanUpiReference } from "@/lib/upi";

export const dynamic = "force-dynamic";

const schema = z.object({
  /** what the UPI app shows; zero and below are refused by the state machine */
  amount_inr: z.number().max(1e9, "Check the amount").refine((n) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-4, "Enter rupees and paise, for example 47604.50"),
  /** spaces, dashes and letter case must not hide that a reference was used before */
  reference: z.string().max(200).default("").transform((v) => cleanUpiReference(v).toUpperCase()),
  /** required, so that the name the customer typed is never taken for the real sender */
  payer_name: z.string().trim().min(2, "Enter the sender's name as the UPI app shows it").max(120),
});

/** Staff saw the money in the shop's UPI app. Also without a report from the customer, and after a cancellation (refund due). */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const g = await guardAdmin(req);
  if ("response" in g) return g.response;
  const { id } = await ctx.params;
  const parsed = schema.safeParse(await req.json().catch(() => null));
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
