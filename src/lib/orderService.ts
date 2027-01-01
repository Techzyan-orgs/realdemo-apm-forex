/**
 * Order creation (POST /api/orders). Re-validates everything server-side, re-prices via buildQuote,
 * runs compliance checks, requires a verified mobile (src/lib/otp.ts) unless codes are switched off, and writes Order + lines + KycRecord + documents + events in one transaction.
 */
import type { Prisma } from "@prisma/client";
import { COMPLIANCE } from "@/config/compliance";
import { amlFlags, effectiveCashCapUsd } from "@/lib/compliance";
import { prisma } from "@/lib/db";
import {
  IntakeError,
  assertKycValid,
  assertSkipValid,
  kycRecordData,
  parseJsonField,
  parseKycValues,
  readDocuments,
  withStoredDocuments,
  type StoredDoc,
} from "@/lib/kycIntake";
import { nextOrderRef } from "@/lib/orderRef";
import { assertOtpVerified, consumeOtp } from "@/lib/otp";
import { mobileEvent } from "@/lib/mobileVerified";
import { otpOn } from "@/lib/otpEnv";
import { buildQuote } from "@/lib/quoteService";
import { decideIdentity } from "@/lib/identity";
import { reuseDocuments, savedForSubmit, savedPerson, savedUseEvent } from "@/lib/savedDetails";
import { SUPPORT_PHONES } from "@/lib/site";
import { orderPanError } from "@/lib/kycValidation";
import { orderDraftSchema } from "@/lib/schemas";
import { keyedHash, orderToken } from "@/lib/tokens";
import { zodFields } from "@/lib/api";

export type CreateOrderMeta = { ip: string; userAgent: string; now?: Date };

/** AML-1: another order by the same PAN / passport / mobile within the repeat window. */
export async function hasRecentRelatedOrder(ids: { pan?: string | null; passport?: string | null; mobile: string }, excludeId?: string) {
  const since = new Date(Date.now() - COMPLIANCE.aml.repeatWindowDays * 86400000);
  const or: Prisma.OrderWhereInput[] = [{ mobile: ids.mobile }];
  if (ids.pan) or.push({ pan: ids.pan.toUpperCase() });
  if (ids.passport) or.push({ passportNumber: ids.passport.toUpperCase() });
  const n = await prisma.order.count({
    where: { createdAt: { gte: since }, status: { not: "CANCELLED" }, OR: or, ...(excludeId ? { id: { not: excludeId } } : {}) },
  });
  return n > 0;
}

/** Only a keyed hash of the address is kept, with the "order.created" event. */
const addressHash = (ip: string) => keyedHash("order-ip", ip);

/**
 * How many orders one number and one address may place in an hour. Counted before anything is stored and
 * without a lock: a few requests at the same moment can go over it, which the limit per instance then ends.
 */
async function assertOrderLimits(mobile: string, ip: string, now: Date) {
  if (process.env.DISABLE_RATE_LIMIT === "true") return;
  const { windowMs, maxPerMobile, maxPerIp } = COMPLIANCE.orderLimits;
  const createdAt = { gt: new Date(now.getTime() - windowMs) };
  const [forMobile, forIp] = await Promise.all([
    prisma.order.count({ where: { mobile, createdAt } }),
    prisma.orderEvent.count({ where: { type: "order.created", order: { createdAt }, meta: { path: ["from"], equals: addressHash(ip) } } }),
  ]);
  if (forMobile >= maxPerMobile || forIp >= maxPerIp)
    throw new IntakeError(429, "RATE_LIMITED", `Too many orders were placed ${forMobile >= maxPerMobile ? "with this mobile number" : "from this network"} in the last hour. Please try again later, or call the store.`);
}

export async function createOrder(form: FormData, meta: CreateOrderMeta) {
  const now = meta.now ?? new Date();
  const draftParsed = orderDraftSchema.safeParse(parseJsonField(form, "draft"));
  if (!draftParsed.success) throw new IntakeError(400, "VALIDATION", "Your order details are incomplete.", zodFields(draftParsed.error));
  const draft = draftParsed.data;
  const mode = form.get("mode") === "SKIP" ? "SKIP" : "FULL";
  const v = parseKycValues(parseJsonField(form, "kyc"));
  const otpField = form.get("otp");
  const otpProof = typeof otpField === "string" ? otpField : null;
  const withCode = otpOn();
  if (withCode) await assertOtpVerified(otpProof, draft.mobile);
  await assertOrderLimits(draft.mobile, meta.ip, now);

  if (draft.side === "SELL" && draft.fulfilment === "COURIER")
    throw new IntakeError(400, "VALIDATION", "Selling forex is available for Store Pickup only.");

  if (draft.side === "BUY") v.destination_country = v.destination_country ?? draft.destination_country ?? undefined;
  else v.destination_country = undefined;
  v.mobile = draft.mobile;
  if (mode === "SKIP") v.travel_date = undefined; // asked on the payment page, with the return date and ticket

  // the OTP above also proves whose saved details these are; without codes they are closed
  const saved = mode === "FULL" ? await savedForSubmit(form, draft.mobile) : null;
  const who = decideIdentity({
    now: { name: v.full_name, pan: v.pan, passport: v.passport_number, payout: v.payout_account_number, payoutAsked: v.payout_mode === "BANK_TRANSFER_PAYOUT" },
    panNeeded: true,
    staff: false,
    saved: saved && savedPerson(saved, now),
  });
  if (!who.ok) throw new IntakeError(409, who.code, who.message, who.fields);
  Object.assign(v, { pan: who.pan, passport_number: who.passport, payout_account_number: who.payout });
  // every order, skipped KYC and NRIs included. A page opened before this rule sends no PAN with "Skip"
  const noPan = orderPanError(v.pan);
  if (noPan) {
    const message = `${noPan}.${v.pan ? "" : " If there is no box for it above, reload this page."}`;
    throw new IntakeError(400, "VALIDATION", `${message} No PAN? You cannot order online; please call the store: ${SUPPORT_PHONES.join(" or ")}.`, { pan: message });
  }
  const pan = v.pan!.trim().toUpperCase();

  const { quote, compliance, settings } = await buildQuote({
    side: draft.side,
    purpose: draft.purpose,
    lines: draft.lines,
    destination_country: v.destination_country ?? null,
    prior_lrs_inr: draft.side === "BUY" ? Number(v.prior_lrs_inr ?? 0) || 0 : 0,
    funded_by_education_loan: draft.purpose === "EDUCATION" && !!v.funded_by_education_loan,
    pan,
    passport_number: v.passport_number,
  });
  const fail = compliance.results.find((r) => r.status === "fail");
  if (fail) throw new IntakeError(422, "COMPLIANCE", fail.message, undefined, fail.ruleId);

  const ctx = { side: draft.side, fulfilment: draft.fulfilment, purpose: draft.purpose, grossInr: quote.grossInr, usdEquivalent: quote.usdEquivalent, now };
  const files = mode === "FULL" ? await readDocuments(form) : [];
  const uploaded = new Set<string>(files.map((f) => f.code));
  const reuse = saved ? reuseDocuments(saved, v, uploaded, now) : null;
  if (mode === "FULL") assertKycValid(v, ctx, new Set([...uploaded, ...(reuse?.map((d) => d.type) ?? [])]));
  else assertSkipValid(v, ctx);

  let storeId: string | null = null;
  if (draft.fulfilment === "STORE_PICKUP") {
    const store = v.store_id ? await prisma.store.findUnique({ where: { id: v.store_id } }) : null;
    if (!store) throw new IntakeError(400, "VALIDATION", "Choose a store for pickup.", { store_id: "Choose a store" });
    storeId = store.id;
  }

  const full = mode === "FULL";
  const repeat = await hasRecentRelatedOrder({ pan, passport: full ? v.passport_number : null, mobile: draft.mobile });
  const flags = amlFlags({
    totalInr: quote.totalInr,
    usdEquivalent: quote.usdEquivalent,
    capUsd: effectiveCashCapUsd(v.destination_country, draft.purpose),
    highValueThresholdInr: settings.highValueThresholdInr,
    hasRecentRelatedOrder: repeat,
  });

  // another name: nothing of the saved details is in this KYC, so it is not linked to the earlier order
  const returning = who.useSaved ? saved : null;
  const kycData = full ? kycRecordData(v, { ip: meta.ip, userAgent: meta.userAgent, now, enteredBy: "CUSTOMER", withDeclarations: true }) : null;

  // documents are filed under the order ID, so with files it is taken before they are stored. If the order then
  // fails, the ID stays unused: a gap in the numbers, but never two orders with one ID
  const reserved = files.length ? await nextOrderRef(prisma, now) : null;
  const create = (stored: StoredDoc[]) => prisma.$transaction(async (tx) => {
    if (withCode) await consumeOtp(tx, otpProof, draft.mobile);
    const ref = reserved ?? (await nextOrderRef(tx, now));
    return tx.order.create({
      data: {
        ref,
        side: draft.side,
        status: full ? "KYC_SUBMITTED" : "PLACED",
        fulfilment: draft.fulfilment,
        purpose: draft.purpose,
        destinationCountry: v.destination_country ?? null,
        mobile: draft.mobile,
        travelDate: v.travel_date ? new Date(`${v.travel_date}T00:00:00.000Z`) : null,
        grossInr: quote.grossInr,
        serviceChargeInr: quote.serviceChargeInr,
        gstTaxableValueInr: quote.gstTaxableValueInr,
        gstInr: quote.gstInr,
        tcsInr: quote.tcsInr,
        totalInr: quote.totalInr,
        usdEquivalent: quote.usdEquivalent,
        quoteSnapshot: { quote, compliance } as unknown as Prisma.InputJsonValue,
        settingsSnapshot: settings as unknown as Prisma.InputJsonValue,
        paymentStatus: "NOT_DUE",
        kycSubmittedAt: full ? now : null,
        isHighValue: quote.totalInr > settings.highValueThresholdInr,
        flags,
        pan,
        passportNumber: full ? v.passport_number?.toUpperCase() ?? null : null,
        customerName: full ? v.full_name ?? null : null,
        storeId,
        pickupDate: v.pickup_date ? new Date(`${v.pickup_date}T00:00:00.000Z`) : null,
        lines: {
          create: quote.lines.map((l, i) => ({ currency: l.currency, forexAmount: l.forexAmount, rate: l.rate, inrAmount: l.inrAmount, position: i })),
        },
        kyc: {
          create: full
            ? { ...kycData!, status: "SUBMITTED", savedFromOrderId: returning?.source.details.order.id ?? null, documents: { create: [...stored, ...(reuse ?? [])] } }
            : { status: "NOT_SUBMITTED", pan, mobile: draft.mobile, destinationCountry: v.destination_country ?? null },
        },
        events: {
          create: [
            { type: "order.created", message: full ? "Order placed with online KYC" : draft.fulfilment === "COURIER" ? "Order placed - documents online or at the door" : "Order placed - documents online or at the store", actor: "CUSTOMER", meta: { mode, from: addressHash(meta.ip) } },
            { ...mobileEvent(), actor: "CUSTOMER", meta: {} },
            ...(full ? [{ type: "kyc.submitted", message: "KYC submitted online", actor: "CUSTOMER", meta: { documents: stored.length + (reuse?.length ?? 0) } }] : [{ type: "kyc.pan_added", message: "PAN provided with the order", actor: "CUSTOMER", meta: { withOrder: true } }]),
            ...(returning && reuse ? [savedUseEvent(returning, reuse)] : []),
          ],
        },
      },
    });
  });

  const order = await withStoredDocuments(files, { mobile: draft.mobile, ref: reserved ?? "", wayOn: 'You can also choose "Skip and place order" and send your documents later.' }, create);
  return { ref: order.ref, token: orderToken(order.ref, order.mobile), id: order.id };
}
