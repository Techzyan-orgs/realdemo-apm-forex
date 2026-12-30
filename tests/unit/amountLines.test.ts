import { describe, expect, it } from "vitest";
import { amountLines } from "@/lib/amountLines";

const show = (o: Parameters<typeof amountLines>[0]) => amountLines(o).map((l) => `${l.label} ${l.inr}`);
const paid = (amountPaidInr: number | null, balanceDueInr = 0, excessPaidInr = 0) => ({ amountPaidInr, balanceDueInr, excessPaidInr });

describe("amount wording on the KYC form and the order page", () => {
  it("payable before payment, paid after", () => {
    expect(show({ side: "BUY", totalInr: 47604 })).toEqual(["Amount payable 47604"]);
    expect(show({ side: "BUY", totalInr: 47604, paid: paid(null) })).toEqual(["Amount payable 47604"]);
    expect(show({ side: "BUY", totalInr: 47604, paid: paid(47604) })).toEqual(["Amount paid 47604"]);
  });
  it("shows what was really paid when the total changed afterwards", () => {
    expect(show({ side: "BUY", totalInr: 57108, paid: paid(47604, 9504) })).toEqual(["New order total 57108", "Amount paid 47604", "Balance due 9504"]);
    expect(show({ side: "BUY", totalInr: 40000, paid: paid(47604, 0, 7604) })).toEqual(["New order total 40000", "Amount paid 47604", "To be returned to you 7604"]);
  });
  it("selling", () => {
    expect(show({ side: "SELL", totalInr: 9000 })).toEqual(["Amount receivable 9000"]);
    expect(show({ side: "SELL", totalInr: 9000, completed: true })).toEqual(["Amount paid to you 9000"]);
  });
});
