import { Prisma } from "@prisma/client";
import { beforeEach, describe, expect, it, vi } from "vitest";

/** Files are stored before the records: nothing may stay behind when an order fails, and nothing in use may go. */
const h = vi.hoisted(() => ({ files: new Set<string>(), records: [] as { storageKey: string; sha256: string; mobile: string }[], refs: [] as string[], failAt: 0, n: 0, running: 0, most: 0, countFails: false }));
vi.mock("@/lib/db", () => ({
  num: Number,
  prisma: {
    kycDocument: {
      findFirst: async ({ where }: { where: { sha256: string; kyc: { order: { mobile: string } } } }) => h.records.find((r) => r.sha256 === where.sha256 && r.mobile === where.kyc.order.mobile) ?? null,
      count: async ({ where }: { where: { storageKey: string } }) => {
        if (h.countFails) throw new Error("no database");
        return h.records.filter((r) => r.storageKey === where.storageKey).length;
      },
    },
  },
}));
vi.mock("@/lib/storage", async (original) => {
  const real = await original<typeof import("@/lib/storage")>();
  return {
    ...real,
    storage: () => ({
      put: async (_d: Buffer, ext: string, _p: string, ref: string) => {
        h.most = Math.max(h.most, ++h.running);
        const me = ++h.n;
        await new Promise((r) => setTimeout(r, 3));
        h.running--;
        if (h.failAt && me >= h.failAt) throw new real.StorageUnavailable("down");
        const key = `file-${me}.${ext}`;
        h.files.add(key);
        h.refs.push(ref);
        return { key, size: 1, sha256: "" };
      },
      discard: async (key: string) => void h.files.delete(key),
    }),
  };
});
const { IntakeError, withStoredDocuments } = await import("@/lib/kycIntake");
const { sha256 } = await import("@/lib/storage");

const M = "+919811100001";
const file = (body: string) => ({ code: "OTHER" as never, name: `${body}.webp`, data: Buffer.from(body), mime: "image/webp", ext: "webp" });
const many = (n: number) => Array.from({ length: n }, (_, i) => file(`page ${i}`));
const O = { mobile: M, ref: "APB-270115-0001" };
beforeEach(() => {
  Object.assign(h, { files: new Set(), records: [], refs: [], failAt: 0, n: 0, running: 0, most: 0, countFails: false });
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("storing documents for an order", () => {
  it("in order, a few at a time, filed under the order", async () => {
    const out = await withStoredDocuments(many(10), O, async (s) => s);
    expect(out.map((d) => d.originalFilename)).toEqual(many(10).map((f) => f.name));
    expect(new Set(out.map((d) => d.storageKey)).size).toBe(10);
    expect(h.most).toBe(4);
    expect(new Set(h.refs)).toEqual(new Set([O.ref]));
  });
  it("the order is refused afterwards: every file of it is taken away, a shared one stays", async () => {
    h.files.add("shared.webp");
    h.records.push({ storageKey: "shared.webp", sha256: sha256(Buffer.from("page 0")), mobile: M });
    const no = new IntakeError(403, "OTP_USED", "no");
    await expect(withStoredDocuments(many(3), O, () => Promise.reject(no))).rejects.toBe(no);
    expect([...h.files]).toEqual(["shared.webp"]);
  });
  it("storage fails half way: a clear message, no record is written, nothing stays", async () => {
    h.failAt = 6;
    const save = vi.fn();
    await expect(withStoredDocuments(many(12), { ...O, wayOn: "Or later." }, save)).rejects.toMatchObject({ status: 503, code: "STORAGE_UNAVAILABLE", message: expect.stringMatching(/files are still here.*Or later\.$/) });
    expect(save).not.toHaveBeenCalled();
    expect(h.files.size).toBe(0);
    expect(h.n).toBeLessThan(12); // no new uploads once one has failed
  });
  it("the connection is lost while saving: the order may exist, so its files stay", async () => {
    for (const e of [new Error("socket"), new Prisma.PrismaClientKnownRequestError("timeout", { code: "P2028", clientVersion: "6" })]) await expect(withStoredDocuments(many(1), O, () => Promise.reject(e))).rejects.toBe(e);
    expect(h.files.size).toBe(2);
    await expect(withStoredDocuments(many(1), O, () => Promise.reject(new Prisma.PrismaClientKnownRequestError("unique", { code: "P2002", clientVersion: "6" })))).rejects.toThrow();
    expect(h.files.size).toBe(2);
  });
  it("a file that a record names, or that cannot be checked, is never taken away", async () => {
    const refuse = () => Promise.reject(new IntakeError(409, "X", "x"));
    await expect(withStoredDocuments(many(1), O, async (s) => { h.records.push({ ...s[0], mobile: M }); return refuse(); })).rejects.toThrow();
    expect(h.files.size).toBe(1);
    h.countFails = true;
    await expect(withStoredDocuments([file("other")], O, refuse)).rejects.toThrow();
    expect(h.files.size).toBe(2);
  });
});
