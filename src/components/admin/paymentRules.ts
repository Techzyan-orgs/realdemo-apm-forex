/** What the payment dialogs and the dashboard alert work out themselves. Pure. */
import type { AdminLiveOrder, ClosedReport } from "@/lib/adminOrders";
import { isKycName } from "@/lib/payIdentity";

/** "47,604.50" or "₹ 47604.5" as a number; null if it is not an amount above zero in rupees and paise */
export function parseAmount(text: string): number | null {
  const t = text.replace(/[\s,₹]/g, "");
  const n = /^\d+(\.\d{1,2})?$/.test(t) ? Number(t) : NaN;
  return n > 0 ? n : null;
}

/** What the order shows once this amount is recorded. */
export function amountEffect(amountInr: number, totalInr: number, afterCancel: boolean): { kind: "REFUND_DUE" | "BALANCE_DUE" | "EXCESS" | "EXACT"; inr: number } {
  if (afterCancel) return { kind: "REFUND_DUE", inr: amountInr };
  const diff = Math.round((amountInr - totalInr) * 100) / 100;
  return diff === 0 ? { kind: "EXACT", inr: 0 } : diff < 0 ? { kind: "BALANCE_DUE", inr: -diff } : { kind: "EXCESS", inr: diff };
}

/** Is the sender in the UPI app the traveller? UNKNOWN: no KYC name, or nothing typed yet. The server compares in the same way. */
export const compareSender = (sender: string, traveller: string | null): "SAME" | "DIFFERENT" | "UNKNOWN" =>
  !traveller || !sender.trim() ? "UNKNOWN" : isKycName(sender, traveller) ? "SAME" : "DIFFERENT";

/* ---------- refusals ---------- */

type Refusal = { code?: string; message?: string; fields?: Record<string, string> };
type Shown = { message: string; field?: "amount" | "reference" | "name"; /** the order moved on: this dialog can no longer be used */ stale: boolean };

const MOVED_ON: Record<string, string> = {
  ALREADY_PAID: "The payment for this order is already recorded, perhaps by a colleague a moment ago. Close this window to see the order as it is now. If you found another payment, record it there as another payment.",
  NOT_PAID: "This order has no recorded payment, so this cannot be another one. Close this window, then record it with Payment received.",
  SIMULATED_PAYMENT: "This order was marked paid by a simulated payment: no money was received. Close this window, then record the real payment with Payment received.",
  NO_EXTRA_PAYMENT: "This extra payment is no longer on the order. Close this window to see the order as it is now.",
  EXTRA_ALREADY_RETURNED: "This extra payment is already recorded as returned, perhaps by a colleague a moment ago. Close this window to see its bank reference. Do not send the money again.",
  REPORT_CHANGED: "The customer sent new payment details a moment ago. Close this window to see them, then check the UPI app again.",
  NO_PAYMENT_REPORT: "This report has already been answered, perhaps by a colleague. Close this window to see the order as it is now.",
  PAYMENT_TO_CHECK: "The customer has just reported a UPI payment. Close this window, then check the UPI app and answer with Payment received or Not received first.",
  TERMINAL: "This order was completed meanwhile. Close this window to see the order as it is now.",
  NOT_FOUND: "This order was not found. Close this window and reload the page.",
};

/** How a refused payment action is shown in the dialog. */
export function explainRefusal(e: Refusal | undefined): Shown {
  const code = e?.code ?? "";
  if (MOVED_ON[code]) return { message: `Nothing was saved. ${MOVED_ON[code]}`, stale: true };
  const message = e?.message ?? "Not saved. Please try again.";
  if (code === "AMOUNT_REQUIRED") return { message, field: "amount", stale: false };
  if (code === "REFERENCE_REQUIRED") return { message, field: "reference", stale: false };
  if (code === "REFERENCE_USED") return { message: `${message} Each payment is recorded only once.`, field: "reference", stale: false };
  if (code === "UNAUTHORISED") return { message: "You are signed out. Nothing was saved. Sign in again in another tab, then press the button again.", stale: false };
  const f = e?.fields;
  if (f?.amount_inr) return { message: f.amount_inr, field: "amount", stale: false };
  if (f?.reference) return { message: f.reference, field: "reference", stale: false };
  if (f?.payer_name) return { message: f.payer_name, field: "name", stale: false };
  return { message, stale: false };
}

/* ---------- the dashboard alert ---------- */

export type ReportedOrder = ClosedReport;

/** What the order says about a page that showed another amount (PaymentReport.differenceInr). */
export const differenceText = (r: { amountInr: number | null; differenceInr: number }, format: (n: number) => string) =>
  r.amountInr === null || r.differenceInr === 0 ? null : `The customer's page showed ${format(r.amountInr)}. That is ${format(Math.abs(r.differenceInr))} ${r.differenceInr < 0 ? "less" : "more"} than the order total now.`;

/** Open orders whose reported payment waits to be checked. */
export const openReports = (orders: AdminLiveOrder[]): ReportedOrder[] =>
  orders.flatMap((o) => (o.paymentReport?.state === "CHECKING" ? [{ id: o.id, ref: o.ref, totalInr: o.totalInr, isHighValue: o.isHighValue, reportedAt: o.paymentReport.reportedAt, amountInr: o.paymentReport.amountInr, extra: o.paymentReport.extra }] : []));

/**
 * The reports not announced yet, which are then remembered in `announced`. One "Done" is announced once: not
 * again with a corrected reference, nor when its order is cancelled. A new "Done" after "Not received" is new.
 */
export function newReports(announced: Set<string>, reports: ReportedOrder[]): ReportedOrder[] {
  return reports.filter((r) => {
    const key = `${r.id}/${r.reportedAt}`;
    return !announced.has(key) && !!announced.add(key);
  });
}
