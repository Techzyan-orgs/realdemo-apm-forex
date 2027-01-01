/** The UPI payment link of an order: the same text is in the QR code and behind "Open UPI app". Pure. */
import { UPI } from "@/config/upi";

/** The UPI reference number (UTR / RRN) as UPI apps show it: 12 digits. Empty is fine, it is optional. */
export const cleanUpiReference = (v: string | null | undefined) => (v ?? "").replace(/[\s-]/g, "");
export const upiReferenceError = (v: string | null | undefined) =>
  cleanUpiReference(v) === "" || /^\d{12}$/.test(cleanUpiReference(v)) ? null : "The UPI reference number has 12 digits.";

/** `tr`: letters and digits only, the same for every attempt to pay this order. */
export const upiOrderReference = (orderRef: string) => orderRef.replace(/[^A-Za-z0-9]/g, "").slice(0, 35);

// %20 and a plain "@", not "+" and "%40": some UPI apps read those literally
const enc = (v: string) => encodeURIComponent(v).replace(/%40/g, "@");

export function upiLink({ orderRef, amountInr }: { orderRef: string; amountInr: number }, payee = UPI): string {
  if (!(amountInr > 0) || !Number.isFinite(amountInr)) throw new Error("A UPI payment needs an amount.");
  const parts: [string, string | null][] = [
    ["pa", payee.upiId],
    ["pn", payee.payeeName],
    ["mc", payee.merchantCode],
    ["tr", payee.sendReference ? upiOrderReference(orderRef) : null],
    ["am", amountInr.toFixed(2)],
    ["cu", "INR"],
    ["tn", orderRef],
  ];
  return `upi://pay?${parts.filter(([, v]) => v).map(([k, v]) => `${k}=${enc(v!)}`).join("&")}`;
}
