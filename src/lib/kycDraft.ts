/**
 * KYC details typed at checkout before "Skip and place order", kept for the "Complete KYC online"
 * page of that order. sessionStorage only: this browser tab, never the server (the customer has not
 * given KYC consent yet) and never localStorage. Cleared after a successful KYC submission.
 */
import type { KycValues } from "@/lib/kycValidation";

const key = (ref: string) => `apm-kyc-draft:${ref.toUpperCase()}`;

/** Declarations and consent must be given afresh; the mobile and the PAN are stored with the order. */
const NOT_KEPT: (keyof KycValues)[] = ["lrs_declaration", "self_use", "privacy_consent", "declaration_name", "mobile", "pan"];

export function typedDetails(v: KycValues): Partial<KycValues> {
  return Object.fromEntries(
    Object.entries(v).filter(([k, x]) => !NOT_KEPT.includes(k as keyof KycValues) && x !== undefined && x !== null && x !== "" && x !== false),
  );
}

export function saveKycDraft(ref: string, v: KycValues) {
  try {
    sessionStorage.setItem(key(ref), JSON.stringify(typedDetails(v)));
  } catch {
    // storage blocked or full: the customer simply types the details again
  }
}

/** Raw JSON, so it can be a stable useSyncExternalStore snapshot. */
export function readKycDraftRaw(ref: string): string | null {
  try {
    return sessionStorage.getItem(key(ref));
  } catch {
    return null;
  }
}

export function parseKycDraft(raw: string | null): Partial<KycValues> | null {
  if (!raw) return null;
  try {
    const v: unknown = JSON.parse(raw);
    return v && typeof v === "object" && !Array.isArray(v) ? typedDetails(v as KycValues) : null;
  } catch {
    return null;
  }
}

export const loadKycDraft = (ref: string) => parseKycDraft(readKycDraftRaw(ref));

export function clearKycDraft(ref: string) {
  try {
    sessionStorage.removeItem(key(ref));
  } catch {
    // nothing to clear
  }
}
