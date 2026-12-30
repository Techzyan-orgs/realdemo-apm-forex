import { afterEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/admin/orders/[id]/drawer/route";
import { clickTogglesRow } from "@/components/admin/rowClick";
import { complianceChecklist, toOrderDrawer, type FullOrder } from "@/lib/adminOrderDetail";

const at = new Date("2026-12-30T06:00:00Z");

function order(over: Record<string, unknown> = {}, kyc: Record<string, unknown> | null = {}): FullOrder {
  return {
    id: "o1", ref: "APB-261230-0001", side: "BUY", status: "PAID", fulfilment: "COURIER", purpose: "LEISURE",
    destinationCountry: "TH", mobile: "+919876543210", createdAt: at, travelDate: new Date("2027-01-10"),
    grossInr: 9000, serviceChargeInr: 100, gstTaxableValueInr: 250, gstInr: 45, tcsInr: 0, totalInr: 9145, usdEquivalent: 100,
    quoteSnapshot: { secret: "quote" }, settingsSnapshot: {}, flags: [], isHighValue: false,
    paymentStatus: "PAID", paymentMode: "ONLINE", paymentReference: "pay_123", payerName: "Asha Rao", payerAccount: "000111222333",
    payerMatchesApplicant: true, paidAt: at, courierName: null, courierAwb: null, dispatchedAt: null, handedOverAt: null,
    pan: "ABCDE1234F", passportNumber: "Z1234567", customerName: "Asha Rao", store: null, pickupDate: null,
    lines: [{ currency: "THB", forexAmount: 3000, rate: 3, inrAmount: 9000 }],
    events: [{ id: "e1", type: "order.created", message: "Order placed", actor: "CUSTOMER", createdAt: at }],
    kyc: kyc && {
      status: "APPROVED", enteredBy: "CUSTOMER", fullName: "Asha Rao", email: "asha@example.com", residentialStatus: "Resident Indian",
      rejectionReason: null, originalsSighted: false, submittedAt: at, reviewedAt: at, pan: "ABCDE1234F", passportNumber: "Z1234567",
      passportExpiryDate: new Date("2030-01-01"), payoutMode: null, payoutAccountNumber: null, declarationIp: "203.0.113.9", addressLine1: "1 Test Street",
      documents: [{ id: "d1", type: "SOMETHING_NEW", originalFilename: "a.pdf", mime: "application/pdf", sizeBytes: 10, sha256: "x", superseded: false, createdAt: at }],
      ...kyc,
    },
    ...over,
  } as unknown as FullOrder;
}

describe("toOrderDrawer", () => {
  it("masks PAN, passport and payer account, and never sends the raw values or other KYC data", () => {
    const d = toOrderDrawer(order());
    expect(d.kyc.panMasked).toBe("••••••234F");
    expect(d.kyc.passportMasked).toBe("••••4567");
    expect(d.payment.payerAccount).toBe("••••••••2333");
    const sent = JSON.stringify(d);
    for (const raw of ["ABCDE1234F", "Z1234567", "000111222333", "203.0.113.9", "1 Test Street", "secret"]) expect(sent).not.toContain(raw);
  });

  it("shows the travel details, delivery address and badge before any KYC", () => {
    const address = { city: "Kolkata", state: "West Bengal", pincode: "700029" };
    const given = { status: "NOT_SUBMITTED", returnDate: new Date("2027-01-20"), ticketPnrOrNumber: "PNR42", ...address };
    const d = toOrderDrawer(order({ status: "PLACED" }, given));
    expect(d).toMatchObject({ travelDate: "2027-01-10", returnDate: "2027-01-20", ticketNumber: "PNR42", deliveryAddress: "1 Test Street, Kolkata, West Bengal 700029" });
    expect(d.money).toMatchObject({ documentsAtDoor: true, paidKycPending: true });
    const pickup = toOrderDrawer(order({ status: "PLACED", fulfilment: "STORE_PICKUP" }, given));
    expect(pickup.deliveryAddress).toBeNull();
    expect(pickup.money.documentsAtDoor).toBe(false);
  });

  it("says where the documents are checked", () => {
    const text = (o: FullOrder) => complianceChecklist(o).map((c) => c.message).join(" ");
    const open = { status: "NOT_SUBMITTED", documents: [] };
    expect(text(order({}, open))).toContain("record KYC at the door before hand-over");
    expect(text(order({}, open))).not.toContain("counter");
    expect(text(order({ fulfilment: "STORE_PICKUP" }, open))).toContain("record KYC at the counter before hand-over");
  });

  it("masks the payout account of a sell order", () => {
    const d = toOrderDrawer(order({ side: "SELL" }, { payoutMode: "BANK_TRANSFER_PAYOUT", payoutAccountNumber: "50100012345678" }));
    expect(d.payout).toEqual({ mode: "BANK_TRANSFER_PAYOUT", accountMasked: "••••••••••5678" });
    expect(JSON.stringify(d)).not.toContain("50100012345678");
    expect(toOrderDrawer(order()).payout).toBeNull();
  });

  it("copes with an order that has no KYC record", () => {
    const d = toOrderDrawer(order({ pan: null, passportNumber: null, customerName: null, payerAccount: null }, null));
    expect(d.kyc).toMatchObject({ status: "NOT_SUBMITTED", panMasked: null, passportMasked: null, rejectionReason: null });
    expect(d).toMatchObject({ customerName: null, email: null, documents: [] });
    expect(d.payment.payerAccount).toBeNull();
  });

  it("carries the rejection reason, charges and timeline, and lists unknown document types by their code", () => {
    const d = toOrderDrawer(order({}, { status: "REJECTED", rejectionReason: "Blurred photo page" }));
    expect(d.kyc.rejectionReason).toBe("Blurred photo page");
    expect(d.charges).toMatchObject({ serviceChargeInr: 100, gstInr: 45, tcsInr: 0, totalInr: 9145 });
    expect(d.documents[0]).toMatchObject({ id: "d1", label: "SOMETHING_NEW" });
    expect(d.events).toEqual([{ id: "e1", type: "order.created", message: "Order placed", actor: "CUSTOMER", at: at.toISOString() }]);
  });
});

describe("GET /api/admin/orders/[id]/drawer", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("refuses a request without an owner session", async () => {
    vi.stubEnv("ADMIN_AUTH_ENABLED", "true");
    vi.stubEnv("ADMIN_EMAIL", "owner@example.com");
    vi.stubEnv("ADMIN_PASSWORD", "test only password");
    const res = await GET(new Request("http://localhost/api/admin/orders/o1/drawer"), { params: Promise.resolve({ id: "o1" }) });
    expect(res.status).toBe(401);
  });
});

describe("clickTogglesRow", () => {
  const inside = (tag: string | null) => ({ closest: (sel: string) => (tag && sel.split(", ").includes(tag) ? {} : null) });

  it("toggles on plain row content", () => expect(clickTogglesRow(inside(null))).toBe(true));
  it("ignores the row's own links and buttons", () => {
    expect(clickTogglesRow(inside("a"))).toBe(false);
    expect(clickTogglesRow(inside("button"))).toBe(false);
  });
  it("ignores the click that ends a text selection", () => expect(clickTogglesRow(inside(null), "+9198765")).toBe(false));
});
