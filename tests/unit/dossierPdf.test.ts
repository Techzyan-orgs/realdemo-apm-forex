import { inflateSync } from "node:zlib";
import { PDFDocument, StandardFonts, type PDFFont } from "pdf-lib";
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/business", () => ({ getBusinessDetails: async () => ({ rbiLicenceNo: "1", cin: "C", gstin: "G" }) }));
import type { FullOrder } from "@/lib/adminOrderDetail";
import { buildDossierPdf } from "@/lib/pdf";

const PAGE = { width: 595.28, margin: 48 };
const at = new Date("2026-12-30T06:00:00Z");
const sha = "0123456789abcdef".repeat(4);
const doc = (id: string, over = {}) => ({ id, type: "ADDRESS_PROOF", originalFilename: "scan.jpg", mime: "image/jpeg", sizeBytes: 2048, sha256: sha, superseded: false, createdAt: at, ...over });

const order = {
  id: "o1", ref: "APB-1", side: "BUY", status: "PAID", fulfilment: "COURIER", purpose: "LEISURE", destinationCountry: "US", mobile: "+919876543210", createdAt: at, travelDate: at,
  grossInr: 9000, serviceChargeInr: 100, gstTaxableValueInr: 250, gstInr: 45, tcsInr: 0, totalInr: 9145, usdEquivalent: 100, quoteSnapshot: {}, settingsSnapshot: {}, flags: [],
  paymentStatus: "PAID", paymentMode: "ONLINE", amountPaidInr: null, payerName: "Asha Rao", payerMatchesApplicant: true, paidAt: at, lines: [], events: [], store: null, pickupDate: null, dispatchedAt: null,
  kyc: { status: "APPROVED", fullName: "Asha Rao", email: `${"long.address.".repeat(8)}@example.com`, documents: [doc("1"), doc("2", { originalFilename: `${"a".repeat(90)}.pdf`, sha256: "f".repeat(64) })] },
} as unknown as FullOrder;

type Text = { text: string; x: number; right: number };
/** every piece of text with its left and right edge, page by page in drawing order */
async function drawnText(bytes: Uint8Array): Promise<Text[]> {
  const fonts = await PDFDocument.create();
  const regular = await fonts.embedFont(StandardFonts.Helvetica);
  const bold = await fonts.embedFont(StandardFonts.HelveticaBold);
  const raw = Buffer.from(bytes).toString("latin1");
  const out: Text[] = [];
  for (const m of raw.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)) {
    let s = "";
    try {
      s = inflateSync(Buffer.from(m[1], "latin1")).toString("latin1");
    } catch {
      continue;
    }
    for (const t of s.matchAll(/\/(\S+) ([\d.]+) Tf[\s\S]*?1 0 0 1 ([\d.]+) [\d.]+ Tm\s*<([0-9A-F]+)> Tj/g)) {
      const font: PDFFont = t[1].includes("Bold") ? bold : regular;
      const text = Buffer.from(t[4], "hex").toString("latin1");
      out.push({ text, x: Number(t[3]), right: Number(t[3]) + font.widthOfTextAtSize(text, Number(t[2])) });
    }
  }
  return out;
}

describe("order PDF", () => {
  let all: Text[] = [];
  beforeAll(async () => void (all = await drawnText(await buildDossierPdf(order))));

  it("keeps every line inside the page margins, also long file names and emails", () => {
    expect(all.length).toBeGreaterThan(80);
    for (const t of all) expect(t.right, t.text).toBeLessThanOrEqual(PAGE.width - PAGE.margin);
  });

  it("prints each document's SHA-256 in full, over several lines of its own column", () => {
    const x = all.find((t) => t.text === "SHA-256")!.x;
    const lines = all.filter((t) => t.x === x && /^[0-9a-f]{8,}$/.test(t.text)).map((t) => t.text);
    expect(lines.length).toBeGreaterThan(2);
    expect(lines.join("")).toBe(sha + "f".repeat(64));
  });
});

describe("order PDF: money", () => {
  /** the labels and amounts of the money lines, in order */
  const money = async (over: Record<string, unknown>) => {
    const texts = (await drawnText(await buildDossierPdf({ ...order, ...over } as unknown as FullOrder))).map((t) => t.text);
    const labels = ["Amount payable", "Amount receivable", "Order total", "Amount paid", "Balance due", "Overpaid", "Refund due", "Refund sent"];
    return { texts, lines: texts.flatMap((t, i) => (labels.includes(t) ? [[t, texts[i + 1]]] : [])) };
  };

  it("paid: order total and what was really paid, never an amount payable", async () => {
    expect((await money({})).lines).toEqual([["Order total", "INR 9,145.00"], ["Amount paid", "INR 9,145.00"]]);
    expect((await money({ amountPaidInr: 9000 })).lines).toEqual([["Order total", "INR 9,145.00"], ["Amount paid", "INR 9,000.00"], ["Balance due", "INR 145.00"]]);
    expect((await money({ amountPaidInr: 9200 })).lines).toEqual([["Order total", "INR 9,145.00"], ["Amount paid", "INR 9,200.00"], ["Overpaid", "INR 55.00"]]);
  });

  it("unpaid: amount payable", async () => {
    expect((await money({ paymentStatus: "PENDING", paymentMode: null, payerName: null, paidAt: null })).lines).toEqual([["Amount payable", "INR 9,145.00"]]);
  });

  it("cancelled after payment: refund due, then refund sent with its reference", async () => {
    const cancelled = { status: "CANCELLED", refundDueAt: at };
    const total = [["Order total", "INR 9,145.00"], ["Amount paid", "INR 9,145.00"]];
    expect((await money(cancelled)).lines).toEqual([...total, ["Refund due", "INR 9,145.00"]]);
    const sent = await money({ ...cancelled, refundSentAt: at, refundSentInr: 9145, refundReference: "UTR778899", refundSentBy: "Owner" });
    expect(sent.lines).toEqual([...total, ["Refund sent", expect.stringMatching(/^INR 9,145\.00 at /)]]);
    expect(sent.texts.join(" ")).toContain("reference UTR778899, by Owner");
  });

  it("Sell: wording and encashment certificate stay as they were; a Buy order has no certificate", async () => {
    const sell = await money({ side: "SELL", fulfilment: "STORE_PICKUP", status: "HANDED_OVER", paymentMode: "BANK_TRANSFER_PAYOUT", handedOverAt: at });
    expect(sell.lines).toEqual([["Amount receivable", "INR 9,145.00"]]);
    const certificate = sell.texts.slice(sell.texts.indexOf("Encashment Certificate"));
    expect(certificate[certificate.indexOf("Net INR paid") + 1]).toBe("INR 9,145.00");
    expect((await money({})).texts).not.toContain("Encashment Certificate");
  });
});
