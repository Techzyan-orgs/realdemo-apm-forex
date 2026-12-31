import JSZip from "jszip";
import sharp from "sharp";
import { describe, expect, it, vi } from "vitest";

/** Several files per document type: limits on the server, and every file reaches the ZIP. */
const docs = vi.hoisted(() => [] as Record<string, unknown>[]);
vi.mock("@/lib/adminGuard", () => ({ guardAdmin: async () => ({ admin: { name: "Owner" } }) }));
vi.mock("@/lib/audit", () => ({ audit: async () => {} }));
vi.mock("@/lib/db", () => ({ prisma: { order: { findUnique: async () => ({ ref: "APB-1", kyc: { documents: docs } }) } }, num: Number }));
vi.mock("@/lib/storage", async (original) => ({ ...(await original<typeof import("@/lib/storage")>()), storage: () => ({ get: async (key: string) => Buffer.from(key) }) }));

const { GET } = await import("@/app/api/admin/orders/[id]/documents.zip/route");
const { readDocuments } = await import("@/lib/kycIntake");
const { sanitizeFilename } = await import("@/lib/storage");
const { DOCUMENT_CODES, documentLabel, maxFilesFor, shortDocumentLabel } = await import("@/lib/compliance");

const jpg = await sharp({ create: { width: 60, height: 40, channels: 3, background: "#c84" } }).jpeg().toBuffer();
/** a real picture; `size` adds bytes after it, as some phones do */
const pic = (name: string, size = 0) => new File([new Uint8Array(Buffer.concat([jpg, Buffer.alloc(Math.max(0, size - jpg.length))]))], name);
const form = (files: [string, File][]) => {
  const f = new FormData();
  for (const [code, file] of files) f.append(`doc_${code}`, file);
  return f;
};
const many = (code: string, n: number, size?: number) => form(Array.from({ length: n }, (_, i) => [code, pic(`${i + 1}.jpg`, size)] as [string, File]));

describe("files per document type", () => {
  it("five for tickets, address proof and other documents, one for the rest", () => {
    expect(DOCUMENT_CODES.filter((c) => maxFilesFor(c) === 5)).toEqual(["AIR_TICKET", "ADDRESS_PROOF", "OTHER"]);
    expect(DOCUMENT_CODES.filter((c) => maxFilesFor(c) === 1)).toHaveLength(DOCUMENT_CODES.length - 3);
  });
  it("the server accepts up to the limit, in order, and refuses one more with a clear message", async () => {
    expect((await readDocuments(many("AIR_TICKET", 5))).map((f) => f.name)).toEqual(["1.jpg", "2.jpg", "3.jpg", "4.jpg", "5.jpg"]);
    await expect(readDocuments(many("ADDRESS_PROOF", 6))).rejects.toMatchObject({ status: 400, fields: { "doc.ADDRESS_PROOF": "Upload up to 5 files for Address proof" } });
    await expect(readDocuments(many("PASSPORT_FRONT", 2))).rejects.toMatchObject({ status: 400, fields: { "doc.PASSPORT_FRONT": "Upload one file only for Passport - photo page" } });
  });
  it("4 MB counts all files together", async () => {
    const MB = 1024 * 1024;
    expect(await readDocuments(many("OTHER", 4, MB))).toHaveLength(4);
    await expect(readDocuments(many("OTHER", 5, MB))).rejects.toMatchObject({ status: 413, message: expect.stringContaining("4 MB in total") });
  });
  it("names the file that is not acceptable", async () => {
    const bad = form([["OTHER", pic("ok.jpg")], ["OTHER", new File(["hello"], "note.pdf")]]);
    await expect(readDocuments(bad)).rejects.toMatchObject({ fields: { "doc.OTHER": "note.pdf: Upload a JPG, PNG, WEBP or PDF file" } });
  });
  it("a PDF is not stored: the browser sends its pages as pictures", async () => {
    await expect(readDocuments(form([["AIR_TICKET", new File(["%PDF-1.4\n"], "ticket.pdf")]]))).rejects.toMatchObject({ status: 400, fields: { "doc.AIR_TICKET": expect.stringContaining("take a photo") } });
  });
  it("a damaged or cut off picture is refused by name", async () => {
    for (const bad of [Buffer.concat([jpg.subarray(0, 3), Buffer.from("rubbish")]), jpg.subarray(0, jpg.length - 60)])
      await expect(readDocuments(form([["PAN_CARD", new File([new Uint8Array(bad)], "pan.jpg")]]))).rejects.toMatchObject({ status: 400, fields: { "doc.PAN_CARD": expect.stringContaining("pan.jpg: This picture is damaged") } });
  });
  it("labels: any ticket, and no 'masked'", () => {
    expect(documentLabel("AIR_TICKET")).toBe("Confirmed ticket - flight, train or ship (departure within 60 days)");
    expect(documentLabel("ADDRESS_PROOF")).not.toMatch(/masked/i);
    expect(shortDocumentLabel("AIR_TICKET")).toBe("Confirmed ticket - flight, train or ship");
  });
  it("a very long file name keeps its extension", () => {
    const name = sanitizeFilename(`${"WhatsApp Image ".repeat(20)}.jpeg`);
    expect([name.length, name.endsWith(".jpeg")]).toEqual([120, true]);
  });
});

describe("documents ZIP", () => {
  it("holds every file, also with the same name, and marks replaced ones", async () => {
    const at = new Date();
    const doc = (type: string, key: string, superseded = false) => ({ type, originalFilename: "image.jpg", storageKey: key, sha256: key, sizeBytes: 1, superseded, createdAt: at });
    docs.push(doc("AIR_TICKET", "old", true), doc("AIR_TICKET", "a"), doc("AIR_TICKET", "b"), doc("OTHER", "c"));
    const res = await GET(new Request("http://x"), { params: Promise.resolve({ id: "o1" }) });
    const zip = await JSZip.loadAsync(await res.arrayBuffer());
    expect(Object.keys(zip.files).sort()).toEqual(["01-AIR_TICKET-superseded-image.jpg", "02-AIR_TICKET-image.jpg", "03-AIR_TICKET-image.jpg", "04-OTHER-image.jpg", "INDEX.csv"]);
    expect(await zip.file("03-AIR_TICKET-image.jpg")!.async("string")).toBe("b");
    expect((await zip.file("INDEX.csv")!.async("string")).trim().split("\n")).toHaveLength(5);
  });
});
