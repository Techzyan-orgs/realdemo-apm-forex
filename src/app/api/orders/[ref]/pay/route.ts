import type { Prisma } from "@prisma/client";
import { apiError, clientIp, json, validationError } from "@/lib/api";
import { audit } from "@/lib/audit";
import { saveAddress } from "@/lib/addressSave";
import { addressErrors, needsAddress } from "@/lib/deliveryAddress";
import { prisma } from "@/lib/db";
import { IntakeError } from "@/lib/kycIntake";
import { applyTransition, canPayOnline, lockOrder } from "@/lib/orderMachine";
import { decidePayerPan } from "@/lib/identity";
import { resolvePan } from "@/lib/payIdentity";
import { paymentFacts } from "@/lib/paymentFacts";
import { paymentProvider } from "@/lib/payments";
import { handleRouteError } from "@/lib/routeErrors";
import { payStartSchema, type OrderStatus } from "@/lib/schemas";
import { configuredSiteUrl } from "@/lib/siteUrl";
import { verifyOrderToken } from "@/lib/tokens";
import { num } from "@/lib/db";
import { formatDate } from "@/lib/format";
import { paidPan, savedForPayment, type SavedForPayment } from "@/lib/savedDetails";
import { travelErrors, travelStep } from "@/lib/travelDetails";

export const dynamic = "force-dynamic";

/**
 * Save a PAN entered at payment, with the name it belongs to. It replaces only one left by an earlier
 * payment attempt under another name (`replaces`), never one from a KYC.
 */
async function savePan(tx: Prisma.TransactionClient, orderId: string, pan: string, panName: string, replaces: string | null, from: SavedForPayment | null, ip: string) {
  await lockOrder(tx, orderId);
  const saved = await tx.kycRecord.updateMany({ where: { orderId, OR: [{ pan: null }, { pan: "" }, ...(replaces ? [{ pan: replaces, submittedAt: null }] : [])] }, data: { pan } });
  if (saved.count !== 1) throw new IntakeError(409, "PAN_ON_FILE", "A PAN is already on file for this order. Please reload the page.");
  await tx.order.update({ where: { id: orderId }, data: { pan } });
  await tx.orderEvent.create({ data: { orderId, type: "kyc.pan_added", message: from ? `PAN used at payment from the customer's saved details (order ${from.ref})` : "PAN provided at payment", actor: "CUSTOMER", meta: { panName, ...(from ? { savedFrom: from.ref } : {}) } } });
  await audit(tx, { actor: "customer", action: "order.pan_added", entity: "Order", entityId: orderId, ip });
}

const day = (d: Date | null | undefined) => d?.toISOString().slice(0, 10) ?? null;
const utc = (key: string) => new Date(`${key}T00:00:00.000Z`);

/** Save the travel details asked before the payment. Refused if a KYC or another tab got there first. */
async function saveTravel(tx: Prisma.TransactionClient, orderId: string, t: { travel_date: string; return_date?: string; ticket_number?: string }, seen: Date | null, ip: string) {
  await lockOrder(tx, orderId);
  const fresh = await tx.order.findUniqueOrThrow({ where: { id: orderId }, select: { travelDate: true, kyc: { select: { status: true } } } });
  if (day(fresh.travelDate) !== day(seen) || (fresh.kyc && fresh.kyc.status !== "NOT_SUBMITTED"))
    throw new IntakeError(409, "ORDER_CHANGED", "Your order was updated a moment ago. Please reload the page.");
  await tx.order.update({ where: { id: orderId }, data: { travelDate: utc(t.travel_date) } });
  await tx.kycRecord.updateMany({
    where: { orderId },
    data: { travelDate: utc(t.travel_date), returnDate: t.return_date ? utc(t.return_date) : null, ticketPnrOrNumber: t.ticket_number ?? null },
  });
  await tx.orderEvent.create({ data: { orderId, type: "order.travel_added", message: `Travel details given at payment (departure ${formatDate(utc(t.travel_date))})`, actor: "CUSTOMER", meta: {} } });
  await audit(tx, { actor: "customer", action: "order.travel_added", entity: "Order", entityId: orderId, ip });
}

/**
 * Before the customer is shown how to pay by UPI: keep the name, so that a reload (or coming back from the UPI
 * app) opens the same page. Nothing is paid or reported yet.
 */
async function saveUpiStart(tx: Prisma.TransactionClient, orderId: string, payerName: string, amountInr: number, ip: string) {
  await lockOrder(tx, orderId);
  const fresh = await tx.order.findUniqueOrThrow({ where: { id: orderId }, include: { kyc: true, extraPayments: true } });
  if (fresh.paymentStatus === "PAID" || paymentFacts(fresh).paymentReport?.state === "CHECKING" || num(fresh.totalInr) !== amountInr)
    throw new IntakeError(409, "ORDER_CHANGED", "Your order was updated a moment ago. Please reload the page.");
  if (fresh.paymentReportName === payerName) return;
  await tx.order.update({ where: { id: orderId }, data: { paymentReportName: payerName } });
  await tx.orderEvent.create({ data: { orderId, type: "payment.started", message: `Customer opened the UPI payment page (payer: ${payerName})`, actor: "CUSTOMER", meta: { payerName, amountInr } } });
  await audit(tx, { actor: "customer", action: "order.payment_started", entity: "Order", entityId: orderId, ip });
}

/**
 * POST /api/orders/[ref]/pay {token, payer_name, payer_confirmed, pan?, travel_date?, return_date?, ticket_number?, address_line1?, ...} - starts payment.
 * Works before or after KYC (not while a rejected KYC waits for re-submission). An order placed with
 * "Skip" gives its travel details here first (lib/travelDetails.ts), and for Courier the delivery
 * address (lib/deliveryAddress.ts). PAN rules:
 * lib/payIdentity.ts. A payer name that differs from the KYC is accepted and flagged for staff (PAY-2).
 * By UPI (the live site) this only saves the details: the page then shows the QR code, and the customer
 * reports the payment with POST .../pay/report.
 */
export async function POST(req: Request, { params }: { params: Promise<{ ref: string }> }) {
  const { ref } = await params;
  const parsed = payStartSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return validationError(parsed.error);
  const order = await prisma.order.findUnique({ where: { ref: ref.toUpperCase() }, include: { kyc: true, extraPayments: true } });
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
  if (paymentFacts(order).paymentReport?.state === "CHECKING")
    return apiError(409, "PAYMENT_REPORTED", "You already told us that you paid. We are checking it. Please do not pay again.");
  const amountInr = num(order.totalInr);
  if (parsed.data.amount_inr !== undefined && parsed.data.amount_inr !== amountInr)
    return apiError(409, "AMOUNT_CHANGED", "The amount payable has changed. Please reload the page and check it before paying.");

  const step = travelStep({ travelDate: day(order.travelDate), kycSubmitted: !!order.kyc && order.kyc.status !== "NOT_SUBMITTED" });
  if (step.kind === "PASSED") return apiError(422, "COMPLIANCE", step.message, { rule_id: "ELIG-3" });
  const { travel_date, return_date, ticket_number } = parsed.data;
  if (step.kind === "ASK") {
    const errors = travelErrors({ travel_date, return_date }, day(order.pickupDate));
    const first = Object.values(errors)[0];
    if (first) return apiError(422, "COMPLIANCE", first, { rule_id: "ELIG-3", fields: errors as Record<string, string> });
  }
  const travel = step.kind === "ASK" ? { travel_date: travel_date!, return_date, ticket_number } : null;

  const { address_line1, address_line2, city, state, pincode } = parsed.data;
  const address = needsAddress(order) ? { address_line1, address_line2, city, state, pincode } : null;
  if (address) {
    const errors = addressErrors(address);
    if (Object.keys(errors).length)
      return apiError(400, "VALIDATION", "Enter the address where we should deliver your forex.", { fields: errors as Record<string, string> });
  }

  // the masked PAN from an earlier order, left as it was; looked up again by this order's own number
  const panOnFile = order.kyc?.pan || order.pan;
  const saved = parsed.data.saved_pan && !parsed.data.pan && !panOnFile ? await savedForPayment(order) : null;
  if (parsed.data.saved_pan && !parsed.data.pan && !panOnFile && (!saved?.pan || saved.version !== parsed.data.saved_pan))
    return apiError(409, "SAVED_CHANGED", "Your saved details have changed. Please reload the page and check your PAN.");
  // the PAN must be this payer's (lib/identity.ts)
  const earlier = panOnFile ? await paidPan(order) : null;
  const choice = decidePayerPan({
    payer: parsed.data.payer_name,
    entered: parsed.data.pan,
    onFile: panOnFile ? { pan: panOnFile, name: earlier?.name ?? null, fromKyc: !earlier } : null,
    saved: saved?.pan ? { pan: saved.pan, name: saved.name } : null,
  });
  if (!choice.ok) return apiError(422, "PAN_OTHER_NAME", choice.message, { rule_id: "PAY-2", fields: { pan: choice.message } });
  const pan = resolvePan({ residentialStatus: order.kyc?.residentialStatus, panOnFile: choice.replace ? null : panOnFile, entered: choice.entered });
  if (!pan.ok) return apiError(422, "COMPLIANCE", pan.message, { rule_id: "KYC-1", fields: { pan: pan.message } });

  try {
    const provider = paymentProvider();
    const session = await provider.start({
      orderRef: order.ref,
      amountInr,
      payerName: parsed.data.payer_name,
      returnUrl: `${configuredSiteUrl()}/order/${order.ref}`,
    });
    const ip = clientIp(req);
    if (session.immediatelyPaid) {
      await prisma.$transaction(async (tx) => {
        if (travel) await saveTravel(tx, order.id, travel, order.travelDate, ip);
        if (address) await saveAddress(tx, order.id, address, "at payment", ip);
        if (pan.newPan) await savePan(tx, order.id, pan.newPan, parsed.data.payer_name, choice.replace ? panOnFile : null, saved, ip);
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
    if (session.reported) {
      await prisma.$transaction(async (tx) => {
        await saveUpiStart(tx, order.id, parsed.data.payer_name, amountInr, ip);
        if (travel) await saveTravel(tx, order.id, travel, order.travelDate, ip);
        if (address) await saveAddress(tx, order.id, address, "at payment", ip);
        if (pan.newPan) await savePan(tx, order.id, pan.newPan, parsed.data.payer_name, choice.replace ? panOnFile : null, saved, ip);
      });
      return json({ status: "SHOW_UPI", provider: session.provider });
    }
    await prisma.$transaction(async (tx) => {
      if (travel) await saveTravel(tx, order.id, travel, order.travelDate, ip);
      if (address) await saveAddress(tx, order.id, address, "at payment", ip);
      if (pan.newPan) await savePan(tx, order.id, pan.newPan, parsed.data.payer_name, choice.replace ? panOnFile : null, saved, ip);
      await tx.order.update({ where: { id: order.id }, data: { payerName: parsed.data.payer_name, paymentReference: session.sessionId } });
    });
    return json({ status: "REDIRECT", redirectUrl: session.redirectUrl, provider: session.provider });
  } catch (e) {
    return handleRouteError(e);
  }
}
