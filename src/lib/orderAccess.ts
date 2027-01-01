import { prisma } from "@/lib/db";
import { liveOrderInclude } from "@/lib/orderDto";
import { paymentFacts } from "@/lib/paymentFacts";
import { verifyOrderToken } from "@/lib/tokens";

/** Load an order for a customer page; requires the signed access token (security.order_access). */
export async function loadOrderForCustomer(ref: string, token: string | string[] | undefined) {
  const t = Array.isArray(token) ? token[0] : token;
  if (!t) return null;
  const order = await prisma.order.findUnique({ where: { ref: ref.toUpperCase() }, include: liveOrderInclude });
  if (!order || !verifyOrderToken(order.ref, order.mobile, t)) return null;
  // "Done" does not say how much was paid; the total at that moment still tells whether it has changed since
  const report = paymentFacts(order).paymentReport;
  const event =
    report?.state === "CHECKING" && report.amountInr === null && !report.extra
      ? await prisma.orderEvent.findFirst({ where: { orderId: order.id, type: "payment.reported" }, orderBy: { createdAt: "desc" }, select: { meta: true } })
      : null;
  const total = (event?.meta as { totalInr?: unknown } | null)?.totalInr;
  return { order, token: t, reportTotalInr: typeof total === "number" ? total : null };
}
