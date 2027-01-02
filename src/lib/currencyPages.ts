/**
 * One page per currency: /buy-forex/us-dollar. The address comes from the name staff gave the currency, so no column
 * is needed. Only currencies that are enabled and can be bought for travel have a page (ELIG-2: not NPR).
 */
import { currencyName } from "@/data/isoCurrencies";
import { isDestinationAllowed } from "@/data/countries";
import { prisma } from "@/lib/db";
import { MAX_LINE_AMOUNT } from "@/lib/pricing";

type Country = { iso2: string; name: string };
export type PageRow = { code: string; name: string; countries: Country[]; enabled: boolean; createdAt: Date; updatedAt: Date };

export const slugify = (name: string) =>
  name.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

/**
 * Code to slug, for all rows: a disabled currency keeps its address, so enabling it changes no other page.
 * With the same name twice, the currency that was there first keeps the plain address and the other gets its code added.
 */
export function currencySlugs(rows: Pick<PageRow, "code" | "name" | "createdAt">[]): Map<string, string> {
  const codes = new Set(rows.map((r) => r.code.toLowerCase()));
  const taken = new Set<string>();
  const out = new Map<string, string>();
  for (const { code, name } of [...rows].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.code.localeCompare(b.code))) {
    const own = code.toLowerCase();
    const plain = slugify(name);
    const free = (s: string) => !!s && !taken.has(s) && (s === own || !codes.has(s));
    const slug = [plain, plain && `${plain}-${own}`].find(free) ?? own;
    taken.add(slug);
    out.set(code, slug);
  }
  return out;
}

/** first in the list where several countries share a currency: "France, Germany" says more than "Andorra, Austria" */
const WELL_KNOWN = ["US", "FR", "DE", "IT", "ES", "AU", "CH", "NZ", "GB", "DK", "NO", "ZA"];
const place = (iso2: string) => (WELL_KNOWN.includes(iso2) ? WELL_KNOWN.indexOf(iso2) : WELL_KNOWN.length);
export const travelCountries = (c: Pick<PageRow, "countries">) => c.countries.filter((k) => isDestinationAllowed(k.iso2)).sort((a, b) => place(a.iso2) - place(b.iso2));
/** "France, Germany, Italy and 27 more countries"; up to four are all named */
export const places = (names: string[]) => (names.length > 4 ? `${names.slice(0, 3).join(", ")} and ${names.length - 3} more countries` : new Intl.ListFormat("en-GB").format(names));
export const hasPage = (c: Pick<PageRow, "countries" | "enabled">) => c.enabled && travelCountries(c).length > 0;
export const currencyPath = (slug: string) => `/buy-forex/${slug}`;

/**
 * The currency of an address. Also the code (/buy-forex/usd) and the currency's usual name, which still lead to the
 * page after staff have renamed it: `slug` then differs from the one asked for, and the page redirects.
 */
export function findCurrencyPage(rows: PageRow[], asked: string): { code: string; slug: string } | null {
  const slugs = currencySlugs(rows);
  const s = asked.toLowerCase();
  const row =
    rows.find((r) => slugs.get(r.code) === s) ??
    rows.find((r) => r.code.toLowerCase() === s || `${slugify(r.name)}-${r.code.toLowerCase()}` === s) ??
    rows.find((r) => hasPage(r) && slugify(currencyName(r.code)) === s);
  return row && hasPage(row) ? { code: row.code, slug: slugs.get(row.code)! } : null;
}

export async function getPageRows(): Promise<PageRow[]> {
  const rows = await prisma.currency.findMany({ select: { code: true, name: true, countries: true, enabled: true, createdAt: true, updatedAt: true } });
  return rows.map((r) => ({ ...r, countries: r.countries as unknown as Country[] }));
}

/** Code to address, for the currencies that have a page. */
export function currencyLinks(rows: PageRow[]): Record<string, string> {
  const slugs = currencySlugs(rows);
  return Object.fromEntries(rows.filter(hasPage).map((r) => [r.code, currencyPath(slugs.get(r.code)!)]));
}

/* ------------------------------------------------------------------ figures on the page */

/** 1, 2 or 5 and zeros, nearest to n */
const handy = (n: number) => {
  const p = 10 ** Math.floor(Math.log10(n));
  return [1, 2, 5, 10].map((k) => k * p).reduce((a, b) => (Math.abs(Math.log(b / n)) < Math.abs(Math.log(a / n)) ? b : a));
};
/**
 * Round amounts worth very roughly 10,000 to 1,00,000 rupees, so that the examples suit yen and dinar alike. None is
 * more than an order line takes: where that leaves fewer than three, as with the Lebanese pound, the largest ones an order does take.
 */
export function exampleAmounts(rate: number): number[] {
  const usual = [10_000, 25_000, 50_000, 100_000].map((inr) => handy(inr / rate)).filter((n) => n >= 1);
  const amounts = new Set(usual.filter((n) => n <= MAX_LINE_AMOUNT));
  if (amounts.size < usual.length) for (const part of [1, 2, 5]) if (amounts.size < 3) amounts.add(MAX_LINE_AMOUNT / part);
  return [...amounts].sort((a, b) => a - b);
}

/** Rounded down to three figures, for "about EUR 2,590": a limit must not look higher than it is. */
export const roughly = (n: number) => {
  if (!(n > 0)) return 0;
  const p = 10 ** (Math.floor(Math.log10(n)) - 2);
  return Number((Math.floor(n / p + 1e-9) * p).toPrecision(3));
};
