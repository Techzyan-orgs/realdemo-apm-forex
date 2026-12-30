import { beforeEach, describe, expect, it, vi } from "vitest";
import { travelErrors, travelStep } from "@/lib/travelDetails";

type Row = Record<string, unknown>;
const db = vi.hoisted(() => ({ order: {} as Row, kyc: {} as Row, events: [] as Row[] }));
vi.mock("@/lib/audit", () => ({ audit: async () => {} }));
vi.mock("@/lib/tokens", () => ({ verifyOrderToken: () => true }));
vi.mock("@/lib/db", () => {
  const read = async () => ({ ...db.order, kyc: { ...db.kyc } });
  const tx = {
    $executeRaw: async () => 1,
    order: { findUnique: read, findUniqueOrThrow: read, update: async ({ data }: { data: Row }) => Object.assign(db.order, data) },
    auditLog: { create: async () => ({}) },
    kycRecord: {
      update: async ({ data }: { data: Row }) => Object.assign(db.kyc, data),
      updateMany: async ({ data }: { data: Row }) => {
        Object.assign(db.kyc, data);
        return { count: 1 };
      },
    },
    orderEvent: { findFirst: async () => null, create: async ({ data }: { data: Row }) => db.events.push(data) },
  };
  return { prisma: { ...tx, $transaction: (f: (t: typeof tx) => unknown) => f(tx) }, num: Number };
});
const { POST } = await import("@/app/api/orders/[ref]/pay/route");
const { POST: addAddress } = await import("@/app/api/orders/[ref]/address/route");
const { toLiveOrderDto, toPublicStatus } = await import("@/lib/orderDto");
const { applyTransition } = await import("@/lib/orderMachine");

const day = (n: number) => new Date(Date.now() + 5.5 * 3600000 + n * 86400000).toISOString().slice(0, 10); // IST
const utc = (key: string) => new Date(`${key}T00:00:00.000Z`);
const ADDRESS = { addressLine1: "12 Road", addressLine2: null, city: "Kolkata", state: "WB", pincode: "700028" };
const NO_ADDRESS = { addressLine1: null, addressLine2: null, city: null, state: null, pincode: null };
const pay = async (extra: Row = {}) => {
  const body = { token: "x".repeat(12), payer_name: "Asha Verma", payer_confirmed: true, pan: "ABCDE1234F", ...extra };
  const res = await POST(new Request("http://x", { method: "POST", body: JSON.stringify(body) }), { params: Promise.resolve({ ref: "APB-1" }) });
  return { status: res.status, body: await res.json() };
};

beforeEach(() => {
  db.events = [];
  db.order = {
    id: "o1", ref: "APB-1", side: "BUY", status: "PLACED", fulfilment: "COURIER", paymentStatus: "NOT_DUE", paymentMode: null, payerName: null, payerMatchesApplicant: false,
    totalInr: 47000, amountPaidInr: null, refundDueAt: null, dispatchedAt: null, travelDate: null, pickupDate: null, pan: null,
  };
  db.kyc = { ...ADDRESS, id: "k1", status: "NOT_SUBMITTED", pan: null, fullName: null, residentialStatus: null, originalsSighted: false };
});

describe("travel details before payment", () => {
  it("asked only when missing, or passed while there is no KYC yet", () => {
    const kind = (travelDate: string | null, kycSubmitted: boolean) => travelStep({ travelDate, kycSubmitted }).kind;
    expect([kind(null, false), kind(day(10), false), kind(day(10), true), kind(day(0), false)]).toEqual(["ASK", "ON_FILE", "ON_FILE", "ON_FILE"]);
    expect([kind(day(-1), false), kind(day(-1), true)]).toEqual(["ASK", "PASSED"]);
  });
  it("60 day rule, pickup not after departure, return not before departure", () => {
    expect(travelErrors({}, null).travel_date).toBe("Enter your departure date");
    expect(travelErrors({ travel_date: day(-1) }, null).travel_date).toMatch(/past/);
    expect(travelErrors({ travel_date: day(61) }, null).travel_date).toMatch(/60 days/);
    expect(travelErrors({ travel_date: day(5) }, day(6)).travel_date).toMatch(/pickup is booked for/);
    expect(travelErrors({ travel_date: day(5), return_date: day(4) }, null).return_date).toBeTruthy();
    for (const n of [0, 60]) expect(travelErrors({ travel_date: day(n), return_date: "" }, null)).toEqual({});
    expect(travelErrors({ travel_date: day(6), return_date: day(6) }, day(6))).toEqual({});
  });
});

describe("POST pay", () => {
  it("refuses payment without a valid departure date, and saves nothing", async () => {
    for (const travel_date of [undefined, day(-1), day(61)]) {
      const r = await pay({ travel_date });
      expect([r.status, r.body.error.rule_id, !!r.body.error.fields.travel_date]).toEqual([422, "ELIG-3", true]);
    }
    db.order.pickupDate = utc(day(9));
    expect((await pay({ travel_date: day(8) })).status).toBe(422);
    expect([db.order.paymentStatus, db.order.travelDate, db.kyc.pan]).toEqual(["NOT_DUE", null, null]);
  });
  it("saves them to the order and the KYC, with the payment", async () => {
    expect((await pay({ travel_date: day(8), return_date: day(12), ticket_number: "pnr77" })).body.status).toBe("PAID");
    expect(db.order).toMatchObject({ travelDate: utc(day(8)), paymentStatus: "PAID", status: "PLACED" });
    expect(db.kyc).toMatchObject({ travelDate: utc(day(8)), returnDate: utc(day(12)), ticketPnrOrNumber: "PNR77", pan: "ABCDE1234F" });
    expect(db.events.map((e) => e.type)).toEqual(["order.travel_added", "kyc.pan_added", "payment.paid"]);
  });
  it("is not asked again, and cannot be changed here, when it is on file", async () => {
    db.order.travelDate = utc(day(20));
    expect((await pay({ travel_date: day(3) })).status).toBe(200);
    expect(db.order.travelDate).toEqual(utc(day(20)));
  });
  it("a KYC is with us and the departure has passed: refused", async () => {
    Object.assign(db.order, { status: "PAYMENT_PENDING", travelDate: utc(day(-2)) });
    db.kyc.status = "APPROVED";
    expect((await pay({ travel_date: day(3) })).body.error.message).toMatch(/has passed/);
  });
});

describe("delivery address of a courier order", () => {
  const typed = { address_line1: " 5  Lake View ", address_line2: "", city: "Kolkata", state: "West Bengal", pincode: "700064" };
  const add = async (extra: Row = {}) => {
    const res = await addAddress(new Request("http://x", { method: "POST", headers: { "x-forwarded-for": String(Math.random()) }, body: JSON.stringify({ token: "x".repeat(12), ...typed, ...extra }) }), { params: Promise.resolve({ ref: "APB-1" }) });
    return { status: res.status, body: await res.json() };
  };
  const dispatch = () => applyTransition("o1", { type: "DISPATCH", courierName: "BlueDart", awb: "123" }, { kind: "ADMIN", name: "x" });
  const seen = () => {
    const o = { ...db.order, createdAt: new Date(), lines: [], kyc: { ...db.kyc } } as never;
    return { dto: toLiveOrderDto(o), pub: toPublicStatus(o) };
  };
  beforeEach(() => {
    Object.assign(db.kyc, NO_ADDRESS);
    db.order.travelDate = utc(day(20));
  });

  it("payment is refused without it, with the KYC form's own checks", async () => {
    const r = await pay();
    expect([r.status, Object.keys(r.body.error.fields)]).toEqual([400, ["address_line1", "city", "state", "pincode"]]);
    expect((await pay({ ...typed, pincode: "12345" })).body.error.fields).toEqual({ pincode: "Enter a valid 6-digit PIN code" });
    expect([db.order.paymentStatus, db.kyc.city]).toEqual(["NOT_DUE", null]);
  });
  it("saved to the KYC record with the payment, and shown to staff", async () => {
    expect((await pay(typed)).status).toBe(200);
    expect(db.kyc).toMatchObject({ addressLine1: "5 Lake View", addressLine2: null, city: "Kolkata", state: "West Bengal", pincode: "700064" });
    expect(db.events.map((e) => e.type)).toContain("order.address_added");
    expect(seen().dto.deliveryAddress).toBe("5 Lake View, Kolkata, West Bengal 700064");
    await dispatch();
    expect(db.order.status).toBe("DISPATCHED");
  });
  it("never asked for Store Pickup, or when one is on file, which payment cannot replace", async () => {
    db.order.fulfilment = "STORE_PICKUP";
    expect((await pay()).status).toBe(200);
    expect(seen().dto.deliveryAddress).toBeNull();
    Object.assign(db.order, { fulfilment: "COURIER", paymentStatus: "NOT_DUE" });
    Object.assign(db.kyc, ADDRESS);
    expect((await pay(typed)).status).toBe(200);
    expect(db.kyc.addressLine1).toBe("12 Road");
  });
  it("already paid without one: dispatch refused, the customer adds it once on the order page, no second payment", async () => {
    Object.assign(db.order, { paymentStatus: "PAID", paymentMode: "ONLINE", payerName: "Asha Verma", amountPaidInr: 47000 });
    await expect(dispatch()).rejects.toMatchObject({ code: "ADDRESS_MISSING" });
    expect(seen().pub).toMatchObject({ needsAddress: true, canPay: false, nextStep: expect.stringContaining("Add your delivery address") });
    expect((await add({ city: "" })).body.error.fields).toEqual({ city: "City is required" });
    expect((await add()).status).toBe(200);
    expect(seen().pub.needsAddress).toBe(false);
    expect(JSON.stringify(seen().pub)).not.toContain("Lake View"); // Track Order never shows it
    expect((await add({ address_line1: "Somewhere else" })).status).toBe(409);
    expect(db.kyc.addressLine1).toBe("5 Lake View");
    await dispatch();
    expect(db.order.amountPaidInr).toBe(47000);
  });
});
