import JSZip from "jszip";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/** Returning customers in the admin: badge, where details and documents came from, ZIP and staff form. */
type Rec = Record<string, unknown>;
const h = vi.hoisted(() => ({ order: null as unknown }));
vi.mock("@/lib/db", () => ({
  prisma: { order: { findUnique: async () => h.order }, store: { findMany: async () => [] }, auditLog: { create: async () => ({}) } },
  num: (v: unknown) => Number(v ?? 0),
}));
vi.mock("@/lib/storage", async (original) => ({ ...(await original<typeof import("@/lib/storage")>()), storage: () => ({ get: async (key: string) => Buffer.from(`file ${key}`) }) }));

import { GET as zip } from "@/app/api/admin/orders/[id]/documents.zip/route";
import { GET as staffForm } from "@/app/api/admin/orders/[id]/kyc/route";
import { DocumentGallery } from "@/components/admin/DocumentGallery";
import { ReturningBadge } from "@/components/admin/pills";
import { ReuseNotice } from "@/components/admin/ReuseNotice";
import { complianceChecklist, toOrderDrawer, type FullOrder } from "@/lib/adminOrderDetail";
import { toLiveOrderDto, type OrderWithLive } from "@/lib/orderDto";

const now = new Date("2026-12-31T06:00:00Z");
const from = (createdAt: string) => ({ createdAt: new Date(createdAt), kyc: { order: { ref: "APB-1" } } });
const doc = (id: string, type: string, over: Rec = {}) => ({ id, type, originalFilename: `${id}.jpg`, mime: "image/jpeg", sizeBytes: 10, sha256: "x", storageKey: `key-${id}`, superseded: false, createdAt: now, reusedFrom: null, ...over });
const order = (kyc: Rec = {}, over: Rec = {}) =>
  ({
    id: "o2", ref: "APB-2", side: "BUY", status: "KYC_SUBMITTED", fulfilment: "COURIER", purpose: "LEISURE", destinationCountry: "US", mobile: "+919876543210", createdAt: now, travelDate: new Date("2027-01-10"),
    grossInr: 9000, serviceChargeInr: 100, gstTaxableValueInr: 250, gstInr: 45, tcsInr: 0, totalInr: 9145, usdEquivalent: 100, quoteSnapshot: {}, settingsSnapshot: {}, flags: [], lines: [], events: [],
    paymentStatus: "PAID", paymentMode: "ONLINE", payerName: "Asha Rao", payerMatchesApplicant: true, amountPaidInr: 9000, paidAt: now, dispatchedAt: null,
    kyc: { status: "SUBMITTED", fullName: "Asha Rao", savedFrom: { ref: "APB-1" }, reviewedAt: null, documents: [doc("d1", "PAN_CARD", { reusedFrom: from("2026-08-01T06:00:00Z") }), doc("d2", "ADDRESS_PROOF", { reusedFrom: from("2026-10-30T06:00:00Z") }), doc("d3", "PHOTO")], ...kyc },
    ...over,
  }) as unknown as FullOrder;
const ordinary = () => order({ savedFrom: null, documents: [doc("d3", "PHOTO")] });
const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el);
const reusedCheck = (o: FullOrder) => complianceChecklist(o).find((c) => c.label === "Reused documents");

beforeAll(() => void vi.useFakeTimers({ now, toFake: ["Date"] }));
afterAll(() => void vi.useRealTimers());

describe("Returning customer badge", () => {
  it("shows only when the KYC was filled in from an earlier order", () => {
    const badge = (o: FullOrder) => html(createElement(ReturningBadge, { fromRef: toLiveOrderDto(o as unknown as OrderWithLive).savedFromRef }));
    expect(badge(order())).toMatch(/title="KYC filled in from order APB-1".*Returning customer/);
    expect(badge(ordinary())).toBe("");
  });
});

describe("where details and documents came from", () => {
  it("marks each reused document, and not the ones uploaded for this order", () => {
    const d = toOrderDrawer(order());
    expect(d.reuse).toEqual({ detailsFromRef: "APB-1", documentCount: 2, oldAddressProof: true, approved: false });
    expect(d.documents.map((x) => x.reused)).toEqual([
      { fromRef: "APB-1", uploadedAt: "2026-08-01T06:00:00.000Z", old: false }, // a PAN card does not go out of date
      { fromRef: "APB-1", uploadedAt: "2026-10-30T06:00:00.000Z", old: true },
      null,
    ]);
    const tiles = html(createElement(DocumentGallery, { orderId: "o2", docs: d.documents })).split("<li").slice(1);
    expect(tiles.map((t) => [t.includes("Reused from"), t.includes("months old")])).toEqual([[true, false], [true, true], [false, false]]);
    expect(tiles[0]).toContain("uploaded 1 Aug 2026");
  });

  it("leaves an ordinary order as it was", () => {
    const d = toOrderDrawer(ordinary());
    expect([d.reuse, d.documents[0].reused, reusedCheck(ordinary())]).toEqual([null, null, undefined]);
    expect(html(createElement(ReuseNotice, { reuse: d.reuse }))).toBe("");
  });

  it("counts only current documents once some were replaced", () => {
    const replaced = order({ documents: [doc("d1", "PAN_CARD", { reusedFrom: from("2026-12-01T06:00:00Z") }), doc("d2", "ADDRESS_PROOF", { reusedFrom: from("2026-08-01T06:00:00Z"), superseded: true }), doc("d4", "ADDRESS_PROOF")] });
    const { reuse } = toOrderDrawer(replaced);
    expect(reuse).toEqual({ detailsFromRef: "APB-1", documentCount: 1, oldAddressProof: false, approved: false });
    const notice = html(createElement(ReuseNotice, { reuse }));
    expect(notice).toContain("1 document was not uploaded for this order. Check that it is still valid.");
    expect(notice).not.toContain("months old");
    expect(html(createElement(ReuseNotice, { reuse: { ...reuse!, approved: true } }))).not.toContain("Check that"); // already checked
    expect(reusedCheck(replaced)?.message).not.toContain("Address proof");
  });

  it("reminds staff in the checklist, which is also in the PDF", () => {
    expect(reusedCheck(order())).toMatchObject({ status: "review", message: expect.stringContaining("from APB-1 (1 Aug 2026): PAN card; from APB-1 (30 Oct 2026): Address proof - MORE THAN 2 MONTHS OLD.") });
  });

  it("judges an address proof on the day of approval, not later", () => {
    const old = (kyc: Rec) => toOrderDrawer(order(kyc)).reuse!.oldAddressProof;
    expect(old({ status: "APPROVED", reviewedAt: new Date("2026-12-30T06:00:00Z") })).toBe(false); // two months to the day
    expect(old({ status: "APPROVED", reviewedAt: new Date("2026-12-31T06:00:00Z") })).toBe(true);
    expect(old({ status: "REJECTED", reviewedAt: new Date("2026-12-30T06:00:00Z") })).toBe(true); // to be reviewed again now
  });
});

describe("admin routes", () => {
  const ctx = { params: Promise.resolve({ id: "o2" }) };
  const req = () => new Request("http://localhost/api");
  beforeEach(() => vi.stubEnv("ADMIN_AUTH_ENABLED", "false"));
  afterEach(() => vi.unstubAllEnvs());

  it("ZIP holds the reused files too, with their source order and first upload", async () => {
    h.order = order();
    const res = await zip(req(), ctx);
    expect(res.status).toBe(200);
    const files = await JSZip.loadAsync(await res.arrayBuffer());
    expect(await files.file("01-PAN_CARD-d1.jpg")!.async("string")).toBe("file key-d1");
    const [head, pan, , photo] = (await files.file("INDEX.csv")!.async("string")).split("\n");
    expect(head).toMatch(/,uploaded_at,reused_from_order,first_uploaded_at$/);
    expect(pan).toMatch(/,2026-12-31T06:00:00.000Z,APB-1,2026-08-01T06:00:00.000Z$/);
    expect(photo).toMatch(/,2026-12-31T06:00:00.000Z,,$/);
  });

  it("staff form gets what was paid only once the order is paid", async () => {
    const paid = async (o: FullOrder) => {
      h.order = o;
      return (await (await staffForm(req(), ctx)).json()).order.paid;
    };
    expect(await paid(order())).toMatchObject({ amountPaidInr: 9000, balanceDueInr: 145, excessPaidInr: 0 });
    expect(await paid(order({}, { paymentStatus: "PENDING", amountPaidInr: null }))).toBeNull();
  });
});
