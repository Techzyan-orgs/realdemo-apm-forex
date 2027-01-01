/**
 * Late / re-submitted KYC (customer, token-gated) and staff-entered KYC: at the counter for Store
 * Pickup, or from the courier's door check for a dispatched courier order.
 * Both end with the SUBMIT_KYC transition; the admin then Approves through orderMachine.
 */
import type { Prisma } from "@prisma/client";
import { cashAcceptanceAllowed, checkCashAcceptance, checkLrs, panRequired, residencyFromLabel, type QuoteCompliance } from "@/lib/compliance";
import { prisma, num } from "@/lib/db";
import { IntakeError, assertKycValid, kycRecordData, parseKycValues, readDocuments, withStoredDocuments } from "@/lib/kycIntake";
import { staffCanEnterKyc } from "@/lib/staffKyc";
import { applyTransition, lockOrder, toMachineOrder, transition } from "@/lib/orderMachine";
import { ADDRESS_KEYS, addressColumns, addressFields, formatAddress, hasAddress, sameAddress, type StoredAddress } from "@/lib/deliveryAddress";
import { decideIdentity } from "@/lib/identity";
import { formatDate } from "@/lib/format";
import type { KycValues } from "@/lib/kycValidation";
import { assertOtpVerified, consumeOtp } from "@/lib/otp";
import { paidPan, reuseDocuments, savedDetailsEnabled, savedForSubmit, savedPerson, savedUseEvent, staleDocuments, usesSaved } from "@/lib/savedDetails";
import { aggregatePriorBuyInr } from "@/lib/quoteService";
import { roundToRupee, tcsAmount, tcsRatePercent, type PricingSettings, type Quote } from "@/lib/pricing";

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

/**
 * Courier: the delivery address changed in a later KYC. Before dispatch it is saved with a note for the
 * history. After dispatch the parcel is already on its way there, so the customer cannot change it;
 * staff can, again with a note.
 */
function addressChange(order: { fulfilment: string; status: string; kyc: StoredAddress }, v: KycValues, staff: boolean): string | null {
  const before = formatAddress(order.kyc);
  if (order.fulfilment !== "COURIER" || !before) return null;
  const next = addressColumns(v);
  if (sameAddress(order.kyc, next)) return null;
  const sent = order.status === "DISPATCHED";
  if (sent && !staff) {
    const message = `Your order is already on its way to ${before}. Please contact us if this address is wrong.`;
    throw new IntakeError(409, "ADDRESS_LOCKED", message, { address_line1: message });
  }
  return `Delivery address changed${sent ? " after dispatch" : ""} from ${before} to ${formatAddress(next)}`;
}

const dayKey = (d: Date | null) => d?.toISOString().slice(0, 10) ?? null;

/** Store Pickup: a store or date chosen in the KYC form that differs from the order, with a note for the history. */
async function pickupChange(order: { fulfilment: string; storeId: string | null; pickupDate: Date | null }, v: KycValues) {
  if (order.fulfilment !== "STORE_PICKUP") return null;
  const storeChanged = !!v.store_id && v.store_id !== order.storeId;
  const dateChanged = !!v.pickup_date && v.pickup_date !== dayKey(order.pickupDate);
  if (!storeChanged && !dateChanged) return null;
  const notes: string[] = [];
  const data: Prisma.OrderUpdateInput = {};
  if (dateChanged) {
    data.pickupDate = new Date(`${v.pickup_date}T00:00:00.000Z`);
    notes.push(`Pickup date changed${order.pickupDate ? ` from ${formatDate(order.pickupDate)}` : ""} to ${formatDate(data.pickupDate)}`);
  }
  if (storeChanged) {
    const stores = await prisma.store.findMany({ where: { id: { in: [v.store_id!, order.storeId ?? ""] } }, select: { id: true, name: true } });
    const name = (id: string | null | undefined) => stores.find((s) => s.id === id)?.name;
    if (!name(v.store_id)) throw new IntakeError(400, "VALIDATION", "Choose a store for pickup.", { store_id: "Choose a store" });
    data.store = { connect: { id: v.store_id } };
    notes.push(`Pickup store changed${name(order.storeId) ? ` from ${name(order.storeId)}` : ""} to ${name(v.store_id)}`);
  }
  return { data, note: notes.join(". ") };
}

export async function submitKycForOrder(
  orderId: string,
  form: FormData,
  by: { staff: boolean; actorName: string; ip: string; userAgent: string },
) {
  const now = new Date();
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: { extraPayments: true, kyc: { include: { documents: { where: { superseded: false } } } } },
  });
  if (!order || !order.kyc) throw new IntakeError(404, "NOT_FOUND", "Order not found");
  const atDoor = order.fulfilment === "COURIER";
  if (by.staff && !staffCanEnterKyc({ fulfilment: order.fulfilment, status: order.status, kycStatus: order.kyc.status }) && atDoor)
    throw new IntakeError(409, "ILLEGAL_TRANSITION", "Staff can enter the KYC of a courier order only after dispatch, from the documents checked at the door.");

  const pre = transition(toMachineOrder(order), { type: "SUBMIT_KYC" });
  if (!pre.ok) throw new IntakeError(409, pre.code, pre.message);

  // saved details need a fresh OTP for this order's number; it is used up with the submission below
  const otpField = form.get("otp");
  const otpProof = typeof otpField === "string" ? otpField : null;
  const wantsSaved = !by.staff && usesSaved(form);
  // switched off since the form was opened: savedForSubmit() says so, and the form clears them
  if (wantsSaved && savedDetailsEnabled()) await assertOtpVerified(otpProof, order.mobile, now);
  if (wantsSaved && order.kyc.submittedAt) throw new IntakeError(409, "NOT_OFFERED", "Saved details can only be used for the first KYC of an order. Please reload the page.");
  const saved = wantsSaved ? await savedForSubmit(form, order.mobile, order.id) : null;

  const v = parseKycValues(JSON.parse(String(form.get("kyc") ?? "{}")));
  v.mobile = v.mobile && by.staff ? v.mobile : order.mobile;
  if (order.side === "BUY") v.destination_country = v.destination_country ?? order.destinationCountry ?? undefined;
  if (by.staff && order.side === "BUY") {
    // given by the customer at payment; the staff form may not show them, so blank never erases them
    v.travel_date = v.travel_date ?? dayKey(order.travelDate) ?? undefined;
    v.return_date = v.return_date ?? dayKey(order.kyc.returnDate) ?? undefined;
    v.ticket_pnr_or_number = v.ticket_pnr_or_number ?? order.kyc.ticketPnrOrNumber ?? undefined;
  }
  if (by.staff && atDoor && hasAddress(order.kyc) && ADDRESS_KEYS.every((k) => !v[k])) Object.assign(v, addressFields(order.kyc));
  if (order.fulfilment === "STORE_PICKUP") {
    v.store_id = v.store_id ?? order.storeId ?? undefined;
    v.pickup_date = v.pickup_date ?? dayKey(order.pickupDate) ?? undefined;
  }

  // whose KYC is this? Decides which stored numbers, documents and links may be used (lib/identity.ts)
  const own = order.kyc.submittedAt ? order.kyc : null;
  const panOnFile = order.kyc.pan;
  const who = decideIdentity({
    now: { name: v.full_name, pan: v.pan, passport: v.passport_number, payout: v.payout_account_number, payoutAsked: v.payout_mode === "BANK_TRANSFER_PAYOUT" },
    panNeeded: panRequired(order.side as "BUY" | "SELL", residencyFromLabel(v.residential_status), num(order.grossInr)),
    staff: by.staff,
    own: own && { name: own.fullName, pan: own.pan, passport: own.passportNumber, payout: own.payoutAccountNumber },
    paid: await paidPan(order),
    saved: saved && savedPerson(saved, now),
  });
  if (!who.ok) throw new IntakeError(409, who.code, who.message, who.fields);
  Object.assign(v, { pan: who.pan, passport_number: who.passport, payout_account_number: who.payout });

  const files = await readDocuments(form);
  const reuse = saved ? reuseDocuments(saved, v, new Set(files.map((f) => f.code)), now) : null;
  const trip = { destination: order.destinationCountry, date: dayKey(order.travelDate) };
  const stale = own ? staleDocuments(own, trip, v, who.keepDocuments, now) : {};
  const present = new Set<string>([...order.kyc.documents.map((d) => d.type).filter((t) => !stale[t]), ...files.map((f) => f.code), ...(reuse?.map((d) => d.type) ?? [])]);
  const ctx = {
    side: order.side as "BUY" | "SELL",
    fulfilment: order.fulfilment as "COURIER" | "STORE_PICKUP",
    purpose: order.purpose,
    grossInr: num(order.grossInr),
    usdEquivalent: num(order.usdEquivalent),
    now,
  };
  // staff entering KYC for an existing pickup slot may leave the past pickup date as is
  assertKycValid(v, ctx, present, { staff: by.staff, bookedPickupDate: dayKey(order.pickupDate), docReasons: stale });
  const pickup = await pickupChange(order, v);
  const addressNote = addressChange({ fulfilment: order.fulfilment, status: order.status, kyc: order.kyc }, v, by.staff);

  // TCS depends on the declared prior LRS (TAX-2); recompute with the order's own settings snapshot.
  const orderUpdate: Prisma.OrderUpdateInput = {
    pan: v.pan?.toUpperCase() ?? null,
    passportNumber: v.passport_number?.toUpperCase() ?? null,
    customerName: v.full_name ?? null,
    ...(v.travel_date ? { travelDate: new Date(`${v.travel_date}T00:00:00.000Z`) } : {}),
    ...(v.destination_country ? { destinationCountry: v.destination_country } : {}),
    ...pickup?.data,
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

  // another name: nothing of the saved details is in this KYC, so it is not linked to the earlier order
  const returning = who.useSaved ? saved : null;
  const data = kycRecordData(v, { ip: by.ip, userAgent: by.userAgent, now, enteredBy: by.staff ? "STAFF" : "CUSTOMER", recordedAt: atDoor ? "door" : "counter", withDeclarations: true });
  // one transaction: the payment-side facts checked above must still be true when the KYC is saved
  await withStoredDocuments(files, { mobile: order.mobile, ref: order.ref }, (uploaded) => prisma.$transaction(async (tx) => {
    const stored = [...uploaded, ...(reuse ?? [])];
    await lockOrder(tx, order.id);
    if (saved) await consumeOtp(tx, otpProof, order.mobile, now);
    const fresh = await tx.order.findUniqueOrThrow({ where: { id: order.id }, include: { kyc: { select: { pan: true, addressLine1: true, addressLine2: true, city: true, state: true, pincode: true } } } });
    if (fresh.status !== order.status || fresh.paymentStatus !== order.paymentStatus || fresh.kyc?.pan !== panOnFile || !sameAddress(fresh.kyc, order.kyc!))
      throw new IntakeError(409, "ORDER_CHANGED", "Your order was updated a moment ago. Please reload the page and submit again.");
    // the files of a type are replaced as a set: the form says so, and nothing is deleted (AML-1)
    const replaced = [...stored.map((s) => s.type), ...Object.keys(stale)];
    if (replaced.length)
      await tx.kycDocument.updateMany({ where: { kycId: order.kyc!.id, type: { in: replaced }, superseded: false }, data: { superseded: true } });
    await tx.kycRecord.update({ where: { id: order.kyc!.id }, data: { ...data, savedFromOrderId: returning ? returning.source.details.order.id : who.keepLink ? undefined : null, documents: { create: stored } } });
    await tx.order.update({ where: { id: order.id }, data: orderUpdate });
    for (const n of who.notes) await tx.orderEvent.create({ data: { orderId: order.id, ...n, actor: by.staff ? "ADMIN" : "CUSTOMER", meta: {} } });
    if (pickup) await tx.orderEvent.create({ data: { orderId: order.id, type: "order.pickup_changed", message: pickup.note, actor: by.staff ? "ADMIN" : "CUSTOMER", meta: {} } });
    if (addressNote) await tx.orderEvent.create({ data: { orderId: order.id, type: "order.address_changed", message: addressNote, actor: by.staff ? "ADMIN" : "CUSTOMER", meta: {} } });
    if (returning && reuse) await tx.orderEvent.create({ data: { orderId: order.id, ...savedUseEvent(returning, reuse) } });
    // compares the payer name and flags a balance if the order is already paid
    await applyTransition(
      order.id,
      { type: "SUBMIT_KYC" },
      { kind: by.staff ? "ADMIN" : "CUSTOMER", name: by.actorName, ip: by.ip },
      { meta: { documents: stored.length, enteredBy: by.staff ? "STAFF" : "CUSTOMER", resubmission: order.kyc!.status === "REJECTED" }, tx },
    );
  }));
  return { ref: order.ref };
}
