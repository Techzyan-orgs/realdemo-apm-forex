import type { MetadataRoute } from "next";
import { PUBLIC_PAGES } from "@/config/publicPages";
import { currencyLinks, getPageRows } from "@/lib/currencyPages";
import { getSettings } from "@/lib/settings";
import { siteUrl } from "@/lib/siteUrl";

// staff add, rename and disable currencies at any time
export const dynamic = "force-dynamic";

/** lastModified only where the site knows it: pages with rates change when the rates do. */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const [rows, settings] = await Promise.all([getPageRows(), getSettings()]);
  const base = siteUrl();
  const changed = new Map(rows.map((r) => [r.code, r.updatedAt]));
  return [
    ...PUBLIC_PAGES.filter((p) => !p.noindex).map((p) => ({
      url: p.path === "/" ? base : `${base}${p.path}`,
      ...(p.rates && settings.ratesUpdatedAt ? { lastModified: settings.ratesUpdatedAt } : {}),
    })),
    ...Object.entries(currencyLinks(rows)).map(([code, path]) => ({ url: `${base}${path}`, lastModified: changed.get(code) })),
  ];
}
