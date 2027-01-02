import { existsSync, readFileSync } from "node:fs";
import sharp from "sharp";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { countryOptions } from "@/components/hero/CountryCombobox";
import { COMPLIANCE, DEFAULT_SETTINGS } from "@/config/compliance";
import { COUNTRIES } from "@/data/countries";
import { CURRENCY_META } from "@/data/currencies";
import { BUNDLED_IMAGES, countriesUsing, currencyName, currencySymbol, FLAGS, ISO_COUNTRIES } from "@/data/isoCurrencies";
import { feedRate, manualRef, needsManual, prepareCurrencyImage } from "@/lib/adminCurrencies";
import { currencyOptions, fillFromCountry, searchOptions } from "@/lib/currencyPicker";
import { currencyCreateSchema } from "@/lib/currencySchemas";
import { PricingError } from "@/lib/pricing";
import { buildQuote } from "@/lib/quoteService";

const rows = vi.hoisted(() => ({ rates: [] as { code: string; refRate: number; buyRate: number; sellRate: number; enabled: boolean }[] }));
vi.mock("@/lib/rates", async (real) => ({ ...(await real<typeof import("@/lib/rates")>()), getRateRows: async () => rows.rates }));
vi.mock("@/lib/settings", async (real) => ({ ...(await real<typeof import("@/lib/settings")>()), getSettings: async () => ({ ...DEFAULT_SETTINGS, buyMarginPercent: 1.5, sellMarginPercent: 1.5 }) }));

describe("country and currency data", () => {
  it("has every country once, real codes, and a flag file for each", () => {
    expect(ISO_COUNTRIES).toHaveLength(249);
    expect(new Set(ISO_COUNTRIES.map((c) => c.iso2)).size).toBe(249);
    for (const c of ISO_COUNTRIES) expect(c.currency, c.name).toMatch(/^[A-Z]{3}$/);
    for (const f of FLAGS) expect(readFileSync(`public/flags/${f.iso2.toLowerCase()}.svg`, "utf8"), f.name).toContain("<svg");
    for (const i of BUNDLED_IMAGES) expect(existsSync(`public${i.path}`), i.path).toBe(true);
  });
  it("covers the destination list and the seeded currencies, with their names and symbols", () => {
    const iso = new Map(ISO_COUNTRIES.map((c) => [c.iso2, c.name]));
    for (const c of COUNTRIES) expect(iso.get(c.iso2)).toBe(c.name);
    for (const m of CURRENCY_META) expect([currencyName(m.code), currencySymbol(m.code)]).toEqual([m.name, m.symbol]);
  });
  it("has a name and a short symbol for every currency", () => {
    for (const code of new Set(ISO_COUNTRIES.map((c) => c.currency))) {
      expect(currencyName(code), code).not.toBe(code);
      expect(currencySymbol(code).length, code).toBeLessThanOrEqual(8);
    }
  });
});

describe("picker", () => {
  const all = currencyOptions(["USD"]);
  const first = (q: string, n = 1) => searchOptions(all, q).slice(0, n).map((o) => o.label);
  it("finds by country, code and currency name", () => {
    expect(first("japan")).toEqual(["Japan · JPY · Japanese Yen"]);
    expect(first("jpy")).toEqual(["Japan · JPY · Japanese Yen"]);
    expect(first("yen")).toEqual(["Japan · JPY · Japanese Yen"]);
    expect(first("japanese yen")).toEqual(["Japan · JPY · Japanese Yen"]);
    expect(first("turkiye")[0]).toMatch(/^Türkiye/);
    expect(first("cote d'ivoire")[0]).toContain("XOF");
    expect(searchOptions(all, "zzzz")).toEqual([]);
  });
  it("an exact match comes first", () => {
    expect(first("us")[0]).toMatch(/^United States/);
    expect(first("oman")[0]).toMatch(/^Oman /);
  });
  it("any eurozone country gives all of them, with the EU flag", () => {
    const de = fillFromCountry("DE");
    expect(de).toMatchObject({ code: "EUR", name: "Euro", symbol: "€", flag: "EU" });
    expect(fillFromCountry("FR")).toEqual(de);
    expect(de.countries).toEqual(expect.arrayContaining(["DE", "FR", "IT", "ES", "HR", "BG", "XK"]));
  });
  it("USD gets the US flag, others the picked country", () => {
    expect(fillFromCountry("EC")).toMatchObject({ code: "USD", flag: "US" });
    expect(fillFromCountry("PH")).toMatchObject({ code: "PHP", name: "Philippine Peso", symbol: "₱", flag: "PH", countries: ["PH"] });
    expect(fillFromCountry("LI")).toMatchObject({ code: "CHF", flag: "LI" });
  });
  it("INR and currencies already there cannot be picked", () => {
    const blocked = (q: string) => searchOptions(all, q)[0].blocked;
    expect(blocked("india")).toBe("Home currency");
    expect(blocked("united states")).toBe("Already in the list");
    expect(blocked("japan")).toBeUndefined();
  });
});

describe("rates of a new currency", () => {
  const provider = (rates: Record<string, number> | null) => ({ name: "test", fetchInrPerUnit: async () => (rates ? rates : Promise.reject(new Error("down"))) });
  it("in the feed: the feed rate with the global margins", async () => {
    expect(await feedRate("PHP", provider({ PHP: 1.5 }))).toEqual({ status: "available", refRate: 1.5, buyRate: 1.4775, sellRate: 1.5225 });
  });
  it("not in the feed, or feed down: manual, and the two are told apart", async () => {
    const missing = await feedRate("KPW", provider({}));
    const down = await feedRate("KPW", provider(null));
    expect([missing.status, down.status]).toEqual(["missing", "unreachable"]);
    expect(needsManual("KPW", missing)).toContain("has no KPW");
    expect(needsManual("KPW", down)).toContain("cannot be reached");
    expect(manualRef(missing, 0.08, 0.1)).toBe(0.09);
  });
  it("too little per unit for 4 decimals: manual, with the feed rate as reference", async () => {
    const feed = await feedRate("LBP", provider({ LBP: 0.00095 }));
    expect(feed.status).toBe("too_small");
    expect(manualRef(feed, 0.0009, 0.0011)).toBe(0.00095);
    for (const m of CURRENCY_META) expect((await feedRate(m.code, provider({ [m.code]: m.fallbackRefRate }))).status, m.code).toBe("available");
  });
  it("the form data is checked", () => {
    const ok = { code: "php", name: "Philippine Peso", symbol: "₱", flag: "PH", countries: ["PH"], manual_override: false };
    expect(currencyCreateSchema.parse(ok).code).toBe("PHP");
    for (const bad of [{ code: "PH" }, { countries: [] }, { countries: ["ZZ"] }, { flag: "../x" }, { name: "" }, { buy_rate: 0 }, { buy_rate: 1.23456 }, { position: 0 }])
      expect(currencyCreateSchema.safeParse({ ...ok, ...bad }).success, JSON.stringify(bad)).toBe(false);
  });
});

describe("quotes", () => {
  beforeEach(() => {
    rows.rates = [
      { code: "USD", refRate: 90, buyRate: 88, sellRate: 92, enabled: true },
      { code: "PHP", refRate: 1.5, buyRate: 1.4, sellRate: 1.6, enabled: true },
    ];
  });
  const quote = (currency: string) => buildQuote({ side: "BUY", purpose: "LEISURE", lines: [{ currency, forex_amount: 1000 }] });
  it("an enabled added currency is quoted; a disabled or deleted one is refused (orders use the same quote)", async () => {
    expect((await quote("PHP")).quote.grossInr).toBe(1600);
    rows.rates[1].enabled = false;
    await expect(quote("PHP")).rejects.toThrow("We do not offer PHP at the moment");
    await expect(quote("PHP")).rejects.toBeInstanceOf(PricingError);
    rows.rates.pop();
    await expect(quote("PHP")).rejects.toThrow("We do not offer PHP");
  });
  it("with USD disabled the others still work", async () => {
    rows.rates[0].enabled = false;
    expect((await quote("PHP")).quote.usdEquivalent).toBeCloseTo(16.67, 2);
    await expect(quote("USD")).rejects.toThrow("We do not offer USD");
  });
});

describe("country list of the order box", () => {
  const list = [
    { code: "USD", name: "US Dollar", countries: [{ iso2: "US", name: "United States" }, { iso2: "PA", name: "Panama" }] },
    { code: "PAB", name: "Panamanian Balboa", countries: [{ iso2: "PA", name: "Panama" }] },
    { code: "NPR", name: "Nepalese Rupee", countries: [{ iso2: "NP", name: "Nepal" }] },
  ];
  it("keeps both currencies of a country, and never offers Nepal as a destination", () => {
    expect(countryOptions(list, "BUY").map((o) => `${o.iso2}-${o.currency}`)).toEqual(["PA-PAB", "PA-USD", "US-USD"]);
    expect(countryOptions(list, "SELL").map((o) => o.iso2)).toContain("NP");
  });
  it("every seeded currency keeps its countries when buying", () => {
    for (const m of CURRENCY_META) expect(countriesUsing(m.code).length, m.code).toBeGreaterThan(0);
    const seeded = CURRENCY_META.map((m) => ({ code: m.code, name: m.name, countries: COUNTRIES.filter((c) => c.currency === m.code) }));
    expect(countryOptions(seeded, "BUY")).toHaveLength(COUNTRIES.filter((c) => CURRENCY_META.some((m) => m.code === c.currency)).length);
  });
});

describe("banknote image", () => {
  const u = COMPLIANCE.uploads;
  /** like a note: fine curved lines, small print, soft shading */
  const note = (w: number, h: number) => {
    const lines = Array.from({ length: 60 }, (_, i) => `<path d="M0 ${i * 14} Q ${w / 4} ${i * 14 - 60} ${w / 2} ${i * 14} T ${w} ${i * 14}" fill="none" stroke="#2f6b4f" stroke-width="1.5"/>`).join("");
    return sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><defs><linearGradient id="g"><stop stop-color="#dfe8d2"/><stop offset="1" stop-color="#c9b48a"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#g)"/>${lines}<text x="60" y="160" font-size="90" font-family="Arial" fill="#1b2e24">1000 PISO</text><text x="60" y="${h - 60}" font-size="26" font-family="Arial" fill="#401818">REPUBLIKA NG PILIPINAS AB 123456</text></svg>`));
  };
  const check = async (buf: Buffer) => {
    const r = await prepareCurrencyImage(buf);
    if (!r.ok) throw new Error(r.message);
    return { webp: r.webp, meta: await sharp(r.webp).metadata() };
  };
  it("JPG, PNG and WEBP all come out as WebP with a longer side of at most 800", async () => {
    for (const buf of [await note(2400, 1100).jpeg({ quality: 95 }).toBuffer(), await note(1600, 1600).png().toBuffer(), await note(900, 1800).webp().toBuffer()]) {
      const { meta, webp } = await check(buf);
      expect(meta.format).toBe("webp");
      expect(Math.max(meta.width!, meta.height!)).toBe(u.currencyImageEdge);
      expect(webp.length).toBeLessThan(300 * 1024);
    }
  });
  it("a small image is not enlarged; a phone photo is turned upright and loses its metadata", async () => {
    expect((await check(await note(500, 250).png().toBuffer())).meta).toMatchObject({ width: 500, height: 250 });
    const { meta } = await check(await note(1600, 800).jpeg().withMetadata({ orientation: 6 }).toBuffer());
    expect(meta).toMatchObject({ width: 400, height: 800 });
    expect(meta.exif).toBeUndefined();
  });
  it("lines and print stay clean: brightness over 42 dB against the same picture uncompressed", async () => {
    const src = await note(2400, 1100).png().toBuffer();
    const { webp, meta } = await check(src);
    expect(meta.width).toBe(800);
    const raw = (b: Buffer) => sharp(b).removeAlpha().grayscale().raw().toBuffer();
    const [a, b] = await Promise.all([raw(await sharp(src).resize({ width: 800 }).png().toBuffer()), raw(webp)]);
    expect(a.length).toBe(b.length);
    const mse = a.reduce((sum, x, i) => sum + (x - b[i]) ** 2, 0) / a.length;
    expect(10 * Math.log10(255 ** 2 / mse)).toBeGreaterThan(42);
  });
  it("refuses other files by content, too large, too small and broken ones", async () => {
    const no = async (b: Buffer) => ((await prepareCurrencyImage(b)) as { message: string }).message;
    expect(await no(Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>"))).toContain("Only JPG, PNG or WEBP");
    expect(await no(Buffer.from("%PDF-1.7 not a picture"))).toContain("Only JPG, PNG or WEBP");
    expect(await no(Buffer.alloc(u.currencyMaxBytes + 1))).toContain("larger than 4 MB");
    expect(await no(await note(120, 60).png().toBuffer())).toContain("too small");
    expect(await no(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(500)]))).toContain("could not be read");
  });
});
