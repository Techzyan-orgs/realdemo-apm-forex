import { beforeEach, describe, expect, it, vi } from "vitest";

/** submitKycForOrder against a fake database: what is written to the order, and what goes in its history. */
type Row = Record<string, unknown>;
const db = vi.hoisted(() => ({ order: {} as Row, kyc: {} as Row, orderWrites: [] as Row[], events: [] as Row[] }));
vi.mock("@/lib/db", () => {
  const read = async () => ({ ...db.order, kyc: { ...db.kyc, documents: DOCS } });
  const tx = {
    $executeRaw: async () => 1,
    order: {
      findUnique: read,
      findUniqueOrThrow: read,
      findMany: async () => [],
      update: async ({ data }: { data: Row }) => {
        db.orderWrites.push(data);
        Object.assign(db.order, data);
        return db.order;
      },
    },
    kycRecord: { update: async ({ data }: { data: Row }) => Object.assign(db.kyc, { ...data, documents: undefined }) },
    kycDocument: { updateMany: async () => ({ count: 0 }) },
    orderEvent: { create: async ({ data }: { data: Row }) => db.events.push(data) },
    auditLog: { create: async () => ({}) },
    store: { findMany: async ({ where }: { where: { id: { in: string[] } } }) => [{ id: "s1", name: "Dum Dum" }, { id: "s2", name: "Park Street" }].filter((s) => where.id.in.includes(s.id)) },
  };
  return { prisma: { ...tx, $transaction: (f: (t: typeof tx) => unknown) => f(tx) }, num: (v: unknown) => Number(v ?? 0) };
});
const DOCS = ["PASSPORT_FRONT", "PASSPORT_BACK", "PAN_CARD", "AIR_TICKET", "ADDRESS_PROOF", "PHOTO"].map((type) => ({ type }));

const { submitKycForOrder } = await import("@/lib/kycSubmit");
const { kycPrefill } = await import("@/lib/kycPrefill");
const { DEFAULT_SETTINGS } = await import("@/config/compliance");

const day = (n: number) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const utc = (key: string) => new Date(`${key}T00:00:00.000Z`);
const customer = { staff: false, actorName: "customer", ip: "x", userAgent: "x" };
const staff = { ...customer, staff: true };
const values = {
  full_name: "Asha Verma", date_of_birth: "1990-01-15", nationality: "Indian", residential_status: "Resident Indian", email: "a@example.com", passport_number: "Z1234567",
  passport_issue_date: "2020-01-01", passport_expiry_date: "2099-01-01", passport_place_of_issue: "Kolkata", address_line1: "12 Road", city: "Kolkata", state: "WB", pincode: "700028",
  travel_date: day(20), ticket_pnr_or_number: "P1", visa_status: "Visa not required", occupation: "Eng", source_of_funds: "Salary / Savings",
  lrs_declaration: true, self_use: true, privacy_consent: true, declaration_name: "Asha Verma",
};
const submit = (extra: Row = {}, who = customer) => {
  const form = new FormData();
  form.set("kyc", JSON.stringify({ ...values, ...extra }));
  return submitKycForOrder("o1", form, who);
};
const notes = () => db.events.filter((e) => /pickup|pan_/.test(String(e.type))).map((e) => `${e.actor}: ${e.message}`);
const written = (key: string) => db.orderWrites.find((w) => key in w)?.[key];

beforeEach(() => {
  db.orderWrites = [];
  db.events = [];
  db.order = {
    id: "o1", ref: "APB-1", side: "BUY", status: "PLACED", fulfilment: "STORE_PICKUP", purpose: "LEISURE", destinationCountry: "US", mobile: "+919811112222", paymentStatus: "PAID", paymentMode: "ONLINE",
    payerName: "Asha Verma", payerMatchesApplicant: false, totalInr: 47000, amountPaidInr: 47000, grossInr: 46000, usdEquivalent: 500, serviceChargeInr: 0, gstInr: 1000, tcsInr: 0,
    refundDueAt: null, dispatchedAt: null, storeId: "s1", pickupDate: utc(day(3)), settingsSnapshot: DEFAULT_SETTINGS, quoteSnapshot: {},
  };
  db.kyc = { id: "k1", status: "NOT_SUBMITTED", pan: "ABCDE1234F", submittedAt: null, fullName: null, originalsSighted: false };
});

describe("pickup slot changed in the KYC form", () => {
  it("is saved, with a note in the history", async () => {
    await submit({ pickup_date: day(6), store_id: "s2" });
    expect(written("pickupDate")).toEqual(utc(day(6)));
    expect(written("store")).toEqual({ connect: { id: "s2" } });
    expect(notes()).toEqual([expect.stringMatching(/^CUSTOMER: Pickup date changed from .+ to .+\. Pickup store changed from Dum Dum to Park Street$/)]);
  });
  it("staff changes are saved too", async () => {
    await submit({ pickup_date: day(5) }, staff);
    expect(written("pickupDate")).toEqual(utc(day(5)));
    expect(notes()[0]).toMatch(/^ADMIN: Pickup date changed/);
  });
  it("writes nothing when it is unchanged, and never for Courier", async () => {
    await submit({ pickup_date: day(3), store_id: "s1" });
    expect(written("pickupDate")).toBeUndefined();
    expect(notes()).toEqual([]);
    Object.assign(db.order, { fulfilment: "COURIER", status: "KYC_REJECTED" });
    await submit({ pickup_date: day(6), store_id: "s2" });
    expect(written("pickupDate")).toBeUndefined();
  });
  it("refuses an unknown store", async () => {
    await expect(submit({ store_id: "nope" })).rejects.toMatchObject({ status: 400, fields: { store_id: "Choose a store" } });
    expect(db.orderWrites).toEqual([]);
  });
  it("a passed date: staff may leave it, the customer must choose a new one, nobody can pick another past date", async () => {
    db.order.pickupDate = utc(day(-2));
    await expect(submit()).rejects.toMatchObject({ fields: { pickup_date: "Pickup date cannot be in the past" } });
    await expect(submit({ pickup_date: day(-1) }, staff)).rejects.toMatchObject({ fields: { pickup_date: expect.any(String) } });
    await submit({ pickup_date: day(-2) }, staff);
    expect(db.order.status).toBe("KYC_SUBMITTED");
    expect(notes()).toEqual([]);
  });
});

describe("PAN given at payment", () => {
  it("is not replaced by the first KYC, even after staff rejected the order before any KYC", async () => {
    for (const s of [{ order: "PLACED", kyc: "NOT_SUBMITTED" }, { order: "KYC_REJECTED", kyc: "REJECTED" }]) {
      db.order.status = s.order;
      db.kyc.status = s.kyc;
      await expect(submit({ pan: "PQRST5678K" })).rejects.toMatchObject({ code: "PAN_ON_FILE", message: expect.not.stringContaining("ABCDE1234F") });
    }
    expect(db.kyc.pan).toBe("ABCDE1234F");
    await submit(); // left alone
    expect([db.kyc.pan, db.order.pan]).toEqual(["ABCDE1234F", "ABCDE1234F"]);
  });
});

describe("PAN after a rejected KYC", () => {
  beforeEach(() => {
    db.order.status = "KYC_REJECTED";
    Object.assign(db.kyc, { status: "REJECTED", submittedAt: new Date(), fullName: "Asha Verma" });
  });
  it("left alone keeps the one on file", async () => {
    await submit({ pan: "" });
    expect([db.kyc.pan, db.order.pan]).toEqual(["ABCDE1234F", "ABCDE1234F"]);
    expect(notes()).toEqual([]);
  });
  it("can be corrected, with only masked values in the history", async () => {
    await submit({ pan: "pqrst5678k" });
    expect([db.kyc.pan, db.order.pan]).toEqual(["PQRST5678K", "PQRST5678K"]);
    expect(notes()).toEqual(["CUSTOMER: PAN changed from ABXXXXXX4F to PQXXXXXX8K"]);
  });
  it("the masked text itself is never accepted as a PAN", async () => {
    await expect(submit({ pan: "ABXXXXXX4F" })).rejects.toMatchObject({ status: 400 });
    expect(db.kyc.pan).toBe("ABCDE1234F");
  });
  it("is never part of the values sent to the form", () => {
    expect(JSON.stringify(kycPrefill({ pan: "ABCDE1234F", fullName: "Asha Verma", priorLrsInr: 0 } as never))).not.toContain("ABCDE1234F");
  });
});
