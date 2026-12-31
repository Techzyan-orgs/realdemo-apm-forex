import { beforeEach, describe, expect, it, vi } from "vitest";

/** submitKycForOrder against a fake database: what is written to the order, and what goes in its history. */
type Row = Record<string, unknown>;
const db = vi.hoisted(() => ({ order: {} as Row, kyc: {} as Row, orderWrites: [] as Row[], superseded: [] as Row[], created: [] as Row[], events: [] as Row[], lookups: [] as Row[] }));
/** the picture itself is tested in documentImage.test.ts */
vi.mock("@/lib/documentImage", () => ({ finishDocumentImage: async (data: Buffer) => ({ data, mime: "image/webp", ext: "webp" }) }));
vi.mock("@/lib/db", () => {
  const read = async () => ({ ...db.order, kyc: { ...db.kyc, documents: DOCS } });
  const tx = {
    $executeRaw: async () => 1,
    order: {
      findUnique: read,
      findUniqueOrThrow: read,
      findMany: async ({ where }: { where: Row }) => {
        db.lookups.push(where);
        return [];
      },
      update: async ({ data }: { data: Row }) => {
        db.orderWrites.push(data);
        Object.assign(db.order, data);
        return db.order;
      },
    },
    kycRecord: {
      update: async ({ data }: { data: Row }) => {
        db.created.push(...((data.documents as { create: Row[] } | undefined)?.create ?? []));
        return Object.assign(db.kyc, { ...data, documents: undefined });
      },
    },
    kycDocument: { findFirst: async () => null, updateMany: async ({ where }: { where: Row }) => db.superseded.push(where) },
    orderEvent: { findFirst: async () => null, create: async ({ data }: { data: Row }) => db.events.push(data) },
    auditLog: { create: async () => ({}) },
    store: { findMany: async ({ where }: { where: { id: { in: string[] } } }) => [{ id: "s1", name: "Dum Dum" }, { id: "s2", name: "Park Street" }].filter((s) => where.id.in.includes(s.id)) },
  };
  return { prisma: { ...tx, $transaction: (f: (t: typeof tx) => unknown) => f(tx) }, num: (v: unknown) => Number(v ?? 0) };
});
vi.mock("@/lib/storage", async (original) => ({
  ...(await original<typeof import("@/lib/storage")>()),
  storage: () => ({ put: async (d: Buffer) => ({ key: "k", size: d.length, sha256: "x" }) }),
}));
const DOCS = ["PASSPORT_FRONT", "PASSPORT_BACK", "PAN_CARD", "AIR_TICKET", "ADDRESS_PROOF", "PHOTO"].map((type) => ({ type }));

const { submitKycForOrder } = await import("@/lib/kycSubmit");
const { kycPrefill, maskedOnFile } = await import("@/lib/kycPrefill");
const { maskStored } = await import("@/lib/payIdentity");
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
const submit = (extra: Row = {}, who = customer, files: [code: string, name: string][] = []) => {
  const form = new FormData();
  for (const [code, name] of files) form.append(`doc_${code}`, new File(["RIFF0000WEBP test"], name));
  form.set("kyc", JSON.stringify({ ...values, ...extra }));
  return submitKycForOrder("o1", form, who);
};
const notes = () => db.events.filter((e) => /pickup|pan_/.test(String(e.type))).map((e) => `${e.actor}: ${e.message}`);
const written = (key: string) => db.orderWrites.find((w) => key in w)?.[key];

beforeEach(() => {
  db.orderWrites = [];
  db.events = [];
  db.lookups = [];
  db.superseded = [];
  db.created = [];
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
});

describe("passport and bank account after a rejected KYC", () => {
  const bank = { payout_mode: "BANK_TRANSFER_PAYOUT", payout_bank_account_name: "Asha Verma", payout_ifsc: "HDFC0001234" };
  const sell = () => Object.assign(db.order, { side: "SELL", paymentStatus: "NOT_DUE", paymentMode: null, payerName: null, amountPaidInr: null });
  beforeEach(() => {
    db.order.status = "KYC_REJECTED";
    Object.assign(db.kyc, { status: "REJECTED", submittedAt: new Date(), fullName: "Asha Verma", passportNumber: "Z7654321", payoutAccountNumber: "000111222333" });
  });

  it("the browser gets masks only", () => {
    const k = { ...db.kyc, priorLrsInr: 0 } as never;
    expect(maskedOnFile(k)).toEqual({ pan: "ABXXXXXX4F", passport_number: "Z7XXXX21", payout_account_number: "00XXXXXXXX33" });
    expect(JSON.stringify([kycPrefill(k), maskedOnFile(k)])).not.toMatch(/ABCDE1234F|Z7654321|000111222333/);
    expect(maskedOnFile(null)).toEqual({});
  });
  it("short numbers are never shown whole", () => {
    expect(["1", "1234", "12345", "123456", "12345678"].map(maskStored)).toEqual(["X", "XXXX", "XXX45", "XXXX56", "12XXXX78"]);
  });
  it("left alone: the stored passport is kept and used for the cash-limit lookup", async () => {
    await submit({ passport_number: "" });
    expect([db.kyc.passportNumber, db.order.passportNumber]).toEqual(["Z7654321", "Z7654321"]);
    expect(db.lookups[0].OR).toContainEqual({ passportNumber: "Z7654321" });
  });
  it("changed: the new passport is saved and used", async () => {
    await submit({ passport_number: "a1112223" });
    expect([db.kyc.passportNumber, db.order.passportNumber]).toEqual(["A1112223", "A1112223"]);
    expect(db.lookups[0].OR).toContainEqual({ passportNumber: "A1112223" });
  });
  it("a new nationality is checked against the stored passport", async () => {
    Object.assign(db.kyc, { passportNumber: "533401234" });
    await expect(submit({ passport_number: "", nationality: "Indian" })).rejects.toMatchObject({ fields: { passport_number: expect.stringContaining("A1234567") } });
    expect(db.kyc.passportNumber).toBe("533401234");
    await submit({ passport_number: "", nationality: "British" });
    expect(db.kyc.passportNumber).toBe("533401234");
  });
  it("bank account: kept when empty, replaced when typed", async () => {
    sell();
    await submit({ ...bank });
    expect(db.kyc.payoutAccountNumber).toBe("000111222333");
    db.order.status = "KYC_REJECTED";
    db.kyc.status = "REJECTED";
    await submit({ ...bank, payout_account_number: "999888777666" });
    expect(db.kyc.payoutAccountNumber).toBe("999888777666");
  });
  it("switching payout mode: a half-typed account never replaces the stored one", async () => {
    sell();
    await submit({ payout_mode: "CASH_PAYOUT", payout_account_number: "99" });
    expect(db.kyc).toMatchObject({ payoutMode: "CASH_PAYOUT", payoutAccountNumber: "000111222333" });
  });
  it("switching to bank transfer with nothing on file still needs the account number", async () => {
    sell();
    db.kyc.payoutAccountNumber = null;
    await expect(submit({ ...bank })).rejects.toMatchObject({ fields: { payout_account_number: "Account number is required" } });
  });
  it("masked text is never accepted, from customers or staff", async () => {
    sell();
    for (const who of [customer, staff])
      await expect(submit({ ...bank, nationality: "British", passport_number: "Z7XXXX21", payout_account_number: "00XXXXXXXX33" }, who)).rejects.toMatchObject({
        fields: { passport_number: "Type the full passport number", payout_account_number: "Type the full account number" },
      });
    expect(db.kyc).toMatchObject({ passportNumber: "Z7654321", payoutAccountNumber: "000111222333" });
  });
  it("staff entry is unchanged: an empty passport number is still refused", async () => {
    await expect(submit({ passport_number: "" }, staff)).rejects.toMatchObject({ fields: { passport_number: "Passport number is required" } });
  });
});

describe("several files of one type", () => {
  it("new files replace every earlier file of that type, and no other type", async () => {
    Object.assign(db.order, { status: "KYC_REJECTED" });
    db.kyc.status = "REJECTED";
    await submit({}, customer, [["AIR_TICKET", "out.pdf"], ["AIR_TICKET", "back.pdf"], ["OTHER", "note.pdf"]]);
    expect(db.created.map((d) => [d.type, d.originalFilename])).toEqual([["AIR_TICKET", "out.webp"], ["AIR_TICKET", "back.webp"], ["OTHER", "note.webp"]]);
    expect(db.superseded).toHaveLength(1);
    expect(new Set((db.superseded[0].type as { in: string[] }).in)).toEqual(new Set(["AIR_TICKET", "OTHER"]));
    expect(db.superseded[0].superseded).toBe(false);
  });
  it("no new files: nothing is replaced", async () => {
    await submit();
    expect([db.created, db.superseded]).toEqual([[], []]);
  });
});

describe("courier documents checked at the door", () => {
  beforeEach(() => {
    Object.assign(db.order, { fulfilment: "COURIER", status: "PLACED", dispatchedAt: null, travelDate: utc(day(20)), storeId: null, pickupDate: null });
    Object.assign(db.kyc, { returnDate: utc(day(30)), ticketPnrOrNumber: "PNR9" });
  });
  const dispatched = (kycStatus = "NOT_SUBMITTED") => {
    Object.assign(db.order, { status: "DISPATCHED", dispatchedAt: new Date() });
    db.kyc.status = kycStatus;
  };
  it("staff can enter the KYC only after dispatch; the order stays dispatched", async () => {
    await expect(submit({}, staff)).rejects.toMatchObject({ code: "ILLEGAL_TRANSITION" });
    dispatched();
    await submit({}, staff);
    expect([db.order.status, db.kyc.status, db.kyc.enteredBy]).toEqual(["DISPATCHED", "SUBMITTED", "STAFF"]);
    expect(db.kyc.declarationIp).toBe("recorded at the door (x)");
  });
  it("the customer can still upload after dispatch, and again after a rejection, but not twice", async () => {
    for (const s of ["NOT_SUBMITTED", "REJECTED"]) {
      dispatched(s);
      await submit();
      expect([db.order.status, db.kyc.status]).toEqual(["DISPATCHED", "SUBMITTED"]);
    }
    await expect(submit()).rejects.toMatchObject({ code: "ILLEGAL_TRANSITION" });
    dispatched("APPROVED");
    await expect(submit()).rejects.toMatchObject({ code: "ILLEGAL_TRANSITION" });
  });
  it("a balance and a name mismatch found at the door are flagged", async () => {
    dispatched();
    db.order.payerName = "Ravi Kumar";
    await submit({ prior_lrs_inr: 1100000, pan: "PQRST5678K" }, staff); // paid by somebody else, so with this traveller's own PAN
    expect(Number(db.order.totalInr)).toBeGreaterThan(47000);
    expect(db.order.amountPaidInr).toBe(47000);
    expect(db.events.map((e) => e.type)).toEqual(expect.arrayContaining(["payment.payer_mismatch", "payment.balance_due"]));
  });
  const given = { addressLine1: "5 Lake View", addressLine2: null, city: "Kolkata", state: "West Bengal", pincode: "700064" };
  const sameTyped = { address_line1: " 5  lake view", city: "Kolkata", state: "West Bengal", pincode: "700064" };
  const addressNotes = () => db.events.filter((e) => e.type === "order.address_changed").map((e) => `${e.actor}: ${e.message}`);
  it("address changed in a later KYC before dispatch: saved, with a note", async () => {
    Object.assign(db.kyc, given);
    await submit();
    expect(db.kyc.addressLine1).toBe("12 Road");
    expect(addressNotes()).toEqual(["CUSTOMER: Delivery address changed from 5 Lake View, Kolkata, West Bengal 700064 to 12 Road, Kolkata, WB 700028"]);
  });
  it("no note when it is the same, when there was none, or for Store Pickup", async () => {
    Object.assign(db.kyc, given);
    await submit(sameTyped);
    db.order.status = "PLACED";
    Object.assign(db.kyc, { status: "NOT_SUBMITTED", addressLine1: null, city: null, state: null, pincode: null });
    await submit();
    Object.assign(db.order, { fulfilment: "STORE_PICKUP", status: "PLACED", storeId: "s1", pickupDate: utc(day(3)) });
    Object.assign(db.kyc, { status: "NOT_SUBMITTED" }, given);
    await submit();
    expect(addressNotes()).toEqual([]);
  });
  it("after dispatch the customer cannot change it, staff can with a note, and a blank staff form keeps it", async () => {
    dispatched();
    Object.assign(db.kyc, given);
    await expect(submit()).rejects.toMatchObject({ status: 409, code: "ADDRESS_LOCKED", fields: { address_line1: expect.stringContaining("on its way to 5 Lake View") } });
    expect([db.kyc.addressLine1, db.kyc.status]).toEqual(["5 Lake View", "NOT_SUBMITTED"]);
    await submit(sameTyped);
    expect(db.kyc.status).toBe("SUBMITTED");
    dispatched("REJECTED");
    await submit({ address_line1: "", city: "", state: "", pincode: "" }, staff);
    expect(addressNotes()).toEqual([]);
    dispatched("REJECTED");
    await submit({}, staff);
    expect(addressNotes()).toEqual([expect.stringMatching(/^ADMIN: Delivery address changed after dispatch from 5 lake view.* to 12 Road/i)]);
  });
  it("travel details given at payment are not erased by a blank staff form, but the customer can clear them", async () => {
    dispatched();
    await submit({ travel_date: "", ticket_pnr_or_number: "" }, staff);
    expect(db.kyc).toMatchObject({ travelDate: utc(day(20)), returnDate: utc(day(30)), ticketPnrOrNumber: "PNR9" });
    dispatched("REJECTED");
    await submit({ return_date: "" });
    expect(db.kyc.returnDate).toBeNull();
  });
});
