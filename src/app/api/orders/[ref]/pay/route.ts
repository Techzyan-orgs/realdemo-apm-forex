import type { Prisma } from "@prisma/client";
import { apiError, clientIp, json, validationError } from "@/lib/api";
import { audit } from "@/lib/audit";
import { prisma } from "@/lib/db";
import { IntakeError } from "@/lib/kycIntake";
import { applyTransition, canPayOnline, lockOrder } from "@/lib/orderMachine";
import { resolvePan } from "@/lib/payIdentity";
import { paymentProvider } from "@/lib/payments";
import { handleRouteError } from "@/lib/routeErrors";
import { payStartSchema, type OrderStatus } from "@/lib/schemas";
import { verifyOrderToken } from "@/lib/tokens";
import { num } from "@/lib/db";

export const dynamic = "force-dynamic";

/** Save a PAN entered at payment on the KYC record and the order. Never replaces one already on file. */
async function savePan(tx: Prisma.TransactionClient, orderId: string, pan: string, ip: string) {
  await lockOrder(tx, orderId);
  const saved = await tx.kycRecord.updateMany({ where: { orderId, OR: [{ pan: null }, { pan: "" }] }, data: { pan } });
  if (saved.count !== 1) throw new IntakeError(409, "PAN_ON_FILE", "A PAN is already on file for this order. Please reload the page.");
  await tx.order.update({ where: { id: orderId }, data: { pan } });
  await tx.orderEvent.create({ data: { orderId, type: "kyc.pan_added", message: "PAN provided at payment", actor: "CUSTOMER", meta: {} } });
  await audit(tx, { actor: "customer", action: "order.pan_added", entity: "Order", entityId: orderId, ip });
}

/**
 * POST /api/orders/[ref]/pay {token, payer_name, payer_confirmed, pan?} - starts payment.
 * Works before or after KYC (not while a rejected KYC waits for re-submission). PAN rules:
 * lib/payIdentity.ts. A payer name that differs from the KYC is accepted and flagged for staff (PAY-2).
 */
export async function POST(req: Request, { params }: { params: Promise<{ ref: string }> }) {
  const { ref } = await params;
  const parsed = payStartSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return validationError(parsed.error);
  const order = await prisma.order.findUnique({ where: { ref: ref.toUpperCase() }, include: { kyc: true } });
  if (!order || !verifyOrderToken(order.ref, order.mobile, parsed.data.token)) return apiError(404, "NOT_FOUND", "Order not found.");

  const payable = canPayOnline({
    side: order.side as "BUY" | "SELL",
    status: order.status as OrderStatus,
    paymentStatus: order.paymentStatus as "NOT_DUE" | "PENDING" | "PAID",
  });
  if (!payable)
    return apiError(
      409,
      "NOT_PAYABLE",
      order.paymentStatus === "PAID" ? "This order is already paid."
      : order.status === "KYC_REJECTED" ? "Please re-upload your KYC before paying."
      : "This order cannot be paid online.",
    );
  const amountInr = num(order.totalInr);
  if (parsed.data.amount_inr !== undefined && parsed.data.amount_inr !== amountInr)
    return apiError(409, "AMOUNT_CHANGED", "The amount payable has changed. Please reload the page and check it before paying.");

  const pan = resolvePan({ residentialStatus: order.kyc?.residentialStatus, panOnFile: order.kyc?.pan || order.pan, entered: parsed.data.pan });
  if (!pan.ok) return apiError(422, "COMPLIANCE", pan.message, { rule_id: "KYC-1", fields: { pan: pan.message } });

  try {
    const provider = paymentProvider();
    const session = await provider.start({
      orderRef: order.ref,
      amountInr,
      payerName: parsed.data.payer_name,
      returnUrl: `${process.env.NEXT_PUBLIC_SITE_URL ?? ""}/order/${order.ref}`,
    });
    const ip = clientIp(req);
    if (session.immediatelyPaid) {
      await prisma.$transaction(async (tx) => {
        if (pan.newPan) await savePan(tx, order.id, pan.newPan, ip);
        await applyTransition(
          order.id,
          { type: "MARK_PAID", amountInr, payerName: parsed.data.payer_name },
          { kind: "CUSTOMER", name: "customer", ip },
          {
            order: {
              paymentReference: session.sessionId,
              payerAccount: session.payerAccount ?? null,
            },
            meta: { provider: session.provider, reference: session.sessionId },
            tx,
          },
        );
      });
      return json({ status: "PAID", provider: session.provider });
    }
    await prisma.$transaction(async (tx) => {
      if (pan.newPan) await savePan(tx, order.id, pan.newPan, ip);
      await tx.order.update({ where: { id: order.id }, data: { payerName: parsed.data.payer_name, paymentReference: session.sessionId } });
    });
    return json({ status: "REDIRECT", redirectUrl: session.redirectUrl, provider: session.provider });
  } catch (e) {
    return handleRouteError(e);
  }
}
