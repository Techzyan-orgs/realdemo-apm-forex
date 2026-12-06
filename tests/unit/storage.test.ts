import sharp from "sharp";
import { afterEach, describe, expect, it, vi } from "vitest";
import { compressDocumentImage, sniffMime } from "@/lib/storage";

const photo = (w: number, h: number, format: "png" | "jpeg" = "png") =>
  sharp({ create: { width: w, height: h, channels: 3, background: { r: 200, g: 120, b: 40 } } })[format]().toBuffer();

describe("compressDocumentImage", () => {
  it("fits large photos within 1600 px and re-encodes as JPEG", async () => {
    const out = await compressDocumentImage(await photo(4000, 3000), "image/png");
    expect(out?.mime).toBe("image/jpeg");
    expect(out?.ext).toBe("jpg");
    const meta = await sharp(out!.data).metadata();
    expect(meta.width).toBe(1600);
    expect(meta.height).toBe(1200);
    expect(sniffMime(out!.data)?.mime).toBe("image/jpeg");
  });

  it("never enlarges small images", async () => {
    const out = await compressDocumentImage(await photo(800, 600, "jpeg"), "image/jpeg");
    expect((await sharp(out!.data).metadata()).width).toBe(800);
  });

  it("leaves PDFs and undecodable data alone", async () => {
    expect(await compressDocumentImage(Buffer.from("%PDF-1.4 test"), "application/pdf")).toBeNull();
    expect(await compressDocumentImage(Buffer.from("not an image"), "image/jpeg")).toBeNull();
  });
});

describe("storage provider selection", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("refuses to fall back to local disk on Vercel without a Blob token", async () => {
    vi.stubEnv("VERCEL", "1");
    vi.stubEnv("BLOB_READ_WRITE_TOKEN", "");
    const { storage } = await import("@/lib/storage");
    expect(() => storage()).toThrow(/BLOB_READ_WRITE_TOKEN/);
  });

  it("uses Vercel Blob when a token is set, local disk otherwise", async () => {
    vi.stubEnv("BLOB_READ_WRITE_TOKEN", "vercel_blob_rw_test_token");
    const a = await import("@/lib/storage");
    expect(a.storage()).toBeInstanceOf(a.VercelBlobProvider);
    vi.resetModules();
    vi.stubEnv("BLOB_READ_WRITE_TOKEN", "");
    vi.stubEnv("VERCEL", "");
    const b = await import("@/lib/storage");
    expect(b.storage()).toBeInstanceOf(b.LocalDiskProvider);
  });
});
