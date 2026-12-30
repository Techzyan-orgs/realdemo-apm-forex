import { requiredDocuments, shortDocumentLabel } from "@/lib/compliance";

/**
 * What the courier asks for at the door. Residency and visa are not known before the KYC, so those two
 * documents say when they apply.
 */
export function doorDocuments(o: { purpose: string; grossInr: number; usdEquivalent: number }): string[] {
  const codes = requiredDocuments({ side: "BUY", fulfilment: "COURIER", residency: "RESIDENT", visaStatus: "Visa held", ...o });
  const when: Record<string, string> = { PAN_CARD: " (Indian residents)", VISA: " (if the country needs one)" };
  return codes.map((c) => shortDocumentLabel(c) + (when[c] ?? ""));
}
