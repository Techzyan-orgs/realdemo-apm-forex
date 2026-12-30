import type { PaymentFacts } from "@/lib/paymentFacts";

export type PaidMoney = Pick<PaymentFacts, "amountPaidInr" | "balanceDueInr" | "excessPaidInr">;
export type AmountLine = { label: string; inr: number; strong?: boolean };

/**
 * What to call the money on an order, before and after payment. Paid orders show what was really paid,
 * with the new total only when a KYC changed it. One wording for the KYC form and the order page.
 */
export function amountLines(o: { side: "BUY" | "SELL"; totalInr: number; completed?: boolean; paid?: PaidMoney | null }): AmountLine[] {
  if (o.side === "SELL") return [{ label: o.completed ? "Amount paid to you" : "Amount receivable", inr: o.totalInr, strong: true }];
  const paid = o.paid?.amountPaidInr ?? null;
  if (!o.paid || paid === null) return [{ label: "Amount payable", inr: o.totalInr, strong: true }];
  const { balanceDueInr, excessPaidInr } = o.paid;
  return [
    ...(balanceDueInr || excessPaidInr ? [{ label: "New order total", inr: o.totalInr }] : []),
    { label: "Amount paid", inr: paid, strong: true },
    ...(balanceDueInr ? [{ label: "Balance due", inr: balanceDueInr }] : []),
    ...(excessPaidInr ? [{ label: "To be returned to you", inr: excessPaidInr }] : []),
  ];
}
