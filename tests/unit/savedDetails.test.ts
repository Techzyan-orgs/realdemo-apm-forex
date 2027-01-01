import { beforeEach, describe, expect, it, vi } from "vitest";

/** Returning customers: unlocking, what is offered, what may be reused, and files that are never copied. */
type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const db = vi.hoisted(() => ({ kycs: [] as Row[], orders: [] as Row[], stored: [] as string[], consumed: [] as string[], events: [] as Row[], audits: [] as Row[], otpOk: true }));

/** the picture itself is tested in documentImage.test.ts */
vi.mock("@/lib/documentImage", () => ({ finishDocumentImage: async (data: Buffer) => ({ data, mime: "image/webp", ext: "webp" }) }));
vi.mock("@/lib/otp", async () => {
  const { IntakeError } = await import("@/lib/kycIntake");
  return {
    assertOtpVerified: async (proof: string | null, mobile: string) => {
      if (!db.otpOk || proof !== `proof-for-${mobile}`) throw new IntakeError(403, "OTP_REQUIRED", "Please verify your mobile number to place the order.");
    },
    consumeOtp: async (_tx: unknown, proof: string) => void db.consumed.push(proof),
  };
});
vi.mock("@/lib/audit", () => ({ audit: async (_: unknown, e: Row) => void db.audits.push(e) }));
vi.mock("@/lib/storage", async (original) => ({
  ...(await original<typeof import("@/lib/storage")>()),
  storage: () => ({ put: async (d: Buffer) => { const key = `kyc/new-${db.stored.push(d.toString())}`; return { key, size: d.length, sha256: "?" }; } }),
}));
vi.mock("@/lib/quoteService", () => ({ aggregatePriorBuyInr: async () => 0 }));
vi.mock("@/lib/db", () => {
  const orderOf = (k: Row) => db.orders.find((o) => o.id === k.orderId)!;
  const kycRecord = {
    findFirst: async ({ where, orderBy }: Row) => {
      const hit = db.kycs
        .filter((k) => where.status.in.includes(k.status) && k.submittedAt && k.fullName)
        .filter((k) => orderOf(k).mobile === where.order.mobile && orderOf(k).id !== where.order.id?.not)
        .filter((k) => orderOf(k).verified === (where.order.events.some.type === "mobile.verified"))
        .sort((a, b) => (orderBy.submittedAt === "desc" ? b.submittedAt - a.submittedAt : 0))[0];
      return hit ? { ...hit, order: orderOf(hit), documents: hit.documents.filter((d: Row) => !d.superseded) } : null;
    },
    update: async ({ where, data }: Row) => {
      const k = db.kycs.find((x) => x.id === where.id || x.orderId === where.orderId)!;
      const { documents, ...rest } = data;
      Object.assign(k, rest);
      k.documents.push(...(documents?.create ?? []));
    },
    updateMany: async ({ where, data }: Row) => (Object.assign(db.kycs.find((x) => x.orderId === where.orderId)!, data), { count: 1 }),
  };
  const find = async ({ where }: Row) => {
    const o = db.orders.find((x) => x.id === where.id || x.ref === where.ref);
    return o ? { ...o, kyc: db.kycs.find((k) => k.orderId === o.id) ?? null } : null;
  };
  const tx = {
    $executeRaw: async () => 1,
    kycRecord,
    order: { findUnique: find, findUniqueOrThrow: find, update: async ({ where, data }: Row) => Object.assign(db.orders.find((o) => o.id === where.id)!, data) },
    kycDocument: {
      updateMany: async () => ({ count: 0 }),
      findFirst: async ({ where }: Row) => db.kycs.filter((k) => orderOf(k).mobile === where.kyc.order.mobile).flatMap((k) => k.documents).find((d: Row) => d.sha256 === where.sha256) ?? null,
    },
    orderEvent: { create: async ({ data }: Row) => void db.events.push(data), findFirst: async ({ where }: Row) =>
        where.type === "mobile.verified" ? (db.orders.find((o) => o.id === where.orderId)?.verified ? { id: "e" } : null) : (db.events.findLast((e) => e.type === where.type && e.orderId === where.orderId) ?? null) },
    auditLog: { create: async () => ({}) },
  };
  return { prisma: { ...tx, $transaction: (f: (t: typeof tx) => unknown) => f(tx) }, num: (v: unknown) => Number(v ?? 0) };
});

const { addressProofIsOld, compareFacts, sameTrip, uploadAgainReason } = await import("@/lib/savedRules");
const S = await import("@/lib/savedDetails");
const { POST: unlock } = await import("@/app/api/saved-details/route");
const { POST: payRoute } = await import("@/app/api/orders/[ref]/pay/route");
const { withStoredDocuments } = await import("@/lib/kycIntake");
const storeDocuments = (files: Parameters<typeof withStoredDocuments>[0], mobile: string) => withStoredDocuments(files, { mobile, ref: "APB-1" }, async (stored) => stored);
const { submitKycForOrder } = await import("@/lib/kycSubmit");
const { sha256 } = await import("@/lib/storage");
const { orderToken } = await import("@/lib/tokens");
const { DEFAULT_SETTINGS } = await import("@/config/compliance");

const M = "+919811100011";
const ist = (n: number) => new Date(Date.now() + 5.5 * 3600000 + n * 86400000).toISOString().slice(0, 10);
const utc = (key: string) => new Date(`${key}T00:00:00.000Z`);
const doc = (id: string, type: string, o: Row = {}) => ({ id, type, originalFilename: `${id}.jpg`, mime: "image/jpeg", sizeBytes: 10, storageKey: `kyc/${id}`, sha256: `sha-${id}`, superseded: false, createdAt: new Date("2026-12-20T06:00:00Z"), reusedFromId: null, reusedFrom: null, ...o });
const order = (id: string, o: Row = {}) => ({
  id, ref: `APB-${id}`, mobile: M, verified: true, side: "BUY", status: "PLACED", fulfilment: "COURIER", purpose: "LEISURE", destinationCountry: "US", travelDate: utc(ist(20)), paymentStatus: "NOT_DUE", paymentMode: null,
  payerName: null, payerMatchesApplicant: false, totalInr: 47000, amountPaidInr: null, grossInr: 46000, usdEquivalent: 500, serviceChargeInr: 0, gstInr: 1000, tcsInr: 0, refundDueAt: null, dispatchedAt: null, storeId: null, pickupDate: null,
  settingsSnapshot: DEFAULT_SETTINGS, quoteSnapshot: {}, pan: null, ...o,
});
const person = {
  fullName: "Asha Verma", dateOfBirth: utc("1990-01-15"), gender: "Female", nationality: "Indian", residentialStatus: "Resident Indian", email: "asha@example.com", occupation: "Engineer", pan: "ABCDE1234F",
  passportNumber: "Z1234567", passportIssueDate: utc("2020-01-01"), passportExpiryDate: utc("2099-01-01"), passportPlaceOfIssue: "Kolkata", addressLine1: "5 Lake View", addressLine2: null, city: "Kolkata", state: "West Bengal", pincode: "700064",
  addressDiffersFromPassport: false, payoutAccountNumber: null, payoutBankAccountName: null, payoutIfsc: null, sourceOfFunds: "Salary / Savings", priorLrsInr: 5000, visaStatus: "Visa held", ticketPnrOrNumber: "PNR1", declarationName: "Asha Verma", originalsSighted: true,
};
const ALL = ["PASSPORT_FRONT", "PASSPORT_BACK", "PAN_CARD", "PHOTO", "ADDRESS_PROOF", "AIR_TICKET", "VISA", "OTHER"];
const kyc = (orderId: string, status: string, o: Row = {}) => ({ id: `k-${orderId}`, orderId, status, submittedAt: new Date("2026-12-20T06:00:00Z"), rejectionReason: null, ...person, documents: ALL.map((t) => doc(`${orderId}-${t}`, t)), ...o });
const empty = (orderId: string, o: Row = {}) => ({ id: `k-${orderId}`, orderId, status: "NOT_SUBMITTED", submittedAt: null, documents: [], originalsSighted: false, pan: null, fullName: null, passportNumber: null, payoutAccountNumber: null, addressLine1: null, addressLine2: null, city: null, state: null, pincode: null, returnDate: null, residentialStatus: null, ticketPnrOrNumber: null, ...o });

const call = async (body: Row = {}) => {
  const res = await unlock(new Request("http://x", { method: "POST", headers: { "x-forwarded-for": String(Math.random()) }, body: JSON.stringify({ mobile: M, otp: `proof-for-${M}`, ...body }) }));
  return { status: res.status, body: await res.json() };
};
/** the form as the browser sends it after filling in saved details */
const typed = {
  full_name: "Asha Verma", date_of_birth: "1990-01-15", nationality: "Indian", residential_status: "Resident Indian", email: "asha@example.com", occupation: "Engineer", passport_issue_date: "2020-01-01", passport_expiry_date: "2099-01-01", passport_place_of_issue: "Kolkata",
  address_line1: "5 Lake View", city: "Kolkata", state: "West Bengal", pincode: "700064", travel_date: ist(20), destination_country: "US", ticket_pnr_or_number: "PNR1", visa_status: "Visa held", source_of_funds: "Salary / Savings",
  lrs_declaration: true, self_use: true, privacy_consent: true, declaration_name: "Asha Verma",
};
const source = async () => (await S.loadSaved(M))!;
const use = async (wanted: string[]) => ({ source: await source(), wanted }) as Parameters<typeof S.reuseDocuments>[0];
const refusedBy = (f: () => unknown) => {
  try {
    f();
  } catch (e) {
    return Object.keys((e as Row).fields).map((k) => k.slice(4));
  }
  return [];
};

beforeEach(() => {
  delete process.env.SAVED_DETAILS;
  Object.assign(db, { kycs: [kyc("1", "APPROVED")], orders: [order("1", { status: "HANDED_OVER" })], stored: [], consumed: [], events: [], audits: [], otpOk: true });
});

describe("unlocking", () => {
  it("needs a proof for this very number, and says the same whether or not anything is stored", async () => {
    const noProof = await call({ otp: "some-other-proof" });
    const otherNumber = await call({ mobile: "+919811100099", otp: `proof-for-${M}` });
    expect([noProof.status, otherNumber.status]).toEqual([403, 403]);
    expect(noProof.body).toEqual(otherNumber.body);
    expect(db.audits).toEqual([]);
  });
  it("says that nothing was found only after the OTP", async () => {
    expect(await call({ mobile: "+919811100099", otp: "proof-for-+919811100099" })).toEqual({ status: 200, body: { found: false } });
  });
  it("switch: on by default, off closes the route, the submission and the payment page", async () => {
    expect([undefined, "", "on", "off", "OFF", "false"].map((v) => S.savedDetailsEnabled(v))).toEqual([true, true, true, false, false, false]);
    const version = S.savedVersion(M, await source());
    process.env.SAVED_DETAILS = "off";
    expect(await S.loadSaved(M)).toBeNull();
    expect((await call()).status).toBe(404);
    const f = new FormData();
    f.set("saved", JSON.stringify({ version, reuse: [] }));
    await expect(S.savedForSubmit(f, M)).rejects.toMatchObject({ code: "SAVED_CHANGED" });
    expect(await S.savedForPayment({ id: "1", mobile: M, kyc: null })).toBeNull();
  });
  it("a late KYC order must belong to the number and carry its token", async () => {
    db.orders.push(order("9", { mobile: "+919811100099" }), order("2"));
    db.kycs.push(empty("2"));
    expect((await call({ ref: "APB-9", token: orderToken("APB-9", "+919811100099") })).status).toBe(404);
    expect((await call({ ref: "APB-2", token: "wrong" })).status).toBe(404);
    expect((await call({ ref: "APB-2", token: orderToken("APB-2", M) })).body.found).toBe(true);
  });
});

describe("what the browser gets", () => {
  it("personal, passport and address details; numbers masked; nothing about the trip, money or consents", async () => {
    const { body } = await call();
    const d = body.details;
    expect(d.values).toMatchObject({ full_name: "Asha Verma", passport_expiry_date: "2099-01-01", address_line1: "5 Lake View", occupation: "Engineer" });
    expect(d.masks).toEqual({ pan: "ABXXXXXX4F", passport_number: "Z1XXXX67" });
    for (const k of ["travel_date", "destination_country", "visa_status", "ticket_pnr_or_number", "source_of_funds", "prior_lrs_inr", "declaration_name", "lrs_declaration", "privacy_consent", "self_use", "pan", "passport_number"])
      expect(d.values).not.toHaveProperty(k);
    expect(JSON.stringify(body)).not.toMatch(/ABCDE1234F|Z1234567|kyc\/|sha-|k-1|APB-1/);
    expect(db.audits).toEqual([expect.objectContaining({ action: "saved_details.opened", entityId: "1" })]);
  });
  it("documents: kind, name and date only, and never 'other' files", async () => {
    const { docs } = (await call()).body.details;
    expect(docs.map((d: Row) => d.type)).toEqual(ALL.filter((t) => t !== "OTHER"));
    expect(docs[0]).toEqual({ type: "PASSPORT_FRONT", names: ["1-PASSPORT_FRONT.jpg"], uploadedOn: "2026-12-20" });
  });
  it("details from the newest KYC that was not rejected, documents from the newest approved one", async () => {
    db.orders.push(order("2"), order("3"), order("4", { verified: false }));
    db.kycs.push(kyc("2", "SUBMITTED", { submittedAt: new Date("2026-12-25"), occupation: "Doctor" }), kyc("3", "REJECTED", { submittedAt: new Date("2026-12-28"), occupation: "Pilot" }), kyc("4", "APPROVED", { submittedAt: new Date("2026-12-29"), occupation: "Unverified number" }));
    const s = await source();
    expect([s.details.occupation, s.details.orderId, s.approved?.orderId]).toEqual(["Doctor", "2", "1"]);
  });
  it("another traveller on the same number: their documents are not offered for these details", async () => {
    db.orders.push(order("2"));
    db.kycs.push(kyc("2", "SUBMITTED", { submittedAt: new Date("2026-12-25"), fullName: "Ravi Verma", passportNumber: "Y7654321", pan: "PQRST5678K" }));
    const d = S.savedForBrowser(M, await source());
    expect([d.values.full_name, d.docs]).toEqual(["Ravi Verma", []]);
  });
  it("expired passport: no number, no dates, no pages, no visa", async () => {
    db.kycs[0].passportExpiryDate = utc(ist(0));
    const d = S.savedForBrowser(M, await source());
    expect([d.passportExpired, d.masks, d.values.passport_expiry_date]).toEqual([true, { pan: "ABXXXXXX4F" }, undefined]);
    expect(d.docs.map((x) => x.type)).toEqual(["PAN_CARD", "PHOTO", "ADDRESS_PROOF", "AIR_TICKET"]);
  });
  it("a PAN given at payment for this order decides about the PAN card", async () => {
    expect(S.savedForBrowser(M, await source(), "PQRST5678K").docs.map((d) => d.type)).not.toContain("PAN_CARD");
  });
  it("the date is that of the first upload, also after several reuses", async () => {
    db.kycs[0].documents = [doc("r", "PHOTO", { reusedFromId: "root", reusedFrom: { createdAt: new Date("2026-05-02T06:00:00Z") } })];
    const s = await source();
    expect(S.savedForBrowser(M, s).docs[0].uploadedOn).toBe("2026-05-02");
    expect(S.reuseDocuments({ source: s, wanted: ["PHOTO"] }, { ...typed, pan: person.pan, passport_number: person.passportNumber }, new Set())[0].reusedFromId).toBe("root");
  });
});

describe("what a change makes unusable", () => {
  const same = { name: false, passport: false, pan: false, address: false };
  const again = (c: Partial<typeof same>) => ALL.filter((t) => uploadAgainReason(t as never, { ...same, ...c }));
  it("each detail and the documents that prove it", () => {
    expect(again({})).toEqual([]);
    expect(again({ passport: true })).toEqual(["PASSPORT_FRONT", "PASSPORT_BACK", "VISA"]);
    expect(again({ pan: true })).toEqual(["PAN_CARD"]);
    expect(again({ address: true })).toEqual(["ADDRESS_PROOF"]);
    expect(again({ name: true })).toEqual(ALL.filter((t) => t !== "OTHER"));
  });
  it("capitals and spaces are not a change", () => {
    const f = { name: "Asha Verma", passport: { number: "Z1234567", issued: "2020-01-01", expires: "2032-01-01", place: "Kolkata", born: "1990-01-15" }, pan: "ABCDE1234F", address: { addressLine1: "5 Lake View", city: "Kolkata", state: "WB", pincode: "700064" } };
    expect(compareFacts({ name: " asha  VERMA", passport: { ...f.passport, number: "z1234567", place: " KOLKATA" }, pan: "abcde1234f", address: { ...f.address, addressLine1: "5  lake view " } }, f)).toEqual(same);
  });
  it("each printed passport detail counts like the passport number", () => {
    const p = { number: "Z1234567", issued: "2020-01-01", expires: "2032-01-01", place: "Kolkata", born: "1990-01-15" };
    const f = { name: "Asha Verma", passport: p, pan: "ABCDE1234F", address: {} };
    for (const o of [{ number: "Y1" }, { issued: "2020-01-02" }, { expires: "2033-01-01" }, { place: "Delhi" }, { born: "1990-01-16" }])
      expect(compareFacts({ ...f, passport: { ...p, ...o } }, f)).toEqual({ ...same, passport: true });
  });
  it("trip documents: same destination and date, not departed", () => {
    const trip = { destination: "US", date: ist(20) };
    expect(sameTrip(trip, trip)).toBe(true);
    for (const other of [{ ...trip, destination: "TH" }, { ...trip, date: ist(21) }, { destination: null, date: null }]) expect(sameTrip(trip, other)).toBe(false);
    expect(sameTrip({ ...trip, date: ist(-1) }, { ...trip, date: ist(-1) })).toBe(false);
  });
  it("address proof: checked again after two months", () => {
    const at = new Date("2026-12-31T06:00:00Z");
    expect([addressProofIsOld("2026-10-31", at), addressProofIsOld("2026-10-30", at), addressProofIsOld("2026-12-01", at)]).toEqual([false, true, false]);
  });
  it("the server has the final say, whatever the browser asks for", async () => {
    const v = { ...typed, pan: person.pan, passport_number: person.passportNumber };
    const ids = ALL.filter((t) => t !== "OTHER");
    const u = await use(ids);
    expect(S.reuseDocuments(u, v, new Set())).toHaveLength(7);
    const refused = (o: Row) => refusedBy(() => S.reuseDocuments(u, { ...v, ...o }, new Set()));
    expect(refused({ full_name: "Ravi Verma" })).toEqual(ids);
    expect(refused({ passport_number: "Y7654321" })).toEqual(["PASSPORT_FRONT", "PASSPORT_BACK", "VISA"]);
    for (const o of [{ passport_expiry_date: "2098-01-01" }, { passport_issue_date: "2020-01-02" }, { passport_place_of_issue: "Delhi" }, { date_of_birth: "1990-01-16" }])
      expect(refused(o)).toEqual(["PASSPORT_FRONT", "PASSPORT_BACK", "VISA"]);
    expect(refused({ address_line1: "9 New Road" })).toEqual(["ADDRESS_PROOF"]);
    expect(refused({ destination_country: "TH" })).toEqual(["AIR_TICKET", "VISA"]);
    expect(refusedBy(() => S.reuseDocuments({ ...u, wanted: ["OTHER"] }, v, new Set()))).toEqual(["OTHER"]);
    db.kycs[0].passportExpiryDate = utc(ist(-1));
    const late = await use(["PASSPORT_FRONT"]);
    expect(refusedBy(() => S.reuseDocuments(late, v, new Set()))).toEqual(["PASSPORT_FRONT"]);
  });
  it("a new file is used instead of the stored one", async () => {
    const v = { ...typed, pan: "PQRST5678K", passport_number: person.passportNumber };
    expect(S.reuseDocuments(await use(["PAN_CARD", "PHOTO"]), v, new Set(["PAN_CARD"])).map((d) => d.type)).toEqual(["PHOTO"]);
  });
});

describe("submitting a late KYC from saved details", () => {
  const REUSE = ["PASSPORT_FRONT", "PASSPORT_BACK", "PAN_CARD", "PHOTO", "ADDRESS_PROOF", "AIR_TICKET", "VISA"];
  const submit = async (values: Row = {}, o: Row = {}) => {
    const f = new FormData();
    f.set("kyc", JSON.stringify({ ...typed, ...values }));
    f.set("saved", JSON.stringify({ version: o.version ?? S.savedVersion(M, (await S.loadSaved(M, "2"))!), reuse: o.reuse ?? REUSE }));
    if (o.otp !== null) f.set("otp", `proof-for-${M}`);
    for (const [code, body] of o.files ?? []) f.append(`doc_${code}`, new File([body], `${code}.webp`));
    return submitKycForOrder("2", f, { staff: false, actorName: "customer", ip: "x", userAgent: "x" });
  };
  beforeEach(() => {
    db.orders.push(order("2"));
    db.kycs.push(empty("2"));
  });
  const second = () => db.kycs.find((k) => k.orderId === "2")!;

  it("everything reused: own copy of the details, shared files, linked back, noted for staff, OTP used up", async () => {
    const before = structuredClone(db.kycs[0]);
    await submit();
    expect(second()).toMatchObject({ status: "SUBMITTED", fullName: "Asha Verma", pan: "ABCDE1234F", passportNumber: "Z1234567", savedFromOrderId: "1" });
    expect(second().documents.map((d: Row) => [d.type, d.storageKey, d.reusedFromId])).toEqual(REUSE.map((t) => [t, `kyc/1-${t}`, `1-${t}`]));
    expect(db.stored).toEqual([]);
    expect(db.consumed).toEqual([`proof-for-${M}`]);
    expect(db.events.find((e) => e.type === "kyc.saved_details_used")).toMatchObject({ actor: "CUSTOMER", message: expect.stringMatching(/details filled in from order APB-1\. Reused from order APB-1: Passport - photo page, /), meta: { detailsFrom: "APB-1", documentsFrom: "APB-1", documents: REUSE } });
    expect(db.kycs[0]).toEqual(before); // the earlier order is untouched
    second().fullName = "Edited later";
    expect(db.kycs[0].fullName).toBe("Asha Verma");
  });
  it("without the OTP, or after the saved details changed, nothing is saved", async () => {
    await expect(submit({}, { otp: null })).rejects.toMatchObject({ code: "OTP_REQUIRED" });
    await expect(submit({}, { version: "old" })).rejects.toMatchObject({ code: "SAVED_CHANGED" });
    expect(second().status).toBe("NOT_SUBMITTED");
  });
  it("new passport and address: only those documents are uploaded again", async () => {
    const values = { passport_number: "Y7654321", address_line1: "9 New Road" };
    await expect(submit(values)).rejects.toMatchObject({ fields: { "doc.PASSPORT_FRONT": expect.stringContaining("passport details"), "doc.ADDRESS_PROOF": expect.stringContaining("address") } });
    await submit(values, { reuse: ["PAN_CARD", "PHOTO", "AIR_TICKET"], files: [["PASSPORT_FRONT", "RIFF0000WEBP a"], ["PASSPORT_BACK", "RIFF0000WEBP b"], ["VISA", "RIFF0000WEBP c"], ["ADDRESS_PROOF", "RIFF0000WEBP d"]] });
    expect(second().passportNumber).toBe("Y7654321");
    expect(db.stored).toHaveLength(4);
    expect(second().documents.filter((d: Row) => d.reusedFromId).map((d: Row) => d.type)).toEqual(["PAN_CARD", "PHOTO", "AIR_TICKET"]);
  });
  const NEW_FILES = ["PASSPORT_FRONT", "PASSPORT_BACK", "PAN_CARD", "PHOTO", "ADDRESS_PROOF", "AIR_TICKET", "VISA"].map((t) => [t, `RIFF0000WEBP asha ${t}`]);
  const other = { full_name: "Bina Roy", declaration_name: "Bina Roy" };
  it("another name, sent straight to the server: no saved number, no saved document, no link to the earlier order", async () => {
    // her own files, but the numbers left out as if they were still the masked ones
    await expect(submit(other, { reuse: [], files: NEW_FILES })).rejects.toMatchObject({ fields: { pan: "PAN is required", passport_number: "Passport number is required" } });
    await expect(submit({ ...other, pan: "PQRST5678K", passport_number: "Y7654321" }, { reuse: ["PHOTO"], files: NEW_FILES.filter(([t]) => t !== "PHOTO") })).rejects.toMatchObject({ fields: { "doc.PHOTO": expect.stringContaining("the name is different") } });
    expect([second().status, second().pan, second().passportNumber]).toEqual(["NOT_SUBMITTED", null, null]);

    await submit({ ...other, pan: "PQRST5678K", passport_number: "Y7654321" }, { reuse: [], files: NEW_FILES });
    expect(second()).toMatchObject({ fullName: "Bina Roy", pan: "PQRST5678K", passportNumber: "Y7654321" });
    expect(second().savedFromOrderId ?? null).toBeNull();
    expect(db.events.some((e) => e.type === "kyc.saved_details_used")).toBe(false);
  });
  it("capitals and spaces in the name are not a change", async () => {
    await submit({ full_name: "ASHA  verma", declaration_name: "asha verma" });
    expect(second()).toMatchObject({ pan: "ABCDE1234F", savedFromOrderId: "1" });
  });
  it("changed expiry date: the old passport pages are refused, new ones accepted", async () => {
    const v = { passport_expiry_date: "2098-01-01" };
    await expect(submit(v)).rejects.toMatchObject({ fields: { "doc.PASSPORT_FRONT": expect.stringContaining("the passport details are different"), "doc.PASSPORT_BACK": expect.any(String) } });
    await submit(v, { reuse: ["PAN_CARD", "PHOTO", "ADDRESS_PROOF", "AIR_TICKET"], files: NEW_FILES.filter(([t]) => /PASSPORT|VISA/.test(t)) });
    expect(second().status).toBe("SUBMITTED");
  });
  it("a saved PAN used at payment stays with its owner: a KYC for another name brings its own", async () => {
    second().pan = "ABCDE1234F";
    db.events.push({ orderId: "2", type: "kyc.pan_added", meta: { savedFrom: "APB-1", panName: "Asha Verma" } });
    const own = { ...other, passport_number: "Y7654321" };
    await expect(submit(own, { reuse: [], files: NEW_FILES })).rejects.toMatchObject({ code: "PAN_OTHER_NAME", fields: { pan: expect.stringContaining("different name") } });
    await submit({ ...own, pan: "PQRST5678K" }, { reuse: [], files: NEW_FILES });
    expect(second().pan).toBe("PQRST5678K");
    expect(db.events.map((e) => e.message)).toContain("PAN changed from ABXXXXXX4F to PQXXXXXX8K");
  });
  it("... and is still locked for its owner", async () => {
    second().pan = "ABCDE1234F";
    db.events.push({ orderId: "2", type: "kyc.pan_added", meta: { savedFrom: "APB-1", panName: "Asha Verma" } });
    await expect(submit({ pan: "PQRST5678K" })).rejects.toMatchObject({ code: "PAN_ON_FILE" });
    await submit();
    expect(second().pan).toBe("ABCDE1234F");
  });
  it("validated like any other KYC: a document that is neither uploaded nor reused is still required", async () => {
    await expect(submit({}, { reuse: REUSE.slice(1) })).rejects.toMatchObject({ fields: { "doc.PASSPORT_FRONT": "This document is required" } });
  });
  it("reuseInfo gives staff the source of each document", () => {
    const at = new Date("2026-12-20T06:00:00Z");
    const from = { createdAt: at, kyc: { order: { ref: "APB-1" } } };
    expect(S.reuseInfo({ savedFrom: { ref: "APB-1" }, documents: [{ id: "a", type: "PHOTO", superseded: false, reusedFrom: from }, { id: "b", type: "VISA", superseded: false, reusedFrom: null }] })).toEqual({
      detailsFromRef: "APB-1", documents: [{ id: "a", type: "PHOTO", superseded: false, fromRef: "APB-1", uploadedAt: at.toISOString() }],
    });
    expect(S.reuseInfo({ savedFrom: null, documents: [] })).toBeNull();
  });
});

describe("identical files are stored once", () => {
  const file = (code: string, body: string) => ({ code: code as never, name: `${code}.pdf`, data: Buffer.from(body), mime: "application/pdf", ext: "pdf" });
  it("within one form, and against files already on this number, but not another customer's", async () => {
    db.kycs[0].documents.push(doc("old", "OTHER", { sha256: sha256(Buffer.from("same")) }));
    const out = await storeDocuments([file("PASSPORT_FRONT", "same"), file("PHOTO", "new"), file("OTHER", "new")], M);
    expect(out.map((d) => d.storageKey)).toEqual(["kyc/old", "kyc/new-1", "kyc/new-1"]);
    expect(db.stored).toEqual(["new"]);
    await storeDocuments([file("PASSPORT_FRONT", "same")], "+919811100099");
    expect(db.stored).toEqual(["new", "same"]);
  });
});

describe("payment page of an order without KYC", () => {
  const pay = async (body: Row) => {
    const res = await payRoute(new Request("http://x", { method: "POST", body: JSON.stringify({ token: orderToken("APB-2", M), payer_name: "Asha Verma", payer_confirmed: true, address_line1: "5 Lake View", city: "Kolkata", state: "WB", pincode: "700064", ...body }) }), { params: Promise.resolve({ ref: "APB-2" }) });
    return { status: res.status, body: await res.json() };
  };
  beforeEach(() => {
    db.orders.push(order("2"));
    db.kycs.push(empty("2"));
  });
  it("the saved PAN is taken from the earlier order, never from the browser", async () => {
    const saved = (await S.savedForPayment({ id: "2", mobile: M, kyc: { status: "NOT_SUBMITTED" } }))!;
    expect((await pay({ saved_pan: "made-up" })).body.error.code).toBe("SAVED_CHANGED");
    expect((await pay({ saved_pan: saved.version })).status).toBe(200);
    expect(db.kycs[1].pan).toBe("ABCDE1234F");
    expect(db.events.map((e) => e.message)).toContain("PAN used at payment from the customer's saved details (order APB-1)");
  });
  it("another payer name never gets the saved PAN, and nothing is paid", async () => {
    const saved = (await S.savedForPayment({ id: "2", mobile: M, kyc: null }))!;
    const r = await pay({ saved_pan: saved.version, payer_name: "Bina Roy" });
    expect([r.status, r.body.error.code, r.body.error.fields.pan]).toEqual([422, "PAN_OTHER_NAME", expect.stringContaining("different name")]);
    expect(JSON.stringify(r.body)).not.toMatch(/Asha|ABCDE1234F/);
    expect([db.orders[1].paymentStatus, db.kycs[1].pan]).toEqual(["NOT_DUE", null]);
    expect((await pay({ saved_pan: saved.version, payer_name: "asha  VERMA" })).status).toBe(200);
  });
  it("the PAN's owner is noted for the later KYC", async () => {
    const saved = (await S.savedForPayment({ id: "2", mobile: M, kyc: null }))!;
    await pay({ saved_pan: saved.version });
    const paid = (id: string) => S.paidPan({ id, payerName: null, kyc: db.kycs.find((k) => k.orderId === id) as never });
    expect(await paid("2")).toEqual({ pan: "ABCDE1234F", name: "Asha Verma", fromSaved: true });
    expect(await paid("1")).toBeNull(); // its KYC was submitted
  });
  it("a PAN given with the order has no name, whoever pays later", async () => {
    Object.assign(db.kycs[1], { pan: "ABCDE1234F" });
    db.events.push({ orderId: "2", type: "kyc.pan_added", createdAt: new Date(), meta: { withOrder: true } });
    expect(await S.paidPan({ id: "2", payerName: "Ravi Kumar", kyc: db.kycs[1] as never })).toEqual({ pan: "ABCDE1234F", name: null, fromSaved: false });
  });
  it("a PAN typed after 'Change' wins", async () => {
    const saved = (await S.savedForPayment({ id: "2", mobile: M, kyc: null }))!;
    expect((await pay({ saved_pan: saved.version, pan: "PQRST5678K" })).status).toBe(200);
    expect(db.kycs[1].pan).toBe("PQRST5678K");
  });
  it("only when this order's own number was verified, and only before its KYC", async () => {
    expect(await S.savedForPayment({ id: "2", mobile: M, kyc: { status: "SUBMITTED" } })).toBeNull();
    db.orders[1].verified = false;
    expect(await S.savedForPayment({ id: "2", mobile: M, kyc: null })).toBeNull();
  });
});
