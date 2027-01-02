import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

/**
 * Adding, editing and deleting currencies on a real database, like paymentDb.test.ts:
 *   TEST_DATABASE_URL=postgresql://...@localhost:5432/<dev db> npx vitest run tests/unit/currenciesDb.test.ts
 * Needs the seeded USD and settings. It removes what it writes and puts the order of the list back.
 */
const url = process.env.TEST_DATABASE_URL ?? "";
const local = !!url && ["localhost", "127.0.0.1"].includes(new URL(url).hostname);
const dir = local ? mkdtempSync(path.join(tmpdir(), "currencies-")) : "";
if (local) {
  Object.assign(process.env, { DATABASE_URL: url, DIRECT_URL: url, STORAGE_DIR: dir });
  delete process.env.BLOB_READ_WRITE_TOKEN;
}
const CODES = ["KPW", "ERN", "FKP"]; // not among the seeded ones
const REF = "TEST-CURDB-1";

describe.skipIf(!local)("currencies on a real database", () => {
  let prisma: typeof import("@/lib/db").prisma;
  let lib: typeof import("@/lib/adminCurrencies");
  let sorts: { code: string; sort: number }[] = [];
  const clean = async () => {
    await prisma.orderLine.deleteMany({ where: { order: { ref: REF } } });
    await prisma.order.deleteMany({ where: { ref: REF } });
    await prisma.currency.deleteMany({ where: { code: { in: CODES } } });
    await prisma.auditLog.deleteMany({ where: { entity: "Currency", entityId: { in: [...CODES, "USD"] }, actor: "currency test" } });
    for (const s of sorts) await prisma.currency.update({ where: { code: s.code }, data: { sort: s.sort } });
  };
  beforeAll(async () => {
    ({ prisma } = await import("@/lib/db"));
    lib = await import("@/lib/adminCurrencies");
    sorts = await prisma.currency.findMany({ where: { code: { notIn: CODES } }, select: { code: true, sort: true } });
  });
  beforeEach(() => clean());
  afterAll(async () => (await clean(), await prisma.$disconnect(), rmSync(dir, { recursive: true, force: true })));

  const by = { actor: "currency test" };
  const feed = (rates: Record<string, number> | null) => ({ name: "test", fetchInrPerUnit: async () => rates ?? Promise.reject(new Error("down")) });
  const kpw = { code: "KPW", name: "North Korean Won", symbol: "₩", flag: "KP", countries: ["KP"], manual_override: false };
  const row = (code: string) => prisma.currency.findUnique({ where: { code } });
  const log = async (code: string) => (await prisma.auditLog.findMany({ where: { entityId: code, actor: by.actor }, orderBy: { createdAt: "asc" } })).map((a) => a.action);
  const files = () => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).length;

  it("adds from the feed: disabled, at the end, no picture, logged", async () => {
    await lib.createCurrency(kpw, null, by, feed({ KPW: 2 }));
    const c = (await row("KPW"))!;
    expect(c).toMatchObject({ enabled: false, manualOverride: false, flag: "KP", imagePath: "", countries: [{ iso2: "KP", name: "North Korea" }] });
    expect(Number(c.refRate)).toBe(2);
    expect(c.sort).toBe(Math.max(...sorts.map((s) => s.sort)) + 1);
    expect(await log("KPW")).toEqual(["currency.create"]);
    const { getCurrencies } = await import("@/lib/rates");
    expect((await getCurrencies()).some((x) => x.code === "KPW")).toBe(false);
    expect((await getCurrencies({ includeDisabled: true })).some((x) => x.code === "KPW")).toBe(true);
  });
  it("missing from the feed or feed down: refused without manual rates, and nothing is stored", async () => {
    const before = files();
    const png = await sharp({ create: { width: 900, height: 450, channels: 3, background: "#456" } }).png().toBuffer();
    for (const f of [feed({}), feed(null)]) await expect(lib.createCurrency(kpw, png, by, f)).rejects.toMatchObject({ code: "MANUAL_RATES_NEEDED" });
    await expect(lib.createCurrency({ ...kpw, manual_override: true, buy_rate: 1 }, null, by, feed({}))).rejects.toMatchObject({ fields: { sell_rate: expect.any(String) } });
    await expect(lib.createCurrency({ ...kpw, manual_override: true, buy_rate: 2, sell_rate: 2 }, null, by, feed({}))).rejects.toMatchObject({ fields: { buy_rate: "Must be below sell rate" } });
    expect(await row("KPW")).toBeNull();
    expect(files()).toBe(before);
    await lib.createCurrency({ ...kpw, manual_override: true, buy_rate: 0.08, sell_rate: 0.1 }, null, by, feed({}));
    const c = (await row("KPW"))!;
    expect([c.manualOverride, Number(c.refRate), Number(c.buyRate), Number(c.sellRate)]).toEqual([true, 0.09, 0.08, 0.1]);
  });
  it("refuses INR, unknown codes, codes already there (also two at once) and foreign image paths", async () => {
    const add = (code: string, more = {}) => lib.createCurrency({ ...kpw, code, ...more }, null, by, feed({ [code]: 1 }));
    await expect(add("INR")).rejects.toMatchObject({ fields: { code: "INR cannot be added" } });
    await expect(add("ABC")).rejects.toMatchObject({ fields: { code: "Not a currency code in use" } });
    await expect(add("USD")).rejects.toMatchObject({ code: "EXISTS" });
    await expect(add("ERN", { image_path: "https://example.com/x.png" })).rejects.toMatchObject({ code: "VALIDATION" });
    const two = await Promise.allSettled([add("ERN"), add("ERN")]);
    expect(two.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(two.find((r) => r.status === "rejected")).toMatchObject({ reason: { code: "EXISTS" } });
  });
  it("an uploaded picture is stored as WebP under currencies/; edits keep, replace or drop it, and move the currency", async () => {
    const photo = await sharp({ create: { width: 2000, height: 900, channels: 3, background: "#786" } }).jpeg().toBuffer();
    await lib.createCurrency(kpw, photo, by, feed({ KPW: 2 }));
    const path1 = (await row("KPW"))!.imagePath;
    expect(path1).toMatch(/^\/media\/currencies\/[a-f0-9]{8}\/[a-f0-9]{32}\.webp$/);
    const { servePublicImage } = await import("@/lib/publicMedia");
    const res = await servePublicImage("currencies", path1.split("/").slice(3));
    expect(await sharp(Buffer.from(await res.arrayBuffer())).metadata()).toMatchObject({ format: "webp", width: 800 });
    expect((await servePublicImage("currencies", ["..", "kyc", "x.webp"])).status).toBe(404);

    const details = { name: kpw.name, symbol: kpw.symbol, flag: kpw.flag, countries: kpw.countries };
    await lib.updateCurrencyDetails("KPW", { ...details, name: "Won", position: 1 }, null, by);
    expect(await row("KPW")).toMatchObject({ name: "Won", imagePath: path1, sort: 0 });
    expect((await prisma.currency.findMany({ orderBy: { sort: "asc" } })).map((c) => c.sort)).toEqual([...sorts, 0].map((_, i) => i));
    await lib.updateCurrencyDetails("KPW", { ...details, image_path: "" }, null, by);
    expect((await row("KPW"))!.imagePath).toBe("");
    expect(await log("KPW")).toEqual(["currency.create", "currency.edit", "currency.edit"]);
  });
  it("delete: refused when an order uses it and for USD, otherwise logged and gone", async () => {
    await lib.createCurrency(kpw, null, by, feed({ KPW: 2 }));
    await prisma.order.create({
      data: {
        ref: REF, side: "BUY", status: "PLACED", fulfilment: "STORE_PICKUP", purpose: "HOLIDAY", mobile: "9800000001", grossInr: 100, serviceChargeInr: 0, gstTaxableValueInr: 0, gstInr: 0, tcsInr: 0, totalInr: 100, usdEquivalent: 1,
        quoteSnapshot: {}, settingsSnapshot: {}, flags: [], lines: { create: [{ currency: "KPW", forexAmount: 50, rate: 2, inrAmount: 100, position: 0 }] },
      },
    });
    expect((await lib.listAdminCurrencies()).find((c) => c.code === "KPW")).toMatchObject({ hasOrders: true, deletable: false });
    await expect(lib.deleteCurrency("KPW", by)).rejects.toMatchObject({ code: "IN_USE" });
    await expect(lib.deleteCurrency("USD", by)).rejects.toMatchObject({ code: "REQUIRED" });
    expect(await row("KPW")).not.toBeNull();
    await prisma.orderLine.deleteMany({ where: { order: { ref: REF } } });
    await lib.deleteCurrency("KPW", by);
    expect(await row("KPW")).toBeNull();
    expect(await log("KPW")).toEqual(["currency.create", "currency.delete"]);
    await expect(lib.deleteCurrency("KPW", by)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
  it("seeding again leaves every currency as it is, deleted ones included", async () => {
    await lib.createCurrency({ ...kpw, name: "Edited by staff" }, null, by, feed({ KPW: 2 }));
    const all = () => prisma.currency.findMany({ orderBy: { code: "asc" } });
    const before = await all();
    execFileSync("npx", ["tsx", "prisma/seed.ts"], { env: { ...process.env, DATABASE_URL: url, DIRECT_URL: url }, stdio: "pipe" });
    expect(await all()).toEqual(before);
  }, 60_000);
});
