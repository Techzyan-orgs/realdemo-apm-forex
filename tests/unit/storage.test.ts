import { afterEach, describe, expect, it, vi } from "vitest";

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
