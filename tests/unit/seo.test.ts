import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PUBLIC_PAGES } from "@/config/publicPages";
import { CURRENCY_META } from "@/data/currencies";
import { countriesUsing } from "@/data/isoCurrencies";
import { currencyLinks, currencySlugs, exampleAmounts, findCurrencyPage, places, roughly, slugify, type PageRow } from "@/lib/currencyPages";
import { breadcrumbJsonLd, businessJsonLd, jsonLdText, openingHours, postalAddress } from "@/lib/jsonLd";
import { isLive } from "@/lib/liveServer";
import { pageMeta } from "@/lib/pageMeta";
import { MAX_LINE_AMOUNT } from "@/lib/pricing";
import { quoteLineSchema } from "@/lib/schemas";
import { googleVerification, OLD_HOST, oldHostRedirects, robotsRules } from "@/lib/searchRules";
import { SITE } from "@/lib/site";
import { cleanSiteUrl, configuredSiteUrl, siteUrl } from "@/lib/siteUrl";

const db = vi.hoisted(() => ({ rows: [] as unknown[], ratesUpdatedAt: null as string | null }));
vi.mock("@/lib/db", () => ({ prisma: { currency: { findMany: async () => db.rows } } }));
vi.mock("@/lib/settings", () => ({ getSettings: async () => ({ ratesUpdatedAt: db.ratesUpdatedAt }) }));

const row = (code: string, name: string, o: Partial<PageRow> = {}): PageRow => ({
  code, name, countries: countriesUsing(code), enabled: true, createdAt: new Date("2026-12-01"), updatedAt: new Date("2027-01-02"), ...o,
});
const seeded = CURRENCY_META.map((c) => row(c.code, c.name));
const LIVE = { VERCEL_ENV: "production", NEXT_PUBLIC_SITE_URL: "https://www.apbforex.com/" };

beforeEach(() => {
  vi.unstubAllEnvs();
  db.rows = seeded;
  db.ratesUpdatedAt = null;
});

describe("site address", () => {
  it.each(["https://www.apbforex.com", "https://www.apbforex.com/", " https://www.apbforex.com// \n"])("%j has no slash or space at the end", (v) => {
    expect(cleanSiteUrl(v)).toBe("https://www.apbforex.com");
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", v);
    expect(`${siteUrl()}/sitemap.xml`).toBe("https://www.apbforex.com/sitemap.xml");
  });
  it("falls back to localhost, or to nothing where the caller has its own fallback", () => {
    for (const v of ["", "  "]) {
      vi.stubEnv("NEXT_PUBLIC_SITE_URL", v);
      expect([siteUrl(), configuredSiteUrl()]).toEqual(["http://localhost:3000", ""]);
    }
  });
  it("does not change what counts as a live server", () => {
    for (const slash of ["", "/"]) {
      expect(isLive({ NODE_ENV: "production", NEXT_PUBLIC_SITE_URL: `https://www.apbforex.com${slash}` })).toBe(true);
      expect(isLive({ NODE_ENV: "production", NEXT_PUBLIC_SITE_URL: `http://localhost:3000${slash}` })).toBe(false);
    }
  });
  it("is read from the setting only in the helper, the live check and the search rules", () => {
    const files = (readdirSync("src", { recursive: true }) as string[]).filter((f) => /\.tsx?$/.test(f));
    const readers = files.filter((f) => readFileSync(path.join("src", f), "utf8").includes("env.NEXT_PUBLIC_SITE_URL"));
    expect(readers.sort()).toEqual(["lib/liveServer.ts", "lib/searchRules.ts", "lib/siteUrl.ts"]);
  });
});

describe("robots.txt", () => {
  it("keeps admin, checkout and api out, and leaves order links open so that their noindex can be read", () => {
    const r = robotsRules(LIVE, "https://www.apbforex.com");
    expect(r.sitemap).toBe("https://www.apbforex.com/sitemap.xml");
    expect(r.rules).toEqual([{ userAgent: "*", allow: "/", disallow: ["/admin", "/checkout", "/api"] }]);
    for (const p of ["page.tsx", "kyc/page.tsx", "pay/page.tsx"]) expect(readFileSync(`src/app/(site)/order/[ref]/${p}`, "utf8")).toContain("robots: { index: false, follow: false }");
  });
  it("blocks nothing on a preview, which sends noindex, and names no sitemap", () => {
    expect(robotsRules({ VERCEL_ENV: "preview" }, "https://x.example")).toEqual({ rules: [{ userAgent: "*", allow: "/" }] });
  });
});

describe("old address", () => {
  it("moves public pages for good to the same path, from that host only", () => {
    const r = oldHostRedirects(LIVE);
    expect(r.map((x) => x.source)).toEqual(["/", "/buy-forex", "/sell-forex", "/about", "/terms", "/privacy", "/grievance", "/credits", "/buy-forex/:slug"]);
    for (const x of r) {
      expect(x).toMatchObject({ permanent: true, has: [{ type: "host", value: OLD_HOST }], destination: `https://www.apbforex.com${x.source}` });
      expect(x.source).not.toMatch(/^\/(order|checkout|admin|api|media|_next)|\*/);
    }
  });
  it.each([
    ["the setting still names it", { ...LIVE, NEXT_PUBLIC_SITE_URL: `https://${OLD_HOST}/` }],
    ["the setting names it in capitals", { ...LIVE, NEXT_PUBLIC_SITE_URL: `https://${OLD_HOST.toUpperCase()}` }],
    ["a preview", { ...LIVE, VERCEL_ENV: "preview" }],
    ["localhost", { NEXT_PUBLIC_SITE_URL: "http://localhost:3000" }],
    ["no setting", {}],
    ["a setting that is no address", { NEXT_PUBLIC_SITE_URL: "www.apbforex.com" }],
  ])("nothing when: %s", (_, env) => expect(oldHostRedirects(env)).toEqual([]));
});

describe("public pages", () => {
  it("lists every page that is not private", () => {
    const root = "src/app/(site)";
    const pages = (readdirSync(root, { recursive: true }) as string[])
      .filter((f) => /(^|\/)page\.tsx$/.test(f))
      .map((f) => `/${f.replace(/\/?page\.tsx$/, "")}`)
      .filter((p) => !/^\/(order|checkout|dev)\//.test(p));
    expect(pages.sort()).toEqual([...PUBLIC_PAGES.map((p) => p.path), "/buy-forex/[currency]"].sort());
  });
  it("gives each page its own address and a full preview", () => {
    const m = pageMeta({ title: "About", description: "d", path: "/about" });
    expect(m).toMatchObject({ alternates: { canonical: "/about" }, openGraph: { url: "/about", title: "About | APB Forex", description: "d" }, twitter: { card: "summary_large_image" } });
  });
  it("has a share image of the right size", async () => expect(await sharp("public/share.png").metadata()).toMatchObject({ width: 1200, height: 630 }));
  it("takes the Search Console code, the whole tag, or nothing", () => {
    expect(googleVerification(" abc_123 ")).toBe("abc_123");
    expect(googleVerification('<meta name="google-site-verification" content="abc_123" />')).toBe("abc_123");
    for (const v of [undefined, "", "  "]) expect(googleVerification(v)).toBeUndefined();
  });
});

describe("currency pages", () => {
  it("makes addresses from names", () => {
    expect(["US Dollar", "São Tomé Dobra", "  Won (new) ", "元"].map(slugify)).toEqual(["us-dollar", "sao-tome-dobra", "won-new", ""]);
  });
  it("gives every seeded currency its own page", () => {
    const links = currencyLinks(seeded);
    expect(links.USD).toBe("/buy-forex/us-dollar");
    expect(new Set(Object.values(links)).size).toBe(CURRENCY_META.length);
  });
  it("adds the code to the newer of two with the same name, in any order of the rows", () => {
    const rows = [row("AUD", "Dollar", { createdAt: new Date("2027-01-01") }), row("USD", "Dollar"), row("JPY", "元")];
    for (const r of [rows, [...rows].reverse()]) expect(Object.fromEntries(currencySlugs(r))).toEqual({ USD: "dollar", AUD: "dollar-aud", JPY: "jpy" });
  });
  it("does not let a name take the code of another currency", () => {
    expect(Object.fromEntries(currencySlugs([row("EUR", "USD"), row("USD", "US Dollar")]))).toEqual({ EUR: "usd-eur", USD: "us-dollar" });
  });
  it("has no page for a disabled, a deleted or an unknown currency, nor for one of Nepal or Bhutan only", () => {
    const rows = [row("USD", "US Dollar"), row("EUR", "Euro", { enabled: false }), row("NPR", "Nepalese Rupee"), row("BTN", "Ngultrum")];
    for (const s of ["euro", "eur", "nepalese-rupee", "npr", "ngultrum", "british-pound", ""]) expect(findCurrencyPage(rows, s), s).toBeNull();
    expect(Object.keys(currencyLinks(rows))).toEqual(["USD"]);
  });
  it("leads the code, capitals and the usual name after a rename to the page", () => {
    const rows = [row("USD", "American Dollar")];
    for (const s of ["american-dollar", "American-Dollar", "usd", "USD", "us-dollar"]) expect(findCurrencyPage(rows, s), s).toEqual({ code: "USD", slug: "american-dollar" });
  });
  it("keeps the other's address when a disabled one of the same name comes back", () => {
    const off = row("AUD", "Dollar", { enabled: false });
    const usd = row("USD", "Dollar", { createdAt: new Date("2027-01-01") });
    expect(currencyLinks([off, usd]).USD).toBe(currencyLinks([{ ...off, enabled: true }, usd]).USD);
  });
  it("picks round example amounts and rounds limits down", () => {
    for (const rate of [0.0034, 0.58, 24, 90, 289]) {
      const a = exampleAmounts(rate);
      expect(a.length).toBeGreaterThan(1);
      for (const n of a) expect(String(n)).toMatch(/^[125]0*$/);
    }
    expect([roughly(2597.6), roughly(12.987), roughly(200), roughly(0)]).toEqual([2590, 12.9, 200, 0]);
  });
});

describe("example amounts and countries on a currency page", () => {
  it("never shows an amount that an order line does not take", () => {
    // dong, rupiah, Lebanese pound, rial and worse
    for (const rate of [0.0037, 0.0058, 0.00106, 0.00006, 0.000001, 0.58, 95, 310]) {
      const a = exampleAmounts(rate);
      expect(a.length, String(rate)).toBeGreaterThanOrEqual(3);
      expect(a).toEqual([...a].sort((x, y) => x - y));
      for (const n of a) expect(quoteLineSchema.safeParse({ currency: "XXX", forex_amount: n }).success, `${n}`).toBe(true);
    }
    expect(quoteLineSchema.safeParse({ currency: "XXX", forex_amount: MAX_LINE_AMOUNT + 1 }).success).toBe(false);
    expect(exampleAmounts(0.00106)).toEqual([2_000_000, 5_000_000, 10_000_000]);
  });
  it("names up to four countries and never says 1 more countries", () => {
    const n = ["Australia", "Kiribati", "Nauru", "Tuvalu", "Fiji"];
    expect([1, 2, 3, 4, 5].map((k) => places(n.slice(0, k)))).toEqual([
      "Australia", "Australia and Kiribati", "Australia, Kiribati and Nauru", "Australia, Kiribati, Nauru and Tuvalu", "Australia, Kiribati, Nauru and 2 more countries",
    ]);
  });
});

describe("sitemap", () => {
  const read = async () => (await import("@/app/sitemap")).default();
  it("has full addresses, the enabled currencies only, and dates only where they are known", async () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://www.apbforex.com/");
    db.rows = [row("USD", "US Dollar"), row("EUR", "Euro", { enabled: false })];
    db.ratesUpdatedAt = "2027-01-02T05:00:00.000Z";
    const map = await read();
    expect(map.map((m) => m.url.replace("https://www.apbforex.com", ""))).toEqual(["", "/buy-forex", "/sell-forex", "/about", "/terms", "/privacy", "/grievance", "/buy-forex/us-dollar"]);
    expect(map.filter((m) => m.lastModified).map((m) => m.url.split("/").pop())).toEqual(["buy-forex", "sell-forex", "us-dollar"]);
  });
});

describe("structured data", () => {
  it("cannot end its script tag early, and stays the same data", () => {
    const data = { name: "</script><script>alert(1)</script>&\u2028" };
    expect(jsonLdText(data)).not.toMatch(/[<>&\u2028]/);
    expect(JSON.parse(jsonLdText(data))).toEqual(data);
  });
  it("reads real opening hours only", () => {
    expect(openingHours("Mon-Sun 09:00-23:00")).toMatchObject([{ opens: "09:00", closes: "23:00", dayOfWeek: { length: 7 } }]);
    expect(openingHours("Sat-Mon 10:00-19:00")?.[0].dayOfWeek).toEqual(["Saturday", "Sunday", "Monday"]);
    for (const v of ["Mon-Sat 10:00-19:00 (placeholder)", "", "by appointment", "10am to 7pm", "Mon-Sat 10:00-19:00, Sun closed", "Mon-Sat 10:00-29:00", "Abc-Def 10:00-19:00"]) expect(openingHours(v), v).toBeNull();
    expect(openingHours("Mon-Fri 9:30-19:00, Sat 10:00-24:00")).toMatchObject([{ opens: "09:30", closes: "19:00", dayOfWeek: { length: 5 } }, { opens: "10:00", closes: "23:59", dayOfWeek: ["Saturday"] }]);
  });
  it("describes the business with the facts of the site, without ratings", () => {
    const store = { lat: 22.6, lng: 88.4 };
    const b = businessJsonLd(store);
    expect(b).toMatchObject({ "@type": "FinancialService", legalName: SITE.legalName, address: { postalCode: "700079", addressLocality: "Kolkata", addressRegion: "West Bengal" } });
    expect(b).not.toHaveProperty("openingHoursSpecification"); // none set
    expect(JSON.stringify(b)).not.toMatch(/rating|review/i);
    expect(postalAddress("Somewhere")).toMatchObject({ streetAddress: "Somewhere" });
  });
  it("numbers the trail from the home page", () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://www.apbforex.com/");
    expect(breadcrumbJsonLd([{ name: "Buy forex", path: "/buy-forex" }]).itemListElement.map((i) => [i.position, i.item])).toEqual([[1, "https://www.apbforex.com"], [2, "https://www.apbforex.com/buy-forex"]]);
  });
  it("finds the picture files it names", () => expect(existsSync("src/app/apple-icon.png")).toBe(true));
});
