import { COMPLIANCE } from "@/config/compliance";
import { apiError, clientIp, json, validationError } from "@/lib/api";
import { prisma } from "@/lib/db";
import { applyTransition, TransitionError } from "@/lib/orderMachine";
import { rateLimit } from "@/lib/rateLimit";
import { handleRouteError } from "@/lib/routeErrors";
import { payReportSchema } from "@/lib/schemas";
import { verifyOrderToken } from "@/lib/tokens";

export const dynamic = "force-dynamic";

/**
 * POST /api/orders/[ref]/pay/report {token, amount_inr?, reference?, attempt?} - the customer says they paid by UPI, or
 * adds or corrects the reference while we check. Only their word: staff mark the order paid. Sending it again is harmless.
 * "Done" does not say how much was paid, so it has no amount_inr (a page opened before that change still sends what it
 * showed). On a paid order this reports another payment, with its amount: CHECKING, or PAID if it is one we have already.
 */
export async function POST(req: Request, { params }: { params: Promise<{ ref: string }> }) {
  const { ref } = await params;
  const parsed = payReportSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return validationError(parsed.error);
  const { token, amount_inr, reference, attempt } = parsed.data;
  const order = await prisma.order.findUnique({ where: { ref: ref.toUpperCase() }, select: { id: true, ref: true, mobile: true } });
  if (!order || !verifyOrderToken(order.ref, order.mobile, token)) return apiError(404, "NOT_FOUND", "Order not found.");
  if (!rateLimit(`pay-report:${order.id}`, COMPLIANCE.rateLimits.paymentReport).ok)
    return apiError(429, "RATE_LIMITED", "You sent this several times already. Please wait a few minutes, or call us. Please do not pay again.");
  try {
    const { result } = await applyTransition(order.id, { type: "REPORT_PAYMENT", amountInr: amount_inr ?? null, reference, attempt }, { kind: "CUSTOMER", name: "customer", ip: clientIp(req) });
    return json({ status: result.ok && result.reportSettled ? "PAID" : "CHECKING" });
  } catch (e) {
    // pressed twice, in a second tab, or after staff already found the money: nothing is left to do
    if (e instanceof TransitionError && e.code === "ALREADY_REPORTED") return json({ status: "CHECKING" });
    if (e instanceof TransitionError && e.code === "ALREADY_PAID") return json({ status: "PAID" });
    return handleRouteError(e);
  }
}
