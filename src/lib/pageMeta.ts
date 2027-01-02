import type { Metadata } from "next";
import { SITE } from "@/lib/site";

/** 1200x630, made by scripts/build-share-image.ts */
export const SHARE_IMAGE = { url: "/share.png", width: 1200, height: 630, alt: "APB Forex: buy and sell foreign currency in Kolkata" };

/** Title, description, canonical address and the preview shown when a link is shared. Next.js does not merge these by parts, so each page gets all of them. */
export function pageMeta({ title, description, path, fullTitle = false }: { title: string; description: string; path: string; /** the title already names the site */ fullTitle?: boolean }): Metadata {
  const shared = fullTitle ? title : `${title} | ${SITE.name}`;
  return {
    title: fullTitle ? { absolute: title } : title,
    description,
    alternates: { canonical: path },
    openGraph: { type: "website", siteName: SITE.name, locale: "en_IN", url: path, title: shared, description, images: [SHARE_IMAGE] },
    twitter: { card: "summary_large_image", title: shared, description, images: [SHARE_IMAGE] },
  };
}
