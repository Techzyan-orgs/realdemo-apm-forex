/** The UPI payment link of an order: the same text is in the QR code and behind "Open UPI app". Pure. */
import { UPI } from "@/config/upi";

/** The UPI reference number (UTR / RRN) as UPI apps show it: 12 digits. Empty is fine, it is optional. */
export const cleanUpiReference = (v: string | null | undefined) => (v ?? "").replace(/[\s-]/g, "");
export const upiReferenceError = (v: string | null | undefined) =>
  cleanUpiReference(v) === "" || /^\d{12}$/.test(cleanUpiReference(v)) ? null : "The UPI reference number has 12 digits.";

/**
 * `tr`, the payment ID: letters and digits only. Some UPI apps refuse one they have seen before, so each try after
 * "not received" has its own: APB2701010001, then APB2701010001T2, T3... The order ID stays in the note.
 */
export const upiOrderReference = (orderRef: string, attempt = 1) =>
  `${orderRef.replace(/[^A-Za-z0-9]/g, "").slice(0, 29)}${attempt > 1 ? `T${attempt}` : ""}`;

// %20 and a plain "@", not "+" and "%40": some UPI apps read those literally
const enc = (v: string) => encodeURIComponent(v).replace(/%40/g, "@");

/**
 * No amount (`am`, `mam`): the customer types it in their UPI app. NPCI's linking specification lets the customer
 * edit the amount only if `am` is missing. Some apps may still refuse a link with `tr` or `mc` but no amount:
 * src/config/upi.ts can switch either of them off.
 */
export function upiLink({ orderRef, attempt }: { orderRef: string; attempt?: number }, payee = UPI): string {
  const parts: [string, string | null][] = [
    ["pa", payee.upiId],
    ["pn", payee.payeeName],
    ["mc", payee.merchantCode],
    ["tr", payee.sendReference ? upiOrderReference(orderRef, attempt) : null],
    ["cu", "INR"],
    ["tn", orderRef],
  ];
  return `upi://pay?${parts.filter(([, v]) => v).map(([k, v]) => `${k}=${enc(v!)}`).join("&")}`;
}
