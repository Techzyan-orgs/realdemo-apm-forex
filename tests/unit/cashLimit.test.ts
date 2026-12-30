import { beforeEach, describe, expect, it, vi } from "vitest";

/** PAY-1 with PAN / passport: never in the live quote, always when the KYC reaches the server. */
const findMany = vi.fn();
vi.mock("@/lib/db", () => ({ prisma: { order: { findMany } }, num: (v: unknown) => Number(v ?? 0) }));
vi.mock("@/lib/rates", () => ({
  getRateRows: async () => [{ code: "USD", refRate: 90, buyRate: 88, sellRate: 92, enabled: true }],
}));
vi.mock("@/lib/settings", async () => {
  const { DEFAULT_SETTINGS } = await import("@/config/compliance");
  return { getSettings: async () => DEFAULT_SETTINGS };
});

const { POST } = await import("@/app/api/quote/route");
const { buildQuote } = await import("@/lib/quoteService");
const { withCashCheck } = await import("@/lib/kycSubmit");
const { toPublicStatus } = await import("@/lib/orderDto");

const request = { side: "BUY" as const, purpose: "LEISURE" as const, lines: [{ currency: "USD", forex_amount: 300 }], destination_country: "US" }; // about INR 27,900
const identity = { pan: "ABCDE1234F", passport_number: "Z1234567" };
beforeEach(() => findMany.mockReset().mockResolvedValue([{ totalInr: 40000 }])); // an earlier order by the same person

describe("live quote", () => {
  it("does not look anyone up, even if a PAN is posted", async () => {
    const res = await POST(new Request("http://x/api/quote", { method: "POST", body: JSON.stringify({ ...request, ...identity }) }));
    expect(res.status).toBe(200);
    expect((await res.json()).compliance.cashAtStoreAllowed).toBe(true);
    expect(findMany).not.toHaveBeenCalled();
  });
});

describe("at submit", () => {
  it("checkout adds up earlier orders for the same PAN and passport", async () => {
    const { compliance } = await buildQuote({ ...request, ...identity });
    expect(findMany.mock.calls[0][0].where.OR).toEqual([{ pan: "ABCDE1234F" }, { passportNumber: "Z1234567" }]);
    expect(compliance.cashAtStoreAllowed).toBe(false);
    expect(compliance.results.find((r) => r.ruleId === "PAY-1")?.message).toContain("50,000");
    expect(compliance.ok).toBe(true); // rules out cash, not the order
  });
  it("late KYC repeats the check and keeps the rest of the snapshot", () => {
    const before = { quote: { grossInr: 27600 }, compliance: { ok: true, cashAtStoreAllowed: true, results: [{ ruleId: "CAP-1", status: "pass", message: "" }, { ruleId: "PAY-1", status: "pass", message: "" }] } };
    const after = withCashCheck(before, 27900, 40000) as unknown as typeof before;
    expect(after.quote).toEqual(before.quote);
    expect(after.compliance.cashAtStoreAllowed).toBe(false);
    expect(after.compliance.results.map((r) => `${r.ruleId}:${r.status}`)).toEqual(["CAP-1:pass", "PAY-1:info"]);
    expect((withCashCheck(before, 27900, 0) as unknown as typeof before).compliance.cashAtStoreAllowed).toBe(true);
  });
});

describe("the customer is told", () => {
  const status = (o: Record<string, unknown>) =>
    toPublicStatus({
      ref: "APB-1", side: "BUY", status: "KYC_SUBMITTED", fulfilment: "STORE_PICKUP", paymentStatus: "NOT_DUE", paymentMode: null, payerName: null, payerMatchesApplicant: false,
      totalInr: 27900, amountPaidInr: null, refundDueAt: null, createdAt: new Date(), lines: [], kyc: { status: "SUBMITTED", fullName: "Asha Verma" },
      quoteSnapshot: withCashCheck({}, 27900, 40000), ...o,
    } as never).notices.join(" ");
  it("only while cash at the store is still an option", () => {
    expect(status({})).toMatch(/Cash cannot be accepted for this order: the limit is ₹50,000/);
    expect(status({ quoteSnapshot: withCashCheck({}, 27900, 0) })).toBe("");
    expect(status({ quoteSnapshot: { grossInr: 1 } })).toBe(""); // older snapshots
    expect(status({ fulfilment: "COURIER" })).toBe("");
    expect(status({ paymentStatus: "PAID", paymentMode: "ONLINE", payerName: "Asha Verma" })).toBe("");
  });
});
