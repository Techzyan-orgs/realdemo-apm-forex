/**
 * Saved details of a returning customer, looked up by a mobile number that has just been verified by
 * OTP. The browser never names an order or a document: it sends back only the kinds of documents to
 * keep and `version`, and everything is looked up again by the number. Files are never copied: a reused
 * document is a new record with the same storageKey and a link to the original one.
 * Switched by SAVED_DETAILS (on unless "off"). Always closed while codes are switched off: without a proven
 * number, anybody could type somebody else's and read or use their details.
 */
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { DOCUMENT_CODES, istDateKey, shortDocumentLabel, type DocumentCode } from "@/lib/compliance";
import { prisma } from "@/lib/db";
import { addressColumns, addressFields, type StoredAddress } from "@/lib/deliveryAddress";
import { IntakeError, type StoredDoc } from "@/lib/kycIntake";
import { OTHER_TRAVELLER_DOC } from "@/lib/identity";
import { maskedOnFile } from "@/lib/kycPrefill";
import type { KycValues } from "@/lib/kycValidation";
import { canBeReused, compareFacts, isTripDoc, sameTrip, uploadAgainReason, type Facts, type SavedDetails, type SavedDoc, type Trip } from "@/lib/savedRules";
import { verifiedEvent } from "@/lib/mobileVerified";
import { otpOn } from "@/lib/otpEnv";
import { keyedHash, sameHash } from "@/lib/tokens";

export const savedDetailsEnabled = (v = process.env.SAVED_DETAILS) => otpOn() && !["off", "false", "0", "no"].includes((v ?? "").trim().toLowerCase());

const include = {
  order: { select: { id: true, ref: true, destinationCountry: true, travelDate: true } },
  documents: { where: { superseded: false }, include: { reusedFrom: { select: { createdAt: true } } }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] },
} satisfies Prisma.KycRecordInclude;
type SavedKyc = Prisma.KycRecordGetPayload<{ include: typeof include }>;
export type SavedSource = { details: SavedKyc; /** latest approved KYC, may be another one */ approved: SavedKyc | null };

/**
 * The newest KYC on this number that was not rejected, and the newest approved one for its documents.
 * Only orders whose own mobile number was verified count: before that, anybody could type any number.
 */
export async function loadSaved(mobile: string, excludeOrderId?: string): Promise<SavedSource | null> {
  if (!savedDetailsEnabled()) return null;
  const find = (status: string[]) =>
    prisma.kycRecord.findFirst({
      where: {
        status: { in: status },
        submittedAt: { not: null },
        fullName: { not: null },
        order: { mobile, events: { some: verifiedEvent() }, ...(excludeOrderId ? { id: { not: excludeOrderId } } : {}) },
      },
      orderBy: { submittedAt: "desc" },
      include,
    });
  const [details, approved] = await Promise.all([find(["SUBMITTED", "APPROVED"]), find(["APPROVED"])]);
  return details ? { details, approved } : null;
}

const day = (d: Date | null | undefined) => d?.toISOString().slice(0, 10) ?? undefined;
const expired = (k: SavedKyc, now: Date) => !k.passportExpiryDate || day(k.passportExpiryDate)! <= istDateKey(now);
type FactsRow = Pick<SavedKyc, "fullName" | "passportNumber" | "passportIssueDate" | "passportExpiryDate" | "passportPlaceOfIssue" | "dateOfBirth" | "pan" | "addressLine1" | "addressLine2" | "city" | "state" | "pincode">;
/** What a stored KYC, or the form as it is now, says about the person. */
export const kycFacts = (k: FactsRow): Facts => ({
  name: k.fullName,
  passport: { number: k.passportNumber, issued: day(k.passportIssueDate), expires: day(k.passportExpiryDate), place: k.passportPlaceOfIssue, born: day(k.dateOfBirth) },
  pan: k.pan,
  address: k,
});
export const formFacts = (v: KycValues): Facts => ({
  name: v.full_name,
  passport: { number: v.passport_number, issued: v.passport_issue_date, expires: v.passport_expiry_date, place: v.passport_place_of_issue, born: v.date_of_birth },
  pan: v.pan,
  address: addressColumns(v),
});
const tripOf = (k: SavedKyc): Trip => ({ destination: k.order.destinationCountry, date: day(k.order.travelDate) ?? null });
const firstUpload = (d: SavedKyc["documents"][number]) => d.reusedFrom?.createdAt ?? d.createdAt;

/** Documents of the approved KYC that could be used again at all (kind, passport still valid). */
const candidates = (s: SavedSource, now: Date) =>
  (s.approved?.documents ?? []).filter((d) => canBeReused(d.type as DocumentCode) && !(d.type.startsWith("PASSPORT_") && expired(s.approved!, now)));

export const savedVersion = (mobile: string, s: SavedSource) =>
  keyedHash("saved-details", mobile, s.details.id, s.details.submittedAt?.toISOString() ?? "", ...(s.approved?.documents.map((d) => d.id).sort() ?? []));

/** What the browser gets after the OTP. `panOnFile`: given at payment for this order, wins over the saved one. */
export function savedForBrowser(mobile: string, s: SavedSource, panOnFile: string | null = null, now = new Date()): SavedDetails {
  const k = s.details;
  const passportExpired = expired(k, now);
  const text = (v: string | null) => v ?? undefined;
  const values: Partial<KycValues> = {
    full_name: text(k.fullName),
    date_of_birth: day(k.dateOfBirth),
    gender: text(k.gender),
    nationality: text(k.nationality),
    residential_status: text(k.residentialStatus),
    email: text(k.email),
    occupation: text(k.occupation),
    ...(passportExpired ? {} : { passport_issue_date: day(k.passportIssueDate), passport_expiry_date: day(k.passportExpiryDate), passport_place_of_issue: text(k.passportPlaceOfIssue) }),
    ...addressFields(k),
    address_differs_from_passport: k.addressDiffersFromPassport,
    payout_bank_account_name: text(k.payoutBankAccountName),
    payout_ifsc: text(k.payoutIfsc),
  };
  const masks = maskedOnFile({ pan: k.pan, passportNumber: passportExpired ? null : k.passportNumber, payoutAccountNumber: k.payoutAccountNumber });

  // the documents may come from another KYC than the details (or another traveller on this number)
  const changed = s.approved ? compareFacts({ ...kycFacts(k), pan: panOnFile ?? k.pan, ...(passportExpired ? { passport: {} } : {}) }, kycFacts(s.approved)) : null;
  const docs = new Map<string, SavedDoc>();
  for (const d of candidates(s, now)) {
    const type = d.type as DocumentCode;
    if (!changed || uploadAgainReason(type, changed)) continue;
    const trip = tripOf(s.approved!);
    if (isTripDoc(type) && !sameTrip(trip, trip, now)) continue; // already departed
    const on = istDateKey(firstUpload(d));
    const seen = docs.get(type);
    docs.set(type, { type, names: [...(seen?.names ?? []), d.originalFilename], uploadedOn: seen && seen.uploadedOn < on ? seen.uploadedOn : on, ...(isTripDoc(type) ? { trip } : {}) });
  }
  return { values: Object.fromEntries(Object.entries(values).filter(([, v]) => v !== undefined && v !== "")), masks, docs: [...docs.values()], passportExpired, version: savedVersion(mobile, s) };
}

/* ---------------- submitting a form that was filled from saved details ---------------- */

const savedField = z.object({ version: z.string().max(100), reuse: z.array(z.enum(DOCUMENT_CODES)).max(DOCUMENT_CODES.length) });
export type SavedUse = { source: SavedSource; wanted: DocumentCode[] };

/** Is this form filled from saved details? The caller must have checked the OTP proof for `mobile`. */
export const usesSaved = (form: FormData) => typeof form.get("saved") === "string";

export async function savedForSubmit(form: FormData, mobile: string, excludeOrderId?: string): Promise<SavedUse | null> {
  if (!usesSaved(form)) return null;
  const gone = new IntakeError(409, "SAVED_CHANGED", "Your saved details have changed since you opened them. Please fill them in again, then submit.");
  let raw: unknown = null;
  try {
    raw = JSON.parse(String(form.get("saved")));
  } catch {}
  const parsed = savedField.safeParse(raw);
  const source = savedDetailsEnabled() && parsed.success ? await loadSaved(mobile, excludeOrderId) : null;
  if (!source || !parsed.success || !sameHash(savedVersion(mobile, source), parsed.data.version)) throw gone;
  return { source, wanted: [...new Set(parsed.data.reuse)] };
}

/** The saved person, as identity.ts needs it. */
export const savedPerson = (u: SavedUse, now = new Date()) => {
  const k = u.source.details;
  return { name: k.fullName, pan: k.pan, passport: k.passportNumber, payout: k.payoutAccountNumber, passportExpired: expired(k, now) };
};

const OTHER_TRIP = "Please upload this again: it was for another trip.";

export type ReusedDoc = StoredDoc & { reusedFromId: string };

/** Final say on every document the form wants to reuse, against the details as they are now. */
export function reuseDocuments(u: SavedUse, v: KycValues, uploaded: ReadonlySet<string>, now = new Date()): ReusedDoc[] {
  const out: ReusedDoc[] = [];
  const refused: Record<string, string> = {};
  const from = u.source.approved;
  if (!from) return out;
  const changed = compareFacts(formFacts(v), kycFacts(from));
  const usable = candidates(u.source, now);
  for (const type of u.wanted) {
    if (uploaded.has(type)) continue; // a new file replaces the stored ones
    const reason = uploadAgainReason(type, changed) ?? (isTripDoc(type) && !sameTrip(tripOf(from), { destination: v.destination_country ?? null, date: v.travel_date ?? null }, now) ? OTHER_TRIP : null);
    const rows = usable.filter((d) => d.type === type);
    if (reason || !rows.length) {
      refused[`doc.${type}`] = reason ?? "Please upload this again.";
      continue;
    }
    for (const d of rows)
      out.push({ type, originalFilename: d.originalFilename, mime: d.mime, sizeBytes: d.sizeBytes, storageKey: d.storageKey, sha256: d.sha256, reusedFromId: d.reusedFromId ?? d.id });
  }
  if (Object.keys(refused).length) throw new IntakeError(400, "VALIDATION", "Some saved documents cannot be used again. Please upload them.", refused);
  return out;
}

/**
 * Documents already on this order, for a KYC that is sent again. All of them belong to somebody else when
 * `keep` is false. Otherwise a file uploaded for this order stays (staff check it again), but one reused
 * from an earlier order was approved for the details of then, so it goes when one of those has changed.
 * Returns the kinds that do not count any more, and why.
 */
export function staleDocuments(own: FactsRow & { documents: { type: string; reusedFromId?: string | null }[] }, trip: Trip, v: KycValues, keep: boolean, now = new Date()): Record<string, string> {
  const out: Record<string, string> = {};
  const changed = { ...compareFacts(formFacts(v), kycFacts(own)), name: false }; // same person here: see identity.ts
  for (const d of own.documents) {
    const type = d.type as DocumentCode;
    if (!keep) out[type] = OTHER_TRAVELLER_DOC;
    else if (d.reusedFromId) {
      const reason = uploadAgainReason(type, changed) ?? (isTripDoc(type) && !sameTrip(trip, { destination: v.destination_country ?? null, date: v.travel_date ?? null }, now) ? OTHER_TRIP : null);
      if (reason) out[type] = reason;
    }
  }
  return out;
}

/** History entry for staff: which order the details and which documents came from. */
export function savedUseEvent(u: SavedUse, reused: ReusedDoc[]) {
  const types = [...new Set(reused.map((d) => d.type))];
  const detailsFrom = u.source.details.order.ref;
  const documentsFrom = types.length ? u.source.approved!.order.ref : null;
  return {
    type: "kyc.saved_details_used",
    message:
      `Returning customer: details filled in from order ${detailsFrom}.` +
      (documentsFrom ? ` Reused from order ${documentsFrom}: ${types.map(shortDocumentLabel).join(", ")}.` : " No document was reused."),
    actor: "CUSTOMER",
    meta: { detailsFrom, documentsFrom, documents: types } as Prisma.InputJsonValue,
  };
}

/* ---------------- payment page ---------------- */

export type SavedForPayment = { /** whose PAN it is: never sent to the browser */ name: string; pan: string | null; address: StoredAddress; ref: string; version: string };

/** Saved PAN and address for an order without KYC. The number was verified when the order was placed. */
export async function savedForPayment(order: { id: string; mobile: string; kyc: { status: string } | null }): Promise<SavedForPayment | null> {
  if (!savedDetailsEnabled() || (order.kyc && order.kyc.status !== "NOT_SUBMITTED")) return null;
  const verified = await prisma.orderEvent.findFirst({ where: { orderId: order.id, ...verifiedEvent() }, select: { id: true } });
  const s = verified ? await loadSaved(order.mobile, order.id) : null;
  return s ? { name: s.details.fullName ?? "", pan: s.details.pan, address: s.details, ref: s.details.order.ref, version: savedVersion(order.mobile, s) } : null;
}

/** The PAN given before any KYC, and the name it was given with (null if it came with the order); null once a KYC was submitted, or without a PAN. */
export async function paidPan(order: { id: string; payerName: string | null; kyc: { pan: string | null; submittedAt: Date | null } | null }): Promise<{ name: string | null; pan: string; fromSaved: boolean } | null> {
  if (!order.kyc?.pan || order.kyc.submittedAt) return null;
  const e = await prisma.orderEvent.findFirst({ where: { orderId: order.id, type: "kyc.pan_added" }, orderBy: { createdAt: "desc" }, select: { meta: true } });
  const meta = (e?.meta ?? {}) as { panName?: unknown; savedFrom?: unknown; withOrder?: unknown };
  return { pan: order.kyc.pan, name: typeof meta.panName === "string" ? meta.panName : meta.withOrder ? null : order.payerName, fromSaved: !!meta.savedFrom };
}

/* ---------------- for the admin pages ---------------- */

/** Add to the `kyc` include to use reuseInfo(). */
export const reuseInclude = {
  savedFrom: { select: { ref: true } },
  documents: { include: { reusedFrom: { select: { createdAt: true, kyc: { select: { order: { select: { ref: true } } } } } } } },
} satisfies Prisma.KycRecordInclude;

type ReuseRow = { savedFrom?: { ref: string } | null; documents: { id: string; type: string; superseded: boolean; reusedFrom?: { createdAt: Date; kyc: { order: { ref: string } } } | null }[] };

/** Where a returning customer's details and documents came from; null for a KYC filled in from scratch. */
export function reuseInfo(kyc: ReuseRow | null | undefined) {
  if (!kyc) return null;
  const documents = kyc.documents.filter((d) => d.reusedFrom).map((d) => ({ id: d.id, type: d.type, superseded: d.superseded, fromRef: d.reusedFrom!.kyc.order.ref, uploadedAt: d.reusedFrom!.createdAt.toISOString() }));
  return kyc.savedFrom || documents.length ? { detailsFromRef: kyc.savedFrom?.ref ?? null, documents } : null;
}
