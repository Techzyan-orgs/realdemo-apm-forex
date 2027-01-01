import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** Courier orders dispatched without KYC, through the real admin routes against a one-order, in-memory database. */
type Rec = Record<string, unknown>;
const h = vi.hoisted(() => ({ order: null as Record<string, unknown> | null, kyc: null as Record<string, unknown> | null, docs: [] as Record<string, unknown>[], events: [] as Record<string, unknown>[], audits: [] as Record<string, unknown>[] }));

/** the picture itself is tested in documentImage.test.ts */
vi.mock("@/lib/documentImage", () => ({ finishDocumentImage: async (data: Buffer) => ({ data, mime: "image/webp", ext: "webp" }) }));
vi.mock("@/lib/db", () => {
  const read = async ({ where }: { where: { id: string } }) => (h.order?.id === where.id ? structuredClone({ ...h.order, lines: [], kyc: h.kyc && { ...h.kyc, documents: h.docs } }) : null);
  const tx = {
    $executeRaw: async () => 1,
    order: { findUnique: read, findUniqueOrThrow: read, findMany: async () => [], update: async ({ data }: { data: Rec }) => structuredClone(Object.assign(h.order!, data)) },
    kycRecord: {
      update: async ({ data: { documents, ...data } }: { data: Rec }) => {
        h.docs.push(...((documents as { create: Rec[] } | undefined)?.create ?? []));
        return Object.assign(h.kyc!, data);
      },
    },
    kycDocument: { findFirst: async () => null, updateMany: async () => ({}) },
    orderEvent: { findFirst: async () => null, create: async ({ data }: { data: Rec }) => void h.events.push(data) },
    auditLog: { create: async ({ data }: { data: Rec }) => void h.audits.push(data) },
    store: { findMany: async () => [] },
  };
  /** a refusal inside a transaction undoes everything, as in the real database */
  const $transaction = async (f: (t: typeof tx) => unknown) => {
    const before = structuredClone({ ...h });
    try {
      return await f(tx);
    } catch (e) {
      Object.assign(h, before);
      throw e;
    }
  };
  return { prisma: { ...tx, $transaction }, num: (v: unknown) => Number(v ?? 0) };
});
vi.mock("@/lib/storage", async (original) => ({
  ...(await original<typeof import("@/lib/storage")>()),
  storage: () => ({ put: async (d: Buffer) => ({ key: "k", size: d.length, sha256: "x" }) }),
}));

import { POST as cancel } from "@/app/api/admin/orders/[id]/cancel/route";
import { POST as dispatch } from "@/app/api/admin/orders/[id]/dispatch/route";
import { POST as doorCheck } from "@/app/api/admin/orders/[id]/door-check/route";
import { POST as handOver } from "@/app/api/admin/orders/[id]/hand-over/route";
import { POST as approve } from "@/app/api/admin/orders/[id]/kyc/approve/route";
import { POST as reject } from "@/app/api/admin/orders/[id]/kyc/reject/route";
import { GET as staffForm, POST as staffKyc } from "@/app/api/admin/orders/[id]/kyc/route";
import { DEFAULT_SETTINGS } from "@/config/compliance";
import { numberedLabels } from "@/components/admin/DocumentGallery";
import { doorDocuments } from "@/components/admin/doorDocuments";
import { doorCheckStep, orderActions, passedDeparture, type ActionRow } from "@/lib/adminOrderActions";

const day = (n: number) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const utc = (key: string) => new Date(`${key}T00:00:00.000Z`);
const ADDRESS = { addressLine1: "12 Lake Road", addressLine2: "Flat 3", city: "Kolkata", state: "West Bengal", pincode: "700029" };
const ctx = (id = "o1") => ({ params: Promise.resolve({ id }) });
const req = (body: unknown = {}) => new Request("http://localhost/api", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const read = async (r: Response) => ({ status: r.status, body: await r.json() });
const actions = () => orderActions({ ...h.order, kyc: h.kyc } as unknown as ActionRow);

const checked = { originals_seen: true, photocopies_collected: true };
const courier = { courier_name: "BlueDart", awb: "AWB123" };
const DOCS = ["PASSPORT_FRONT", "PASSPORT_BACK", "PAN_CARD", "AIR_TICKET", "ADDRESS_PROOF", "PHOTO"];
/** what staff type from the photocopies; the address, travel dates and ticket stay as saved */
const values = {
  full_name: "Asha Verma", date_of_birth: "1990-01-15", nationality: "Indian", residential_status: "Resident Indian", email: "a@example.com", passport_number: "Z1234567",
  passport_issue_date: "2020-01-01", passport_expiry_date: "2099-01-01", passport_place_of_issue: "Kolkata", visa_status: "Visa not required", occupation: "Eng", source_of_funds: "Salary / Savings",
  lrs_declaration: true, self_use: true, privacy_consent: true, declaration_name: "Asha Verma",
};
const kycForm = (extra: Rec = {}) => {
  const form = new FormData();
  form.set("kyc", JSON.stringify({ ...values, ...extra }));
  for (const code of DOCS) form.append(`doc_${code}`, new File(["RIFF0000WEBP test"], `${code}.webp`));
  return new Request("http://localhost/api", { method: "POST", body: form });
};

beforeEach(() => {
  vi.stubEnv("ADMIN_AUTH_ENABLED", "false");
  h.order = {
    id: "o1", ref: "APB-1", side: "BUY", status: "PLACED", fulfilment: "COURIER", purpose: "LEISURE", destinationCountry: "US", mobile: "+919811112222", paymentStatus: "PAID", paymentMode: "ONLINE",
    payerName: "Asha Verma", payerMatchesApplicant: false, totalInr: 47000, amountPaidInr: 47000, grossInr: 46000, usdEquivalent: 500, serviceChargeInr: 0, gstInr: 1000, tcsInr: 0,
    refundDueAt: null, dispatchedAt: null, travelDate: utc(day(20)), storeId: null, pickupDate: null, settingsSnapshot: DEFAULT_SETTINGS, quoteSnapshot: {},
  };
  h.kyc = { id: "k1", status: "NOT_SUBMITTED", pan: "ABCDE1234F", submittedAt: null, fullName: null, originalsSighted: false, returnDate: utc(day(30)), ticketPnrOrNumber: "PNR42", passportNumber: null, payoutAccountNumber: null, ...ADDRESS };
  h.docs = [];
  h.events = [];
  h.audits = [];
});
afterEach(() => vi.unstubAllEnvs());

describe("dispatch without KYC", () => {
  it("is offered as soon as the order is paid, and says what is missing otherwise", () => {
    expect(actions().release).toEqual({ action: "DISPATCH", ready: true, note: "Ready to dispatch" });
    h.order!.travelDate = null;
    expect(actions().release).toMatchObject({ ready: false, note: expect.stringContaining("departure date is missing") });
    h.order!.travelDate = utc(day(20));
    h.kyc!.pincode = null;
    expect(actions().release).toMatchObject({ ready: false, note: expect.stringContaining("no delivery address") });
  });

  it("is refused by the route without an address", async () => {
    h.kyc!.addressLine1 = null;
    expect(await read(await dispatch(req(courier), ctx()))).toMatchObject({ status: 409, body: { error: { code: "ADDRESS_MISSING" } } });
    expect(h.order!.status).toBe("PLACED");
  });
});

describe("dispatch after the departure date", () => {
  const late = day(-3);
  const send = (extra: Rec = {}) => dispatch(req({ ...courier, ...extra }), ctx());
  const trip = (list: Rec[]) => list.filter((e) => e.type === "order.trip_confirmed" || e.action === "order.trip_confirmed");

  it("counts the day in India: late only once the departure day is over there", () => {
    const departure = utc("2026-12-30");
    expect(passedDeparture(departure, new Date("2026-12-30T18:29:00Z"))).toBeNull(); // 23:59 IST on the day
    expect(passedDeparture(departure, new Date("2026-12-30T18:31:00Z"))).toBe("2026-12-30"); // 00:01 IST the next day
    expect(passedDeparture(null)).toBeNull();
  });

  it("is flagged on open Buy orders only, and stays allowed", () => {
    expect(actions().departurePassed).toBeNull();
    h.order!.travelDate = utc(late);
    expect(actions()).toMatchObject({ departurePassed: late, release: { action: "DISPATCH", ready: true } });
    h.order!.status = "CANCELLED";
    expect(actions().departurePassed).toBeNull();
  });

  it("is refused until staff confirm the trip for that date", async () => {
    h.order!.travelDate = utc(late);
    for (const bad of [{}, { confirmed_departure: day(-4) }])
      expect(await read(await send(bad))).toMatchObject({ status: 409, body: { error: { code: "TRIP_NOT_CONFIRMED", message: expect.stringContaining("has passed") } } });
    expect(h.order).toMatchObject({ status: "PLACED", dispatchedAt: null });
    expect([h.events, h.audits]).toEqual([[], []]); // nothing half saved
  });

  it("is recorded in the timeline and the audit log once confirmed", async () => {
    h.order!.travelDate = utc(late);
    expect((await send({ confirmed_departure: late })).status).toBe(200);
    expect(h.order!.status).toBe("DISPATCHED");
    expect(trip(h.events)).toEqual([expect.objectContaining({ actor: "ADMIN", message: expect.stringMatching(/^Dispatched after the departure date \(.+\): staff confirmed the trip/) })]);
    expect(trip(h.audits)).toEqual([expect.objectContaining({ entityId: "o1", actor: "Admin (auth disabled)", after: { departurePassed: true, tripConfirmed: true } })]);
  });

  it("asks nothing and records nothing before the departure date", async () => {
    expect((await send({ confirmed_departure: day(20) })).status).toBe(200);
    expect([trip(h.events), trip(h.audits)]).toEqual([[], []]);
  });

  it("still names what really blocks the order first", async () => {
    Object.assign(h.order!, { travelDate: utc(late) });
    h.kyc!.addressLine1 = null;
    expect((await read(await send())).body.error.code).toBe("ADDRESS_MISSING");
  });
});

describe("door check", () => {
  const sent = () => dispatch(req(courier), ctx());

  it("goes from dispatch to hand-over, one step at a time", async () => {
    expect((await sent()).status).toBe(200);
    expect(actions()).toMatchObject({ doorCheck: "RECORD", release: { action: "HAND_OVER", ready: false, note: "Record the door check before hand-over" } });
    // the KYC cannot be entered, nor the order handed over, before the door check
    expect(await read(await staffKyc(kycForm(), ctx()))).toMatchObject({ status: 409, body: { error: { code: "DOOR_CHECK_REQUIRED" } } });
    expect((await handOver(req({ originals_sighted: true, in_person: true }), ctx())).status).toBe(409);

    expect(await read(await doorCheck(req(checked), ctx()))).toEqual({ status: 200, body: { ok: true } });
    expect(h.kyc).toMatchObject({ status: "NOT_SUBMITTED", originalsSighted: true });
    expect(h.events.at(-1)).toMatchObject({ type: "kyc.door_check", actor: "ADMIN", message: "Door check recorded: originals seen, photocopies collected" });
    expect(h.audits.at(-1)).toMatchObject({ action: "order.door_check", entityId: "o1", actor: "Admin (auth disabled)", after: { originalsSeen: true, photocopiesCollected: true } });
    expect(actions()).toMatchObject({ doorCheck: "DETAILS", release: { ready: false } });
    expect((await read(await doorCheck(req(checked), ctx()))).body.error.code).toBe("ALREADY_RECORDED");

    expect((await staffKyc(kycForm(), ctx())).status).toBe(200);
    // blank fields kept the saved travel details and address
    expect(h.kyc).toMatchObject({ status: "SUBMITTED", enteredBy: "STAFF", originalsSighted: true, ticketPnrOrNumber: "PNR42", returnDate: utc(day(30)), ...ADDRESS });
    expect(h.docs).toHaveLength(DOCS.length);
    expect(actions()).toMatchObject({ doorCheck: "APPROVE", release: { note: "Approve the KYC, then hand over" } });

    expect(await read(await approve(req(), ctx()))).toEqual({ status: 200, body: { ok: true, status: "DISPATCHED" } });
    expect(actions()).toMatchObject({ doorCheck: null, release: { action: "HAND_OVER", ready: true } });
    expect((await handOver(req({ originals_sighted: true, in_person: true }), ctx())).status).toBe(200);
    expect(h.order!.status).toBe("HANDED_OVER");
  });

  it("still needs the payer confirmed when the documents show another name", async () => {
    h.order!.payerName = "Ravi Kumar";
    await sent();
    await doorCheck(req(checked), ctx());
    await staffKyc(kycForm({ pan: "ABCDE1234F" }), ctx());
    await approve(req(), ctx());
    expect(actions()).toMatchObject({ confirmPayer: { payerName: "Ravi Kumar", kycName: "Asha Verma" }, release: { ready: false, note: "Hand over after the payer is confirmed" } });
  });

  it("needs both confirmations, a dispatched courier order and the owner login", async () => {
    expect((await read(await doorCheck(req(checked), ctx()))).body.error.code).toBe("ILLEGAL_TRANSITION"); // not dispatched
    await sent();
    for (const bad of [{}, { originals_seen: true }, { ...checked, photocopies_collected: false }]) expect((await doorCheck(req(bad), ctx())).status).toBe(400);
    expect((await doorCheck(req(checked), ctx("nope"))).status).toBe(404);
    vi.stubEnv("ADMIN_AUTH_ENABLED", "true");
    vi.stubEnv("ADMIN_EMAIL", "owner@example.com");
    vi.stubEnv("ADMIN_PASSWORD", "test only password");
    expect((await doorCheck(req(checked), ctx())).status).toBe(401);
    expect(h.kyc!.originalsSighted).toBe(false);
  });

  it("starts again after a rejection; the order stays dispatched", async () => {
    await sent();
    await doorCheck(req(checked), ctx());
    await staffKyc(kycForm(), ctx());
    expect(await read(await reject(req({ reason: "Photocopy unreadable" }), ctx()))).toEqual({ status: 200, body: { ok: true, status: "DISPATCHED" } });
    expect(h.kyc).toMatchObject({ status: "REJECTED", originalsSighted: false });
    expect(actions().doorCheck).toBe("RECORD");
  });

  it("failed: the order is cancelled and the refund is due", async () => {
    await sent();
    expect(actions().cancel).toEqual({ refundInr: 47000, dispatched: true, paymentToCheck: false });
    expect(await read(await cancel(req({ reason: "Documents did not match" }), ctx()))).toMatchObject({ body: { status: "CANCELLED", refundDueInr: 47000 } });
    expect(actions()).toMatchObject({ doorCheck: null, refund: { amountInr: 47000 } });
  });

  it("is never asked for a pickup order, or one approved before dispatch", () => {
    const kyc = { status: "NOT_SUBMITTED", originalsSighted: false };
    expect(doorCheckStep({ fulfilment: "STORE_PICKUP", status: "PLACED", kyc })).toBeNull();
    expect(doorCheckStep({ fulfilment: "COURIER", status: "PLACED", kyc })).toBeNull();
    expect(doorCheckStep({ fulfilment: "COURIER", status: "DISPATCHED", kyc: { ...kyc, status: "APPROVED" } })).toBeNull();
  });
});

describe("staff KYC form data", () => {
  it("returns the travel details and address on file", async () => {
    const { order } = (await read(await staffForm(new Request("http://localhost/api"), ctx()))).body;
    expect(order).toMatchObject({ travelDate: day(20), returnDate: day(30), ticketNumber: "PNR42", address: ADDRESS });
  });
  it("returns nulls when nothing was given", async () => {
    h.kyc = null;
    const { order } = (await read(await staffForm(new Request("http://localhost/api"), ctx()))).body;
    expect(order).toMatchObject({ returnDate: null, ticketNumber: null, address: { addressLine1: null, addressLine2: null, city: null, state: null, pincode: null } });
  });
});

describe("documents", () => {
  it("lists what the courier must check, for the purpose of the trip", () => {
    const list = doorDocuments({ purpose: "EDUCATION", grossInr: 46000, usdEquivalent: 500 });
    expect(list).toEqual(expect.arrayContaining(["Passport - photo page", "PAN card (Indian residents)", "Valid visa / e-visa (if the country needs one)", "Address proof", "University admission / I-20 / fee letter"]));
    expect(doorDocuments({ purpose: "LEISURE", grossInr: 46000, usdEquivalent: 500 })).not.toContain("University admission / I-20 / fee letter");
  });
  it("numbers several current files of one type, and nothing else", () => {
    const d = (id: string, type: string, superseded = false) => ({ id, type, label: type, superseded });
    expect([...numberedLabels([d("1", "TICKET", true), d("2", "TICKET"), d("3", "TICKET"), d("4", "PAN")]).values()]).toEqual(["TICKET", "1 of 2: TICKET", "2 of 2: TICKET", "PAN"]);
  });
});
