import { describe, expect, it } from "vitest";
import { complianceChecklist, type FullOrder } from "@/lib/adminOrderDetail";
import { buildDossierPdf } from "@/lib/pdf";
import { pdfText } from "../e2e/admin-helpers";

const at = new Date("2026-12-30T06:00:00Z");
const RATE = 95; // 1 USD in INR: the USD 250,000 limit is INR 2,37,50,000
const LIMIT = 250_000 * RATE;
const GROSS = 38_000;

/** a Buy order as checkout saves it; `prior` is the forex the customer declared for this year */
const order = (prior: number | null, quoteSnapshot: unknown = { quote: { usdRefRate: RATE }, compliance: { ok: true } }) =>
  ({
    id: "o1", ref: "APB-261230-0001", side: "BUY", status: "KYC_SUBMITTED", fulfilment: "COURIER", purpose: "LEISURE",
    destinationCountry: "US", mobile: "+919876543210", createdAt: at, travelDate: new Date("2027-01-10"),
    grossInr: GROSS, serviceChargeInr: 0, gstTaxableValueInr: 380, gstInr: 68, tcsInr: 0, totalInr: 38068, usdEquivalent: 400,
    quoteSnapshot, settingsSnapshot: {}, flags: [], paymentStatus: "NOT_DUE", store: null,
    lines: [{ currency: "USD", forexAmount: 400, rate: RATE, inrAmount: GROSS }], events: [],
    kyc: { status: "SUBMITTED", fullName: "Asha Rao", residentialStatus: "Resident Indian", priorLrsInr: prior, documents: [] },
  }) as unknown as FullOrder;
const lrs = (o: FullOrder) => complianceChecklist(o).find((c) => c.ruleId === "CAP-2");

describe("LRS check on the KYC page and in the dossier", () => {
  it("passes up to USD 250,000 at the rate the order was quoted at, and fails just above it", () => {
    expect(lrs(order(LIMIT - GROSS - 1))?.status).toBe("pass");
    expect(lrs(order(LIMIT - GROSS))?.status).toBe("pass");
    expect(lrs(order(LIMIT - GROSS + 1))).toMatchObject({ status: "fail", message: expect.stringContaining("Exceeds the LRS limit") });
  });

  it("does not warn at INR 2.5 lakh, or when nothing was declared", () => {
    expect(lrs(order(250_001))?.status).toBe("pass");
    expect(lrs(order(null))?.status).toBe("pass");
  });

  it("reads the rate of seeded orders, which store the quote itself", () => {
    expect(lrs(order(LIMIT - GROSS, { usdRefRate: RATE }))?.status).toBe("pass");
    expect(lrs(order(LIMIT - GROSS + 1, { usdRefRate: RATE }))?.status).toBe("fail");
  });

  it("says so when there is no usable rate, instead of a pass or a warning", () => {
    for (const snap of [null, {}, { quote: {} }, { quote: { usdRefRate: 0 } }, { compliance: { ok: true } }])
      for (const prior of [0, LIMIT * 2]) expect(lrs(order(prior, snap))).toMatchObject({ status: "review", message: expect.stringContaining("could not be checked") });
  });

  it("prints the same result in the dossier PDF", async () => {
    const text = async (o: FullOrder) => pdfText(Buffer.from(await buildDossierPdf(o)));
    expect(await text(order(LIMIT - GROSS))).toMatch(/CAP-2 LRS entitlement PASS/);
    expect(await text(order(LIMIT - GROSS + 1))).toMatch(/CAP-2 LRS entitlement FAIL Exceeds the LRS limit/);
    expect(await text(order(0, {}))).toMatch(/CAP-2 LRS entitlement REVIEW LRS limit could not be/);
  });
});
