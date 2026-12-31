import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The name, the numbers, the documents and the link to a saved order always belong to one person, in
 * whatever order things happen. First the rules on their own, then whole sequences: the form's own logic
 * (src/lib/kycFormState.ts) feeds the real submit and payment code, over a small fake database.
 */
type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const db = vi.hoisted(() => ({ orders: [] as Row[], kycs: [] as Row[], events: [] as Row[], n: 0 }));
/** the picture itself is tested in documentImage.test.ts */
vi.mock("@/lib/documentImage", () => ({ finishDocumentImage: async (data: Buffer) => ({ data, mime: "image/webp", ext: "webp" }) }));
vi.mock("@/lib/otp", () => ({ assertOtpVerified: async () => {}, consumeOtp: async () => {} }));
vi.mock("@/lib/audit", () => ({ audit: async () => {} }));
vi.mock("@/lib/quoteService", () => ({ aggregatePriorBuyInr: async () => 0 }));
vi.mock("@/lib/tokens", async (o) => ({ ...(await o<typeof import("@/lib/tokens")>()), verifyOrderToken: () => true }));
vi.mock("@/lib/storage", async (o) => ({ ...(await o<typeof import("@/lib/storage")>()), storage: () => ({ put: async (d: Buffer) => ({ key: d.toString(), size: 1, sha256: "" }) }) }));
vi.mock("@/lib/db", () => {
  const of = (k: Row) => db.orders.find((o) => o.id === k.orderId)!;
  const current = (k: Row) => ({ ...k, documents: k.documents.filter((d: Row) => !d.superseded) });
  const read = async ({ where }: Row) => {
    const o = db.orders.find((x) => x.id === where.id || x.ref === where.ref);
    const k = o && db.kycs.find((x) => x.orderId === o.id);
    return o ? { ...o, kyc: k ? current(k) : null } : null;
  };
  const tx = {
    $executeRaw: async () => 1,
    order: { findUnique: read, findUniqueOrThrow: read, update: async ({ where, data }: Row) => Object.assign(db.orders.find((o) => o.id === where.id)!, data) },
    kycRecord: {
      findFirst: async ({ where }: Row) => {
        const k = db.kycs.filter((x) => where.status.in.includes(x.status) && x.submittedAt && of(x).mobile === where.order.mobile && x.orderId !== where.order.id?.not).sort((a, b) => b.submittedAt - a.submittedAt)[0];
        return k ? { ...current(k), order: of(k) } : null;
      },
      update: async ({ where, data }: Row) => {
        const k = db.kycs.find((x) => x.id === where.id || x.orderId === where.orderId)!;
        const { documents, ...rest } = data;
        for (const [key, v] of Object.entries(rest)) if (v !== undefined) k[key] = v; // like Prisma: undefined = leave
        for (const d of documents?.create ?? []) k.documents.push({ id: `d${++db.n}`, superseded: false, createdAt: new Date(), reusedFromId: null, reusedFrom: null, ...d });
      },
      updateMany: async ({ where, data }: Row) => {
        const k = db.kycs.find((x) => x.orderId === where.orderId)!;
        const ok = !where.OR || where.OR.some((c: Row) => (k.pan ?? null) === c.pan && (!("submittedAt" in c) || !k.submittedAt));
        if (ok) Object.assign(k, data);
        return { count: ok ? 1 : 0 };
      },
    },
    kycDocument: {
      findFirst: async () => null,
      updateMany: async ({ where }: Row) => {
        for (const d of db.kycs.find((k) => k.id === where.kycId)!.documents) if (where.type.in.includes(d.type)) d.superseded = true;
      },
    },
    orderEvent: {
      create: async ({ data }: Row) => void db.events.push(data),
      findFirst: async ({ where }: Row) => (where.type === "mobile.verified" ? { id: "e" } : (db.events.findLast((e) => e.orderId === where.orderId && e.type === where.type) ?? null)),
    },
    auditLog: { create: async () => ({}) },
  };
  return { prisma: { ...tx, $transaction: (f: (t: typeof tx) => unknown) => f(tx) }, num: (v: unknown) => Number(v ?? 0) };
});

const { decideIdentity, decidePayerPan, matchesMask, whoIs, whoIsMasked } = await import("@/lib/identity");
const F = await import("@/lib/kycFormState");
const { kycPrefill, maskedOnFile } = await import("@/lib/kycPrefill");
const { loadSaved, savedForBrowser, savedForPayment } = await import("@/lib/savedDetails");
const { submitKycForOrder } = await import("@/lib/kycSubmit");
const { applyTransition } = await import("@/lib/orderMachine");
const { POST: payRoute } = await import("@/app/api/orders/[ref]/pay/route");
const { DEFAULT_SETTINGS } = await import("@/config/compliance");

const BINA = { name: "Bina Roy", pan: "PQRST5678K", passport: "M1112223" };
const ASHA = { name: "Asha Verma", pan: "ABCDE1234F", passport: "Z1234567" };

/* ---------------- the rules ---------------- */

describe("whoIs", () => {
  const bina = { name: BINA.name, pan: BINA.pan, passport: BINA.passport };
  const nri = { ...bina, pan: null };
  const table: [string, Parameters<typeof whoIs>, unknown][] = [
    ["same name, nothing typed", [{ name: " bina  ROY " }, bina, true], { is: "SAME" }],
    ["same name, other numbers", [{ name: "Bina Roy", pan: ASHA.pan }, bina, true], { is: "SAME" }],
    ["other name, nothing typed", [{ name: "Asha" }, bina, true], { is: "CONFIRM", fields: ["pan", "passport_number"] }],
    ["other name, same PAN only", [{ name: "Beena Roy", pan: BINA.pan }, bina, true], { is: "CONFIRM", fields: ["passport_number"] }],
    ["other name, both the same", [{ name: "Beena Roy", pan: "pqrst5678k", passport: " m1112223" }, bina, true], { is: "CORRECTED" }],
    ["other name, PAN differs", [{ name: "Asha", pan: ASHA.pan, passport: BINA.passport }, bina, true], { is: "OTHER" }],
    ["other name, passport differs", [{ name: "Asha", pan: BINA.pan, passport: ASHA.passport }, bina, true], { is: "OTHER" }],
    ["one differs, the other missing", [{ name: "Asha", passport: ASHA.passport }, bina, true], { is: "OTHER" }],
    ["no PAN on file: same passport", [{ name: "Beena Roy", passport: BINA.passport }, nri, false], { is: "CORRECTED" }],
    ["no PAN on file: other passport", [{ name: "Asha", passport: ASHA.passport }, nri, false], { is: "OTHER" }],
    ["no PAN on file: missing", [{ name: "Asha" }, nri, false], { is: "CONFIRM", fields: ["passport_number"] }],
  ];
  it.each(table)("%s", (_, args, expected) => expect(whoIs(...args)).toEqual(expected));
});

describe("decideIdentity", () => {
  const own = { ...BINA, payout: "111122223333" };
  const base = { panNeeded: true, staff: false };
  const now = (o: Row) => ({ name: BINA.name, payoutAsked: true, ...o }) as never;
  it("after a rejection: the same name keeps what was left alone", () => {
    expect(decideIdentity({ ...base, now: now({}), own })).toMatchObject({ pan: BINA.pan, passport: BINA.passport, payout: "111122223333", keepDocuments: true, keepLink: true, notes: [] });
  });
  it("another name keeps nothing silently, and the page is told why", () => {
    const r = decideIdentity({ ...base, now: now({ name: "Asha Verma" }), own });
    expect(r).toMatchObject({ ok: false, code: "NAME_CHANGED", fields: { pan: expect.stringContaining("name is different"), passport_number: expect.stringContaining("documents stay") } });
  });
  it("corrected name: documents and link stay, but the account number is never carried over silently", () => {
    const r = decideIdentity({ ...base, now: now({ name: "Beena Roy", pan: BINA.pan, passport: BINA.passport }), own });
    expect(r).toMatchObject({ ok: true, payout: undefined, keepDocuments: true, keepLink: true });
    expect(r.ok && r.notes.map((n) => n.message)).toEqual(["Name changed from Bina Roy to Beena Roy - same PAN and passport number, so treated as a corrected name"]);
  });
  it("another traveller: nothing stays, both names in the history", () => {
    const r = decideIdentity({ ...base, now: now({ ...ASHA }), own });
    expect(r).toMatchObject({ ok: true, pan: ASHA.pan, passport: ASHA.passport, payout: undefined, keepDocuments: false, keepLink: false });
    expect(r.ok && r.notes.map((n) => n.type)).toEqual(["kyc.name_changed", "kyc.pan_changed"]);
    expect(r.ok && r.notes[0].message).toMatch(/^Name changed from Bina Roy to Asha Verma - .*another traveller/);
  });
  it("staff: an empty passport box is a mistake, an empty PAN box keeps the one on file", () => {
    expect(decideIdentity({ ...base, staff: true, now: now({}), own })).toMatchObject({ pan: BINA.pan, passport: undefined });
  });
  it("PAN given at payment, typed or saved: its owner keeps it, another name brings one, nobody swaps it", () => {
    const paid = { name: BINA.name, pan: BINA.pan };
    expect(decideIdentity({ ...base, now: now({}), paid })).toMatchObject({ ok: true, pan: BINA.pan });
    expect(decideIdentity({ ...base, now: now({ pan: ASHA.pan }), paid })).toMatchObject({ ok: false, code: "PAN_ON_FILE" });
    expect(decideIdentity({ ...base, staff: true, now: now({ pan: ASHA.pan }), paid })).toMatchObject({ ok: true, pan: ASHA.pan, notes: [{ type: "kyc.pan_changed" }] });
    expect(decideIdentity({ ...base, now: now({ name: ASHA.name }), paid })).toMatchObject({ ok: false, code: "PAN_OTHER_NAME" });
    expect(decideIdentity({ ...base, now: now({ name: ASHA.name, pan: ASHA.pan }), paid })).toMatchObject({ ok: true, pan: ASHA.pan });
    expect(decideIdentity({ ...base, panNeeded: false, now: now({ name: "John Smith" }), paid })).toMatchObject({ ok: true, pan: undefined });
  });
  it("saved details: only for the same name; an account number only when it is asked", () => {
    const saved = { ...own, passportExpired: false };
    expect(decideIdentity({ ...base, now: now({}), saved })).toMatchObject({ pan: BINA.pan, passport: BINA.passport, payout: "111122223333", useSaved: true });
    expect(decideIdentity({ ...base, now: now({ payoutAsked: false }), saved })).toMatchObject({ payout: undefined });
    expect(decideIdentity({ ...base, now: now({}), saved: { ...saved, passportExpired: true } })).toMatchObject({ passport: undefined });
    expect(decideIdentity({ ...base, now: now({ name: ASHA.name }), saved })).toMatchObject({ pan: undefined, passport: undefined, payout: undefined, useSaved: false });
  });
});

describe("decidePayerPan", () => {
  const onFile = { pan: BINA.pan, name: BINA.name, fromKyc: false };
  it("goes with the payer's name, also when an earlier attempt left a PAN", () => {
    expect(decidePayerPan({ payer: "bina roy", saved: BINA })).toMatchObject({ ok: true, entered: BINA.pan });
    expect(decidePayerPan({ payer: ASHA.name, saved: BINA }).ok).toBe(false);
    expect(decidePayerPan({ payer: ASHA.name, saved: BINA, entered: ASHA.pan })).toMatchObject({ ok: true, entered: ASHA.pan });
    expect(decidePayerPan({ payer: BINA.name, onFile })).toMatchObject({ ok: true, replace: false });
    expect(decidePayerPan({ payer: ASHA.name, onFile }).ok).toBe(false);
    expect(decidePayerPan({ payer: ASHA.name, onFile, entered: ASHA.pan })).toMatchObject({ ok: true, replace: true });
  });
  it("after a KYC the PAN is the traveller's; another payer is flagged for staff, not refused", () => {
    expect(decidePayerPan({ payer: ASHA.name, onFile: { ...onFile, fromKyc: true } })).toMatchObject({ ok: true, replace: false });
  });
});

describe("what the browser can tell from the masks", () => {
  it("matchesMask", () => {
    expect(matchesMask("PQRST5678K", "PQXXXXXX8K")).toBe(true);
    for (const v of ["ABCDE1234F", "PQRST5678", "PQXXXXXX8K", "", undefined]) expect(matchesMask(v, "PQXXXXXX8K")).toBe(false);
  });
  it("whoIsMasked waits until a number is complete", () => {
    const f = { name: BINA.name, pan: "PQXXXXXX8K", passport: "M1XXXX23" };
    const who = (o: Row) => whoIsMasked({ name: "Asha Verma", ...o } as never, f);
    expect([who({}), who({ pan: "ABC" }), who({ pan: ASHA.pan }), who({ pan: BINA.pan }), who({ pan: BINA.pan, passport: BINA.passport }), who({ name: "BINA roy" })]).toEqual(["UNKNOWN", "UNKNOWN", "OTHER", "UNKNOWN", "CORRECTED", "SAME"]);
  });
});

/* ---------------- whole sequences ---------------- */

const day = (n: number) => new Date(Date.now() + 5.5 * 3600000 + n * 86400000).toISOString().slice(0, 10);
const utc = (k: string) => new Date(`${k}T00:00:00.000Z`);
const M = "+919811100011";
type P = typeof BINA;
const person = (p: P): Row => ({
  full_name: p.name, date_of_birth: p === BINA ? "1995-05-05" : "1990-01-15", nationality: "Indian", residential_status: "Resident Indian", email: `${p.name[0]}@example.com`, occupation: "Teacher",
  passport_issue_date: "2020-01-01", passport_expiry_date: "2099-01-01", passport_place_of_issue: "Kolkata", address_line1: `${p.name} House`, city: "Kolkata", state: "West Bengal", pincode: "700019",
});
const TRIP = { travel_date: day(20), destination_country: "US", ticket_pnr_or_number: "P1", visa_status: "Visa not required", source_of_funds: "Salary / Savings", lrs_declaration: true, self_use: true, privacy_consent: true };
const DOCS = ["PASSPORT_FRONT", "PASSPORT_BACK", "PAN_CARD", "PHOTO", "ADDRESS_PROOF", "AIR_TICKET"];
const newOrder = (id: string) => {
  db.orders.push({
    id, ref: `APB-${id}`, mobile: M, side: "BUY", status: "PLACED", fulfilment: "COURIER", purpose: "LEISURE", destinationCountry: "US", travelDate: utc(day(20)), paymentStatus: "NOT_DUE", paymentMode: null, payerName: null,
    payerMatchesApplicant: false, totalInr: 47000, amountPaidInr: null, grossInr: 46000, usdEquivalent: 500, serviceChargeInr: 0, gstInr: 1000, tcsInr: 0, refundDueAt: null, dispatchedAt: null, storeId: null, pickupDate: null, settingsSnapshot: DEFAULT_SETTINGS, quoteSnapshot: {}, pan: null,
  });
  db.kycs.push({ id: `k${id}`, orderId: id, status: "NOT_SUBMITTED", submittedAt: null, pan: null, fullName: null, passportNumber: null, payoutAccountNumber: null, priorLrsInr: 0, documents: [], addressLine1: null, addressLine2: null, city: null, state: null, pincode: null, returnDate: null, ticketPnrOrNumber: null, savedFromOrderId: null });
};
const kycOf = (id: string) => db.kycs.find((k) => k.orderId === id)!;

/** The page: what KycForm.tsx does with src/lib/kycFormState.ts, without drawing it. */
class Page {
  v: Row = { nationality: "Indian", residential_status: "Resident Indian", ...TRIP };
  saved: Awaited<ReturnType<typeof savedForBrowser>> | null = null;
  own: { name: string } | null = null;
  onFile: Row = {};
  released = false;
  out = false;
  filled: ReadonlySet<string> = new Set();
  files: Row = {};
  base: Row = {};
  private constructor(public id: string) {}
  static open(id: string) {
    const p = new Page(id);
    const k = kycOf(id);
    p.onFile = maskedOnFile(k as never);
    if (k.submittedAt) {
      p.base = kycPrefill(k as never);
      p.own = { name: k.fullName };
      Object.assign(p.v, p.base);
      p.filled = new Set(F.PERSONAL.filter((x) => p.base[x]));
    }
    return p;
  }
  get who() {
    return F.formIdentity({ values: this.v, saved: this.saved, onFile: this.onFile, own: this.own, panFromSaved: false, panReleased: this.released });
  }
  /** the effect of the form after every change */
  private settle() {
    const want = this.who.wantOut;
    const stored = this.saved?.values ?? this.base;
    if ((!this.saved && !this.own) || want === null || want === this.out) return this;
    this.out = want;
    if (want) {
      Object.assign(this.v, F.emptyPersonal(this.v, stored, this.filled));
      this.filled = new Set();
    } else {
      const set = F.fillPersonal(this.v, stored);
      Object.assign(this.v, set);
      this.filled = new Set(Object.keys(set));
    }
    return this;
  }
  async fill() {
    const d = savedForBrowser(M, (await loadSaved(M, this.id))!);
    this.out = !!this.v.full_name && this.v.full_name !== d.values.full_name;
    if (!this.out) {
      const set = F.fillPersonal(this.v, d.values);
      Object.assign(this.v, set);
      this.filled = new Set(Object.keys(set));
    }
    this.saved = d;
    return this.settle();
  }
  type(o: Row) {
    Object.assign(this.v, o);
    return this.settle();
  }
  clear() {
    if (this.saved && !this.who.savedOther && this.filled.has("full_name")) this.v.full_name = "";
    if (this.saved) Object.assign(this.v, F.emptyPersonal(this.v, this.saved.values, this.filled));
    this.saved = null;
    return this;
  }
  /** everything about this person typed by hand, and their files */
  all(p: P, docs = DOCS) {
    this.type({ full_name: p.name }).type({ pan: p.pan }).type({ passport_number: p.passport }).type(person(p));
    return this.upload(p, docs);
  }
  upload(p: P, docs = DOCS) {
    for (const d of docs) this.files[d] = `RIFF0000WEBP ${p.name} ${d}`;
    return this;
  }
  /** what the customer reads in the two boxes */
  get shown() {
    const { masks } = this.who;
    const box = (typed: string | undefined, mask: string | undefined) => (F.numberBox(typed, mask) === "MASK" ? mask! : (typed ?? ""));
    return { pan: box(this.v.pan, masks.pan), passport: box(this.v.passport_number, masks.passport_number) };
  }
  async submit(staff = false) {
    const f = new FormData();
    const values = Object.fromEntries(Object.entries({ ...F.sentValues(this.v), declaration_name: this.v.full_name }).filter(([, x]) => x !== "" && x !== undefined && x !== null));
    f.set("kyc", JSON.stringify(values));
    if (this.saved && !this.who.savedOther) f.set("saved", JSON.stringify({ version: this.saved.version, reuse: this.saved.docs.map((d) => d.type).filter((t) => !this.files[t]) }));
    for (const [d, body] of Object.entries(this.files)) f.append(`doc_${d}`, new File([body], `${d}.webp`));
    const shown = this.shown;
    try {
      await submitKycForOrder(this.id, f, { staff, actorName: "x", ip: "x", userAgent: "x" });
    } catch (e) {
      const { code, fields } = e as Row;
      if (code === undefined) throw e;
      if (code === "PAN_OTHER_NAME") this.released = true;
      return { code, fields: Object.keys(fields ?? {}) };
    }
    // what was on the page is what was saved
    const k = kycOf(this.id);
    for (const [on, saved] of [[shown.pan, k.pan], [shown.passport, k.passportNumber]]) expect(on === saved || matchesMask(saved, on)).toBe(true);
    whole(this.id);
    return "OK";
  }
}

/** The invariant: name, numbers, documents and link of a KYC belong to one person. */
function whole(id: string) {
  const k = kycOf(id);
  const owner = [BINA, ASHA].find((p) => p.passport === k.passportNumber)!;
  const names: Record<string, string[]> = { [BINA.name]: ["Bina Roy", "Beena Roy"], [ASHA.name]: ["Asha Verma"] };
  expect(names[owner.name]).toContain(k.fullName);
  expect(k.pan).toBe(owner.pan);
  for (const d of k.documents.filter((x: Row) => !x.superseded)) expect(d.storageKey).toContain(owner.name);
  if (k.savedFromOrderId) expect(kycOf(k.savedFromOrderId).passportNumber).toBe(owner.passport);
}
const reject = (id: string) => applyTransition(id, { type: "REJECT_KYC", reason: "Blurred" }, { kind: "ADMIN", name: "x" });
const pay = async (id: string, payer: string, o: Row = {}) => {
  const res = await payRoute(new Request("http://x", { method: "POST", body: JSON.stringify({ token: "x".repeat(12), payer_name: payer, payer_confirmed: true, address_line1: "1 Road", city: "Kolkata", state: "WB", pincode: "700001", ...o }) }), { params: Promise.resolve({ ref: `APB-${id}` }) });
  return res.ok ? "OK" : (await res.json()).error.code;
};
const history = (id: string) => db.events.filter((e) => e.orderId === id && e.type === "kyc.name_changed").map((e) => e.message);

beforeEach(async () => {
  Object.assign(db, { orders: [], kycs: [], events: [], n: 0 });
  // order 1: Bina's approved KYC, the saved details of this number
  newOrder("1");
  expect(await Page.open("1").all(BINA).submit()).toBe("OK");
  await applyTransition("1", { type: "APPROVE_KYC" }, { kind: "ADMIN", name: "x" });
  newOrder("2");
});
const open = async () => Page.open("2").fill();

describe("sequences on the first KYC, with saved details", () => {
  it("fill, submit", async () => {
    expect(await (await open()).submit()).toBe("OK");
    expect(kycOf("2")).toMatchObject({ pan: BINA.pan, savedFromOrderId: "1" });
  });
  it("fill, change name: numbers and details are gone; submit is refused", async () => {
    const p = (await open()).type({ full_name: ASHA.name }).upload(ASHA);
    expect([p.shown, p.v.email, p.v.address_line1]).toEqual([{ pan: "", passport: "" }, "", ""]);
    p.type({ ...person(ASHA) });
    expect(await p.submit()).toEqual({ code: "VALIDATION", fields: ["passport_number", "pan"] });
  });
  it("fill, change name, type numbers, submit: another traveller, not linked", async () => {
    expect(await (await open()).all(ASHA).submit()).toBe("OK");
    expect(kycOf("2")).toMatchObject({ fullName: ASHA.name, savedFromOrderId: null });
  });
  it("QA 1: fill, change name, type numbers, change back: the typed numbers are on the page, not hidden behind a mask", async () => {
    const p = (await open()).type({ full_name: ASHA.name, pan: ASHA.pan, passport_number: ASHA.passport }).type({ full_name: BINA.name });
    expect(p.shown).toEqual({ pan: ASHA.pan, passport: ASHA.passport });
    // her documents do not prove those numbers, so this cannot go through as it is
    expect(await p.submit()).toMatchObject({ code: "VALIDATION", fields: expect.arrayContaining(["doc.PASSPORT_FRONT", "doc.PAN_CARD"]) });
    // "Keep ...": back to the saved numbers, shown and sent
    p.type({ pan: "", passport_number: "" });
    expect(p.shown).toEqual({ pan: "PQXXXXXX8K", passport: "M1XXXX23" });
    expect(p.v.address_line1).toBe("Bina Roy House");
    expect(await p.submit()).toBe("OK");
  });
  it("... the same with one number kept and one typed", async () => {
    const p = (await open()).type({ full_name: ASHA.name, pan: ASHA.pan }).type({ full_name: "bina  roy" });
    expect(p.shown).toEqual({ pan: ASHA.pan, passport: "M1XXXX23" });
    expect(await p.submit()).toMatchObject({ code: "VALIDATION" });
  });
  it("fill, change name, type numbers, clear, submit", async () => {
    const p = (await open()).all(ASHA).clear();
    expect(p.shown).toEqual({ pan: ASHA.pan, passport: ASHA.passport });
    expect(await p.submit()).toBe("OK");
  });
  it("fill, clear, type somebody else", async () => {
    const p = (await open()).clear();
    expect([p.v.full_name, p.v.email, p.shown]).toEqual(["", "", { pan: "", passport: "" }]);
    expect(await p.all(ASHA).submit()).toBe("OK");
  });
  it("another name typed before filling: nothing is filled in", async () => {
    const p = await Page.open("2").type({ full_name: ASHA.name }).fill();
    expect([p.v.email, p.shown]).toEqual([undefined, { pan: "", passport: "" }]);
  });
  it("an account number behind another payout choice is not sent", () => {
    expect(F.sentValues({ payout_mode: "CASH_PAYOUT", payout_account_number: "1" })).not.toHaveProperty("payout_account_number");
    expect(F.sentValues({ payout_mode: "BANK_TRANSFER_PAYOUT", payout_account_number: "1" })).toHaveProperty("payout_account_number", "1");
    expect([F.numberBox("9", "11XX33"), F.numberBox("", "11XX33"), F.numberBox("", "11XX33", true), F.numberBox("", undefined)]).toEqual(["TYPE_OR_KEEP", "MASK", "TYPE_OR_KEEP", "TYPE"]);
  });
});

describe.each([["with saved details", true], ["without saved details", false]])("sequences after a rejection, %s", (_, withSaved) => {
  beforeEach(async () => {
    expect(await (withSaved ? await open() : Page.open("2").all(BINA)).submit()).toBe("OK");
    await reject("2");
  });
  const link = withSaved ? "1" : null;

  it("same name, nothing changed", async () => {
    const p = Page.open("2");
    expect(p.shown).toEqual({ pan: "PQXXXXXX8K", passport: "M1XXXX23" });
    expect(await p.submit()).toBe("OK");
    expect([kycOf("2").savedFromOrderId, history("2")]).toEqual([link, []]);
  });
  it("QA 2: another name alone is refused, on the page and by a direct request", async () => {
    const p = Page.open("2").type({ full_name: ASHA.name });
    expect([p.who.again, p.shown]).toEqual(["UNKNOWN", { pan: "", passport: "" }]);
    expect(await p.submit()).toEqual({ code: "NAME_CHANGED", fields: ["pan", "passport_number"] });
    expect(kycOf("2")).toMatchObject({ status: "REJECTED", fullName: BINA.name });
  });
  it("corrected spelling: same numbers, so documents and link stay", async () => {
    const p = Page.open("2").type({ full_name: "Beena Roy", pan: BINA.pan, passport_number: BINA.passport });
    expect([p.who.again, p.v.email]).toEqual(["CORRECTED", "B@example.com"]);
    expect(await p.submit()).toBe("OK");
    expect(kycOf("2")).toMatchObject({ fullName: "Beena Roy", savedFromOrderId: link });
    expect(kycOf("2").documents.every((d: Row) => !d.superseded)).toBe(true);
    expect(history("2")).toEqual([expect.stringMatching(/from Bina Roy to Beena Roy.*corrected name/)]);
  });
  it("another traveller: her details are asked for, every document again, no link", async () => {
    const p = Page.open("2").type({ full_name: ASHA.name, pan: ASHA.pan, passport_number: ASHA.passport });
    expect([p.who.again, p.v.email, p.v.address_line1]).toEqual(["OTHER", "", ""]);
    p.type(person(ASHA));
    expect(await p.submit()).toEqual({ code: "VALIDATION", fields: DOCS.map((d) => expect.stringMatching(/^doc\./) && `doc.${d}`).sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b)) });
    expect(await p.upload(ASHA).submit()).toBe("OK");
    expect(kycOf("2").savedFromOrderId).toBeNull();
    expect(kycOf("2").documents.filter((d: Row) => d.superseded)).toHaveLength(DOCS.length); // kept as a record
    expect(history("2")).toEqual([expect.stringMatching(/from Bina Roy to Asha Verma.*another traveller/)]);
  });
  it("another name, one number of each person: another traveller, so nothing of hers is kept", async () => {
    const p = Page.open("2").type({ ...person(ASHA), pan: BINA.pan, passport_number: ASHA.passport });
    expect((await p.submit()) as Row).toMatchObject({ code: "VALIDATION" });
  });
  it("other name and numbers typed, then the first name back: typed numbers stay visible, 'keep' restores", async () => {
    const p = Page.open("2").type({ full_name: ASHA.name, pan: ASHA.pan, passport_number: ASHA.passport }).type({ full_name: BINA.name });
    expect([p.shown, p.v.email]).toEqual([{ pan: ASHA.pan, passport: ASHA.passport }, "B@example.com"]);
    p.type({ pan: "", passport_number: "" });
    expect(p.shown).toEqual({ pan: "PQXXXXXX8K", passport: "M1XXXX23" });
    expect(await p.submit()).toBe("OK");
  });
  it("rejected again, and back to the first traveller", async () => {
    expect(await Page.open("2").all(ASHA).submit()).toBe("OK");
    await reject("2");
    const back = Page.open("2").type({ full_name: BINA.name });
    expect(await back.submit()).toMatchObject({ code: "NAME_CHANGED" });
    back.all(BINA, []);
    expect(await back.submit()).toMatchObject({ code: "VALIDATION" }); // her first documents are no longer in use
    expect(await back.upload(BINA).submit()).toBe("OK");
  });
  it("staff entry: the same rules, all numbers typed from the papers", async () => {
    const wrong = Page.open("2");
    wrong.v = { ...TRIP, ...person(ASHA), pan: ASHA.pan, passport_number: ASHA.passport };
    db.orders.find((o) => o.id === "2")!.fulfilment = "STORE_PICKUP";
    Object.assign(db.orders.find((o) => o.id === "2")!, { storeId: "s", pickupDate: utc(day(3)) });
    expect((await wrong.submit(true)) as Row).toMatchObject({ code: "VALIDATION", fields: expect.arrayContaining(["doc.PASSPORT_FRONT"]) });
    expect(await wrong.upload(ASHA).submit(true)).toBe("OK");
  });
});
const ORDER = ["doc.PASSPORT_FRONT", "doc.PASSPORT_BACK", "doc.PAN_CARD", "doc.AIR_TICKET", "doc.PHOTO", "doc.ADDRESS_PROOF"];

describe("documents reused from an earlier order, sent again with a changed detail", () => {
  it("the changed detail needs its own document again, the others stay", async () => {
    expect(await (await open()).submit()).toBe("OK");
    await reject("2");
    const p = Page.open("2").type({ address_line1: "Bina Roy House, Flat 2" });
    expect(await p.submit()).toEqual({ code: "VALIDATION", fields: ["doc.ADDRESS_PROOF"] });
    expect(await p.upload(BINA, ["ADDRESS_PROOF"]).submit()).toBe("OK");
  });
});

describe("paying before and after", () => {
  const savedPan = async () => (await savedForPayment({ id: "2", mobile: M, kyc: null }))!.version;
  it("another payer never gets the saved PAN; with their own PAN the later KYC is theirs", async () => {
    expect(await pay("2", ASHA.name, { saved_pan: await savedPan() })).toBe("PAN_OTHER_NAME");
    expect(kycOf("2").pan).toBeNull();
    expect(await pay("2", ASHA.name, { pan: ASHA.pan })).toBe("OK");
    expect(await Page.open("2").type({ ...person(ASHA), passport_number: ASHA.passport }).upload(ASHA).submit()).toBe("OK");
  });
  it.each([["saved PAN", true], ["typed PAN", false]])("paid by Bina with a %s, then a KYC for Asha: her own PAN is asked for", async (_, useSaved) => {
    expect(await pay("2", BINA.name, useSaved ? { saved_pan: await savedPan() } : { pan: BINA.pan })).toBe("OK");
    const p = Page.open("2").type({ ...person(ASHA), passport_number: ASHA.passport }).upload(ASHA);
    expect(await p.submit()).toEqual({ code: "PAN_OTHER_NAME", fields: ["pan"] });
    expect(p.shown.pan).toBe(""); // the box is open now
    expect(await p.type({ pan: ASHA.pan }).submit()).toBe("OK");
    expect(db.events.some((e) => e.type === "payment.payer_mismatch")).toBe(true); // staff still confirm the payer
  });
  it("paid, KYC from saved details, rejected, sent again for another traveller", async () => {
    expect(await pay("2", BINA.name, { saved_pan: await savedPan() })).toBe("OK");
    expect(await (await open()).submit()).toBe("OK");
    await reject("2");
    expect(await Page.open("2").type({ full_name: ASHA.name }).submit()).toMatchObject({ code: "NAME_CHANGED" });
    expect(await Page.open("2").all(ASHA).submit()).toBe("OK");
  });
  it("a PAN left by an unfinished payment is replaced when somebody else pays", async () => {
    kycOf("2").pan = BINA.pan;
    db.events.push({ orderId: "2", type: "kyc.pan_added", meta: { panName: BINA.name } });
    expect(await pay("2", ASHA.name)).toBe("PAN_OTHER_NAME");
    expect(await pay("2", ASHA.name, { pan: ASHA.pan })).toBe("OK");
    expect(kycOf("2").pan).toBe(ASHA.pan);
    expect(await Page.open("2").type({ ...person(ASHA), passport_number: ASHA.passport }).upload(ASHA).submit()).toBe("OK");
  });
  it("KYC first, then paid by somebody else: the KYC does not change", async () => {
    expect(await (await open()).submit()).toBe("OK");
    expect(await pay("2", ASHA.name)).toBe("OK");
    whole("2");
  });
});
