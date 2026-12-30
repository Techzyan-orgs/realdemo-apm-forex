/**
 * Saved details of a returning customer, looked up by a mobile number that has just been verified by
 * OTP. The browser never names an order or a document: it sends back only the kinds of documents to
 * keep and `version`, and everything is looked up again by the number. Files are never copied: a reused
 * document is a new record with the same storageKey and a link to the original one.
 * Switched by SAVED_DETAILS (on unless "off").
 */
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { DOCUMENT_CODES, istDateKey, shortDocumentLabel, type DocumentCode } from "@/lib/compliance";
import { prisma } from "@/lib/db";
import { addressColumns, addressFields, type StoredAddress } from "@/lib/deliveryAddress";
import { IntakeError, type StoredDoc } from "@/lib/kycIntake";
import { maskedOnFile } from "@/lib/kycPrefill";
import type { KycValues } from "@/lib/kycValidation";
import { canBeReused, compareFacts, isTripDoc, sameTrip, uploadAgainReason, type Facts, type SavedDetails, type SavedDoc, type Trip } from "@/lib/savedRules";
import { keyedHash, sameHash } from "@/lib/tokens";

export const savedDetailsEnabled = (v = process.env.SAVED_DETAILS) => !["off", "false", "0", "no"].includes((v ?? "").trim().toLowerCase());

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
  const find = (status: string[]) =>
    prisma.kycRecord.findFirst({
      where: {
        status: { in: status },
        submittedAt: { not: null },
        fullName: { not: null },
        order: { mobile, events: { some: { type: "mobile.verified" } }, ...(excludeOrderId ? { id: { not: excludeOrderId } } : {}) },
      },
      orderBy: { submittedAt: "desc" },
      include,
    });
  const [details, approved] = await Promise.all([find(["SUBMITTED", "APPROVED"]), find(["APPROVED"])]);
  return details ? { details, approved } : null;
}

const day = (d: Date | null | undefined) => d?.toISOString().slice(0, 10) ?? undefined;
const expired = (k: SavedKyc, now: Date) => !k.passportExpiryDate || day(k.passportExpiryDate)! <= istDateKey(now);
const facts = (k: SavedKyc): Facts => ({ name: k.fullName, passport: k.passportNumber, pan: k.pan, address: k });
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
  const changed = s.approved ? compareFacts({ ...facts(k), pan: panOnFile ?? k.pan, passport: passportExpired ? null : k.passportNumber }, facts(s.approved)) : null;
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

/** Numbers the customer saw only masked and left alone. Values typed in the form always win. */
export function keepSavedNumbers(v: KycValues, u: SavedUse, side: string, now = new Date()) {
  const k = u.source.details;
  v.pan = v.pan ?? k.pan ?? undefined;
  if (!expired(k, now)) v.passport_number = v.passport_number ?? k.passportNumber ?? undefined;
  if (side === "SELL" && v.payout_mode === "BANK_TRANSFER_PAYOUT") v.payout_account_number = v.payout_account_number ?? k.payoutAccountNumber ?? undefined;
}

export type ReusedDoc = StoredDoc & { reusedFromId: string };

/** Final say on every document the form wants to reuse, against the details as they are now. */
export function reuseDocuments(u: SavedUse, v: KycValues, uploaded: ReadonlySet<string>, now = new Date()): ReusedDoc[] {
  const out: ReusedDoc[] = [];
  const refused: Record<string, string> = {};
  const from = u.source.approved;
  if (!from) return out;
  const changed = compareFacts({ name: v.full_name, passport: v.passport_number, pan: v.pan, address: addressColumns(v) }, facts(from));
  const usable = candidates(u.source, now);
  for (const type of u.wanted) {
    if (uploaded.has(type)) continue; // a new file replaces the stored ones
    const reason = uploadAgainReason(type, changed) ?? (isTripDoc(type) && !sameTrip(tripOf(from), { destination: v.destination_country ?? null, date: v.travel_date ?? null }, now) ? "Please upload this again: it was for another trip." : null);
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

export type SavedForPayment = { pan: string | null; address: StoredAddress; ref: string; version: string };

/** Saved PAN and address for an order without KYC. The number was verified when the order was placed. */
export async function savedForPayment(order: { id: string; mobile: string; kyc: { status: string } | null }): Promise<SavedForPayment | null> {
  if (!savedDetailsEnabled() || (order.kyc && order.kyc.status !== "NOT_SUBMITTED")) return null;
  const verified = await prisma.orderEvent.findFirst({ where: { orderId: order.id, type: "mobile.verified" }, select: { id: true } });
  const s = verified ? await loadSaved(order.mobile, order.id) : null;
  return s ? { pan: s.details.pan, address: s.details, ref: s.details.order.ref, version: savedVersion(order.mobile, s) } : null;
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
