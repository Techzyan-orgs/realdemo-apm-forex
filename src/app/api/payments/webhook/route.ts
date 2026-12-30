import { apiError, json } from "@/lib/api";
import { num, prisma } from "@/lib/db";
import { applyTransition } from "@/lib/orderMachine";
import { paymentProvider } from "@/lib/payments";
import { handleRouteError } from "@/lib/routeErrors";

export const dynamic = "force-dynamic";

/** POST /api/payments/webhook - provider callback; records the payment (idempotent), whatever KYC has done since. */
export async function POST(req: Request) {
  const provider = paymentProvider();
  const evt = await provider.verifyWebhook(req);
  if (!evt) return apiError(400, "INVALID_WEBHOOK", "Webhook could not be verified.");
  const order = await prisma.order.findUnique({ where: { ref: evt.orderRef } });
  if (!order) return apiError(404, "NOT_FOUND", "Order not found");
  if (order.paymentStatus === "PAID" || !evt.paid) return json({ ok: true, alreadyPaid: order.paymentStatus === "PAID" });
  try {
    await applyTransition(
      order.id,
      { type: "MARK_PAID", amountInr: evt.amountInr ?? num(order.totalInr), payerName: evt.payerName ?? order.payerName, received: true },
      { kind: "SYSTEM", name: `payments:${provider.name}` },
      {
        order: {
          paymentReference: evt.reference,
          payerAccount: evt.payerAccount ?? order.payerAccount,
        },
        meta: { provider: provider.name, reference: evt.reference },
      },
    );
    return json({ ok: true });
  } catch (e) {
    return handleRouteError(e);
  }
}
