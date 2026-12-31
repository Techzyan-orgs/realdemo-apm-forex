import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Rec = Record<string, unknown>;
const h = vi.hoisted(() => ({ order: null as unknown, audits: [] as Record<string, unknown>[] }));
vi.mock("@/lib/db", () => ({
  prisma: { order: { findUnique: async ({ where }: { where: { id: string } }) => (where.id === "o1" ? h.order : null) }, auditLog: { create: async ({ data }: { data: Rec }) => void h.audits.push(data) } },
  num: (v: unknown) => Number(v ?? 0),
}));

import { POST } from "@/app/api/admin/orders/[id]/customer-link/route";
import { toOrderDrawer, type FullOrder } from "@/lib/adminOrderDetail";
import { withActions } from "@/lib/adminOrders";
import { orderToken, verifyOrderToken } from "@/lib/tokens";

const at = new Date("2026-12-31T06:00:00Z");
const MOBILE = "+919876543210";
const order = (over: Rec = {}) => ({
  id: "o1", ref: "APB-261231-0001", side: "BUY", status: "PLACED", fulfilment: "COURIER", purpose: "LEISURE", destinationCountry: "US", mobile: MOBILE, createdAt: at, updatedAt: at, travelDate: null,
  grossInr: 9000, serviceChargeInr: 0, gstTaxableValueInr: 0, gstInr: 0, tcsInr: 0, totalInr: 9000, usdEquivalent: 100, quoteSnapshot: {}, settingsSnapshot: {}, flags: [], lines: [], events: [],
  paymentStatus: "NOT_DUE", paymentMode: null, payerName: null, amountPaidInr: null, refundDueAt: null, refundSentAt: null, dispatchedAt: null,
  kyc: { status: "NOT_SUBMITTED", fullName: null, originalsSighted: false, documents: [], updatedAt: at },
  ...over,
});
const paid = { paymentStatus: "PAID", paymentMode: "ONLINE", payerName: "Asha Rao", amountPaidInr: 9000 };
const ask = async (id = "o1") => {
  const res = await POST(new Request("http://admin.internal/api", { method: "POST" }), { params: Promise.resolve({ id }) });
  return { status: res.status, cache: res.headers.get("cache-control"), body: await res.json() };
};

beforeEach(() => {
  vi.stubEnv("ADMIN_AUTH_ENABLED", "false");
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://forex.example.com/");
  h.order = order();
  h.audits = [];
});
afterEach(() => vi.unstubAllEnvs());

describe("customer link", () => {
  it("opens the customer's order page on the public address, and a WhatsApp chat with the number on the order", async () => {
    const { status, cache, body } = await ask();
    expect([status, cache, body.mobile]).toEqual([200, "no-store", MOBILE]);
    const url = new URL(body.url);
    expect([url.origin, url.pathname]).toEqual(["https://forex.example.com", "/order/APB-261231-0001"]);
    expect(verifyOrderToken("APB-261231-0001", MOBILE, url.searchParams.get("t"))).toBe(true);
    const chat = new URL(body.whatsapp);
    expect([chat.host, chat.pathname]).toEqual(["wa.me", "/919876543210"]);
    expect(chat.searchParams.get("text")).toContain(body.url);
    expect(chat.searchParams.get("text")).toContain("pay or upload documents");
  });

  it("writes an audit entry every time, without the link", async () => {
    await ask();
    await ask();
    expect(h.audits).toEqual([1, 2].map(() => expect.objectContaining({ action: "order.customer_link", entityId: "o1", actor: "Admin (auth disabled)" })));
    expect(JSON.stringify(h.audits)).not.toContain(orderToken("APB-261231-0001", MOBILE));
  });

  it("is for open orders and refunds still due; a closed order is refused and not audited", async () => {
    for (const s of ["PLACED", "KYC_REJECTED", "PAYMENT_PENDING", "PAID", "DISPATCHED"]) {
      h.order = order({ status: s });
      expect((await ask()).status, s).toBe(200);
    }
    h.order = order({ ...paid, status: "CANCELLED", refundDueAt: at });
    const refund = await ask();
    expect(refund.status).toBe(200);
    expect(new URL(refund.body.whatsapp).searchParams.get("text")).toContain("see your refund");
    h.audits = [];
    for (const closed of [{ status: "HANDED_OVER" }, { status: "CANCELLED" }, { ...paid, status: "CANCELLED", refundDueAt: at, refundSentAt: at }]) {
      h.order = order(closed);
      const r = await ask();
      expect([r.status, r.body.error.code]).toEqual([409, "ORDER_CLOSED"]);
    }
    expect((await ask("nope")).status).toBe(404);
    expect(h.audits).toEqual([]);
  });

  it("needs the owner login", async () => {
    vi.stubEnv("ADMIN_AUTH_ENABLED", "true");
    vi.stubEnv("ADMIN_EMAIL", "owner@example.com");
    vi.stubEnv("ADMIN_PASSWORD", "test only password");
    const r = await ask();
    expect(r.status).toBe(401);
    expect(JSON.stringify(r.body)).not.toContain("order/");
    expect(h.audits).toEqual([]);
  });

  it("is never part of the list or drawer data", () => {
    const token = orderToken("APB-261231-0001", MOBILE);
    const sent = JSON.stringify([withActions(order() as never), toOrderDrawer(order() as unknown as FullOrder)]);
    expect(sent).toContain('"customerLink":true');
    expect(sent).not.toContain(token);
  });
});
