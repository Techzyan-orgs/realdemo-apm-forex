/** What search engines may visit, and the redirect from the old address. next.config.ts loads this: relative imports only. */
import type { MetadataRoute } from "next";
import { CURRENCY_PAGE, PUBLIC_PAGES } from "../config/publicPages";
import { cleanSiteUrl } from "./siteUrl";

type Env = Record<string, string | undefined>;

/** The address before www.apbforex.com. It still serves the same site. */
export const OLD_HOST = "realdemo-apm-forex.vercel.app";

export const isPreview = (env: Env) => env.VERCEL_ENV === "preview";

/**
 * Public pages of the old address move for good to the same path on the configured one. Orders, checkout, admin and
 * the API stay: customers and staff have links and sessions there. So do page changes inside an open tab (they carry
 * an `rsc` header), or a customer who started an order there would lose it on the next click.
 * Nothing while the setting still names the old address (that would be a loop), on previews and locally.
 */
export function oldHostRedirects(env: Env) {
  const site = cleanSiteUrl(env.NEXT_PUBLIC_SITE_URL);
  if (isPreview(env) || !URL.canParse(site)) return [];
  const { protocol, hostname } = new URL(site);
  if (protocol !== "https:" || hostname === OLD_HOST || hostname === "localhost") return [];
  return [...PUBLIC_PAGES.map((p) => p.path), CURRENCY_PAGE].map((path) => ({
    source: path,
    has: [{ type: "host" as const, value: OLD_HOST }],
    missing: [{ type: "header" as const, key: "rsc" }],
    destination: `${site}${path}`,
    permanent: true,
  }));
}

/**
 * /order is left open on purpose. Its pages say noindex, and a search engine must be able to fetch a page to read
 * that. Blocked here, a link that leaked somewhere could still be listed by its bare address, and that address holds
 * the key to the order. The others are only saved a visit: nothing in their addresses is secret.
 * A preview sends noindex for everything (next.config.ts), so it blocks nothing and names no sitemap.
 */
export function robotsRules(env: Env, site: string): MetadataRoute.Robots {
  if (isPreview(env)) return { rules: [{ userAgent: "*", allow: "/" }] };
  return { rules: [{ userAgent: "*", allow: "/", disallow: ["/admin", "/checkout", "/api"] }], sitemap: `${site}/sitemap.xml` };
}

/** The code from Google Search Console. Also takes the whole <meta> tag, which is what Google offers to copy. */
export function googleVerification(raw: string | undefined): string | undefined {
  const v = raw?.trim() ?? "";
  return (/content=["']([^"']+)["']/i.exec(v)?.[1] ?? v).trim() || undefined;
}
