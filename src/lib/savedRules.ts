/**
 * Saved details of a returning customer: which stored documents may be used again, and what makes one
 * unusable. Pure, shared by the KYC form (live, while typing) and the server (final say).
 *
 * A document proves certain details. If one of those is now different, the document must be uploaded
 * again. A different name means a different person as far as we can tell (several travellers can share
 * one phone number), so then nothing is reused: no document, no number, no other personal detail.
 */
import { COMPLIANCE } from "@/config/compliance";
import { checkTravelDate, istDateKey, type DocumentCode } from "@/lib/compliance";
import { sameAddress, type StoredAddress } from "@/lib/deliveryAddress";
import type { MaskedOnFile } from "@/lib/kycPrefill";
import type { KycValues } from "@/lib/kycValidation";
import { isKycName } from "@/lib/payIdentity";

export type Trip = { destination: string | null; date: string | null };
/** Everything the browser learns about a stored document: no id, no link, no preview. */
export type SavedDoc = { type: DocumentCode; names: string[]; /** YYYY-MM-DD of the first upload */ uploadedOn: string; /** trip documents only */ trip?: Trip };
export type SavedDetails = {
  values: Partial<KycValues>;
  masks: MaskedOnFile;
  docs: SavedDoc[];
  /** the saved passport is no longer valid, so neither its number and dates nor its pages are offered */
  passportExpired: boolean;
  /** sent back with the form, so that the server can tell the same details are still the newest */
  version: string;
};

type Detail = "name" | "passport" | "pan" | "address";
export type Changed = Record<Detail, boolean>;

const id = (v: string | null | undefined) => (v ?? "").replace(/\s/g, "").toUpperCase();

/** Not listed = never reused (customs form, other documents). */
const PROVES: Partial<Record<DocumentCode, Detail[]>> = {
  PASSPORT_FRONT: ["name", "passport"],
  PASSPORT_BACK: ["name", "passport"],
  PAN_CARD: ["name", "pan"],
  PHOTO: ["name"],
  ADDRESS_PROOF: ["name", "address"],
  // only for the same trip
  VISA: ["name", "passport"],
  AIR_TICKET: ["name"],
  ADMISSION_LETTER: ["name"],
  EMPLOYMENT_LETTER: ["name"],
  MEDICAL_LETTER: ["name"],
  BUSINESS_LETTER: ["name"],
};
const TRIP_DOCS: readonly DocumentCode[] = ["VISA", "AIR_TICKET", "ADMISSION_LETTER", "EMPLOYMENT_LETTER", "MEDICAL_LETTER", "BUSINESS_LETTER"];

export const canBeReused = (type: DocumentCode) => !!PROVES[type];
export const isTripDoc = (type: DocumentCode) => TRIP_DOCS.includes(type);

const IS_DIFFERENT: Record<Detail, string> = { name: "the name is", passport: "the passport details are", pan: "the PAN is", address: "the address is" };

/** Why this document has to be uploaded again, or null if it still proves the same details. */
export function uploadAgainReason(type: DocumentCode, changed: Changed): string | null {
  const hit = PROVES[type]?.find((d) => changed[d]);
  return hit ? `Please upload this again: ${IS_DIFFERENT[hit]} different from your saved details.` : null;
}

/** Tickets, visa and letters belong to one trip: same destination, same departure date, not departed yet. */
export function sameTrip(doc: Trip | undefined, now: Trip, at = new Date()) {
  return !!doc?.destination && !!doc.date && doc.destination === now.destination && doc.date === now.date && checkTravelDate(doc.date, at).status === "pass";
}

export const tripAllows = (d: SavedDoc, trip: Trip, at = new Date()) => !isTripDoc(d.type) || sameTrip(d.trip, trip, at);

/** Everything a passport copy proves besides the name. A change to any of it needs the pages again. */
export type PassportDetails = { number?: string | null; issued?: string | null; expires?: string | null; place?: string | null; born?: string | null };
export const passportKey = (p: PassportDetails) => [p.number, p.issued, p.expires, p.place, p.born].map(id).join("|");

export type Facts = { name: string | null | undefined; passport: PassportDetails; pan: string | null | undefined; address: StoredAddress };

/** Compares the details given now with the ones a stored document was approved with. */
export const compareFacts = (now: Facts, then: Facts): Changed => ({
  name: !isKycName(now.name ?? "", then.name),
  passport: passportKey(now.passport) !== passportKey(then.passport),
  pan: id(now.pan) !== id(then.pan),
  address: !sameAddress(now.address, then.address),
});

/** An address proof (often a utility bill) older than this must be looked at again by the customer. */
export function addressProofIsOld(uploadedOn: string, at = new Date()) {
  const limit = new Date(`${uploadedOn}T00:00:00.000Z`);
  limit.setUTCMonth(limit.getUTCMonth() + COMPLIANCE.kyc.addressProofMonths);
  return istDateKey(at) > limit.toISOString().slice(0, 10);
}
