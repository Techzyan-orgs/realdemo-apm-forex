/**
 * Late / re-submitted KYC (customer, token-gated) and staff-entered KYC at the counter.
 * Both end with the SUBMIT_KYC transition; the admin then Approves through orderMachine.
 */
import type { Prisma } from "@prisma/client";
import { cashAcceptanceAllowed, checkCashAcceptance, checkLrs, type QuoteCompliance } from "@/lib/compliance";
import { prisma, num } from "@/lib/db";
import { IntakeError, assertKycValid, kycRecordData, parseKycValues, readDocuments, storeDocuments } from "@/lib/kycIntake";
import { applyTransition, lockOrder, toMachineOrder, transition } from "@/lib/orderMachine";
import { maskPan, normalizePan } from "@/lib/payIdentity";
import { aggregatePriorBuyInr } from "@/lib/quoteService";
import { roundToRupee, tcsAmount, tcsRatePercent, type PricingSettings, type Quote } from "@/lib/pricing";

/**
 * A PAN on file never changes silently. The customer's first KYC cannot replace the one given at
 * payment; staff at the counter, and a customer re-submitting a rejected KYC, can correct it, which
 * returns a note for the order history.
 */
export function checkPanChange(onFile: string | null, entered: string | undefined, who: { staff: boolean; firstKyc: boolean }): string | null {
  if (!onFile || !entered || normalizePan(entered) === normalizePan(onFile)) return null;
  if (who.firstKyc && !who.staff) {
    const message = `The PAN given at payment was ${maskPan(onFile)}. It cannot be replaced here; please contact us if it is wrong.`;
    throw new IntakeError(409, "PAN_ON_FILE", message, { pan: message });
  }
  return `PAN changed from ${maskPan(onFile)} to ${maskPan(normalizePan(entered))}`;
}

/**
 * PAY-1 again, now that the PAN and passport are known (an order placed without KYC was checked on
 * its own total only). Being over the limit never refuses the KYC: it rules out cash, which the
 * order page says (orderDto notices) and hand-over enforces with a fresh check.
 */
export function withCashCheck(snapshot: unknown, totalInr: number, priorInr: number): Prisma.InputJsonValue {
  const snap = (snapshot ?? {}) as { compliance?: Partial<QuoteCompliance> };
  const results = (snap.compliance?.results ?? []).filter((r) => r.ruleId !== "PAY-1");
  return {
    ...snap,
    compliance: { ...snap.compliance, results: [...results, checkCashAcceptance(totalInr, priorInr)], cashAtStoreAllowed: cashAcceptanceAllowed(totalInr, priorInr) },
  } as unknown as Prisma.InputJsonValue;
}

export async function submitKycForOrder(
  orderId: string,
  form: FormData,
  who: { staff: boolean; actorName: string; ip: string; userAgent: string },
) {
  const now = new Date();
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: { kyc: { include: { documents: { where: { superseded: false } } } } },
  });
  if (!order || !order.kyc) throw new IntakeError(404, "NOT_FOUND", "Order not found");
  if (who.staff && order.fulfilment !== "STORE_PICKUP")
    throw new IntakeError(409, "ILLEGAL_TRANSITION", "Counter KYC entry is only for Store Pickup orders.");

  const pre = transition(toMachineOrder(order), { type: "SUBMIT_KYC" });
  if (!pre.ok) throw new IntakeError(409, pre.code, pre.message);

  const v = parseKycValues(JSON.parse(String(form.get("kyc") ?? "{}")));
  v.mobile = v.mobile && who.staff ? v.mobile : order.mobile;
  if (order.side === "BUY") v.destination_country = v.destination_country ?? order.destinationCountry ?? undefined;
  if (order.fulfilment === "STORE_PICKUP") {
    v.store_id = v.store_id ?? order.storeId ?? undefined;
    v.pickup_date = v.pickup_date ?? order.pickupDate?.toISOString().slice(0, 10);
  }

  // a PAN given at payment stays unless it is corrected in the open (see checkPanChange)
  const panOnFile = order.kyc.pan;
  const panNote = checkPanChange(panOnFile, v.pan, { staff: who.staff, firstKyc: order.kyc.status === "NOT_SUBMITTED" });
  v.pan = v.pan ?? panOnFile ?? undefined;

  const files = await readDocuments(form);
  const present = new Set<string>([...order.kyc.documents.map((d) => d.type), ...files.map((f) => f.code)]);
  const ctx = {
    side: order.side as "BUY" | "SELL",
    fulfilment: order.fulfilment as "COURIER" | "STORE_PICKUP",
    purpose: order.purpose,
    grossInr: num(order.grossInr),
    usdEquivalent: num(order.usdEquivalent),
    now,
  };
  // staff entering KYC for an existing pickup slot may leave the past pickup date as is
  assertKycValid(v, ctx, present, { staff: who.staff });

  // TCS depends on the declared prior LRS (TAX-2); recompute with the order's own settings snapshot.
  const orderUpdate: Prisma.OrderUpdateInput = {
    pan: v.pan?.toUpperCase() ?? null,
    passportNumber: v.passport_number?.toUpperCase() ?? null,
    customerName: v.full_name ?? null,
    ...(v.travel_date ? { travelDate: new Date(`${v.travel_date}T00:00:00.000Z`) } : {}),
    ...(v.destination_country ? { destinationCountry: v.destination_country } : {}),
  };
  if (order.side === "BUY") {
    const s = order.settingsSnapshot as unknown as PricingSettings;
    const snap = order.quoteSnapshot as unknown as { quote?: Quote };
    const prior = Number(v.prior_lrs_inr ?? 0) || 0;
    const gross = num(order.grossInr);
    if (snap.quote?.usdRefRate) {
      const lrs = checkLrs(prior, gross, snap.quote.usdRefRate);
      if (lrs.status === "fail") throw new IntakeError(422, "COMPLIANCE", lrs.message, undefined, "CAP-2");
    }
    const tcs = tcsAmount({
      orderInr: gross,
      priorLrsInr: prior,
      thresholdInr: s.tcsThresholdInr,
      ratePercent: tcsRatePercent(order.purpose, s.tcsRates, order.purpose === "EDUCATION" && !!v.funded_by_education_loan),
    });
    if (tcs !== num(order.tcsInr)) {
      // on a paid order amountPaidInr stays as it was, so the difference shows up as a balance
      orderUpdate.tcsInr = tcs;
      orderUpdate.totalInr = roundToRupee(gross + num(order.serviceChargeInr) + num(order.gstInr) + tcs);
    }
    const priorCash = await aggregatePriorBuyInr({ pan: v.pan, passportNumber: v.passport_number }, order.id);
    orderUpdate.quoteSnapshot = withCashCheck(order.quoteSnapshot, Number(orderUpdate.totalInr ?? num(order.totalInr)), priorCash);
  }

  const stored = await storeDocuments(files);
  const data = kycRecordData(v, { ip: who.ip, userAgent: who.userAgent, now, enteredBy: who.staff ? "STAFF" : "CUSTOMER", withDeclarations: true });
  // one transaction: the payment-side facts checked above must still be true when the KYC is saved
  await prisma.$transaction(async (tx) => {
    await lockOrder(tx, order.id);
    const fresh = await tx.order.findUniqueOrThrow({ where: { id: order.id }, include: { kyc: { select: { pan: true } } } });
    if (fresh.status !== order.status || fresh.paymentStatus !== order.paymentStatus || fresh.kyc?.pan !== panOnFile)
      throw new IntakeError(409, "ORDER_CHANGED", "Your order was updated a moment ago. Please reload the page and submit again.");
    const replaced = stored.map((s) => s.type);
    if (replaced.length)
      await tx.kycDocument.updateMany({ where: { kycId: order.kyc!.id, type: { in: replaced }, superseded: false }, data: { superseded: true } });
    await tx.kycRecord.update({ where: { id: order.kyc!.id }, data: { ...data, documents: { create: stored } } });
    await tx.order.update({ where: { id: order.id }, data: orderUpdate });
    if (panNote) await tx.orderEvent.create({ data: { orderId: order.id, type: "kyc.pan_changed", message: panNote, actor: who.staff ? "ADMIN" : "CUSTOMER", meta: {} } });
    // compares the payer name and flags a balance if the order is already paid
    await applyTransition(
      order.id,
      { type: "SUBMIT_KYC" },
      { kind: who.staff ? "ADMIN" : "CUSTOMER", name: who.actorName, ip: who.ip },
      { meta: { documents: stored.length, enteredBy: who.staff ? "STAFF" : "CUSTOMER", resubmission: order.status === "KYC_REJECTED" }, tx },
    );
  });
  return { ref: order.ref };
}
