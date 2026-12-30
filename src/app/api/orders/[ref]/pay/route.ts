import type { Prisma } from "@prisma/client";
import { apiError, clientIp, json, validationError } from "@/lib/api";
import { audit } from "@/lib/audit";
import { prisma } from "@/lib/db";
import { IntakeError } from "@/lib/kycIntake";
import { applyTransition, canPayOnline } from "@/lib/orderMachine";
import { isKycName, resolvePan } from "@/lib/payIdentity";
import { paymentProvider } from "@/lib/payments";
import { handleRouteError } from "@/lib/routeErrors";
import { payStartSchema, type KycStatus, type OrderStatus } from "@/lib/schemas";
import { verifyOrderToken } from "@/lib/tokens";
import { num } from "@/lib/db";

export const dynamic = "force-dynamic";

/** Save a PAN entered at payment on the KYC record and the order. Never replaces one already on file. */
async function savePan(tx: Prisma.TransactionClient, orderId: string, pan: string, ip: string) {
  const saved = await tx.kycRecord.updateMany({ where: { orderId, OR: [{ pan: null }, { pan: "" }] }, data: { pan } });
  if (saved.count !== 1) throw new IntakeError(409, "PAN_ON_FILE", "A PAN is already on file for this order. Please reload the page.");
  await tx.order.update({ where: { id: orderId }, data: { pan } });
  await tx.orderEvent.create({ data: { orderId, type: "kyc.pan_added", message: "PAN provided at payment", actor: "CUSTOMER", meta: {} } });
  await audit(tx, { actor: "customer", action: "order.pan_added", entity: "Order", entityId: orderId, ip });
}

/**
 * POST /api/orders/[ref]/pay {token, payer_name, payer_confirmed, pan?} - starts payment.
 * KYC must be APPROVED, the payer must be the applicant (PAY-2), and a resident needs a PAN.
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
    kycStatus: (order.kyc?.status ?? "NOT_SUBMITTED") as KycStatus,
    paymentStatus: order.paymentStatus as "NOT_DUE" | "PENDING" | "PAID",
  });
  if (!payable) return apiError(409, "NOT_PAYABLE", "Online payment is available only after KYC approval.");

  const pan = resolvePan({ residentialStatus: order.kyc?.residentialStatus, panOnFile: order.kyc?.pan || order.pan, entered: parsed.data.pan });
  if (!pan.ok) return apiError(422, "COMPLIANCE", pan.message, { rule_id: "KYC-1", fields: { pan: pan.message } });

  if (!isKycName(parsed.data.payer_name, order.kyc?.fullName))
    return apiError(422, "COMPLIANCE", "Payment must be made from the applicant's own account. The payer name must match the KYC name.", {
      rule_id: "PAY-2",
      fields: { payer_name: "Must match the name on your KYC" },
    });

  try {
    const provider = paymentProvider();
    const session = await provider.start({
      orderRef: order.ref,
      amountInr: num(order.totalInr),
      payerName: parsed.data.payer_name,
      returnUrl: `${process.env.NEXT_PUBLIC_SITE_URL ?? ""}/order/${order.ref}`,
    });
    const ip = clientIp(req);
    if (session.immediatelyPaid) {
      await prisma.$transaction(async (tx) => {
        if (pan.newPan) await savePan(tx, order.id, pan.newPan, ip);
        await applyTransition(
          order.id,
          { type: "MARK_PAID" },
          { kind: "CUSTOMER", name: "customer", ip },
          {
            order: {
              paymentReference: session.sessionId,
              payerName: parsed.data.payer_name.trim(),
              payerAccount: session.payerAccount ?? null,
              payerMatchesApplicant: true,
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
      await tx.order.update({ where: { id: order.id }, data: { payerName: parsed.data.payer_name.trim(), paymentReference: session.sessionId } });
    });
    return json({ status: "REDIRECT", redirectUrl: session.redirectUrl, provider: session.provider });
  } catch (e) {
    return handleRouteError(e);
  }
}
