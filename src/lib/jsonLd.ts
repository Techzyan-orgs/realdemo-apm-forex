/**
 * Facts about the business and its pages for search engines (schema.org). Only what the pages themselves show.
 * No ratings or reviews: Google does not allow them for a business's own reviews on its own site.
 */
import { parseStoreHours } from "@/components/admin/livePolling";
import { SHARE_IMAGE } from "@/lib/pageMeta";
import { SITE, SUPPORT_PHONES } from "@/lib/site";
import { siteUrl } from "@/lib/siteUrl";

/** Safe inside a <script> tag, whatever staff typed as a currency name. */
export const jsonLdText = (data: unknown) =>
  JSON.stringify(data).replace(/[<>&\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const clock = (min: number) => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
/** "Mon-Fri 10:00-19:00, Sat 10:00-14:00", read as for the dashboard. null if any part cannot be read. */
export function openingHours(text: string) {
  return (
    parseStoreHours(text)?.map(({ days, from, to }) => ({
      "@type": "OpeningHoursSpecification",
      dayOfWeek: days.map((d) => DAYS[d]),
      opens: clock(from),
      closes: to === 1440 ? "23:59" : clock(to), // how Google wants the end of the day
    })) ?? null
  );
}

/** "..., Kolkata, West Bengal 700079" */
export function postalAddress(address: string) {
  const m = /^(.+), ([^,]+), ([^,\d]+) (\d{6})$/.exec(address.trim());
  return m
    ? { "@type": "PostalAddress", streetAddress: m[1], addressLocality: m[2], addressRegion: m[3], postalCode: m[4], addressCountry: "IN" }
    : { "@type": "PostalAddress", streetAddress: address, addressCountry: "IN" };
}

const businessId = () => `${siteUrl()}/#business`;

/** `store`: the shop in the store locator. */
export function businessJsonLd(store?: { lat: number; lng: number }) {
  const hours = openingHours(SITE.hours);
  return {
    "@context": "https://schema.org",
    "@type": "FinancialService",
    "@id": businessId(),
    name: SITE.name,
    legalName: SITE.legalName,
    description: SITE.tagline,
    url: siteUrl(),
    logo: `${siteUrl()}/apple-icon.png`,
    image: `${siteUrl()}${SHARE_IMAGE.url}`,
    telephone: SUPPORT_PHONES,
    email: SITE.email,
    address: postalAddress(SITE.address),
    hasMap: SITE.mapsUrl,
    ...(store ? { geo: { "@type": "GeoCoordinates", latitude: store.lat, longitude: store.lng } } : {}),
    ...(hours ? { openingHoursSpecification: hours } : {}),
  };
}

export const websiteJsonLd = () => ({
  "@context": "https://schema.org",
  "@type": "WebSite",
  "@id": `${siteUrl()}/#website`,
  name: SITE.name,
  url: siteUrl(),
  inLanguage: "en-IN",
  publisher: { "@id": businessId() },
});

export type Crumb = { name: string; path: string };
/** The trail after the home page, ending with the page itself. */
export const breadcrumbJsonLd = (trail: Crumb[]) => ({
  "@context": "https://schema.org",
  "@type": "BreadcrumbList",
  itemListElement: [{ name: "Home", path: "" }, ...trail].map((c, i) => ({ "@type": "ListItem", position: i + 1, name: c.name, item: `${siteUrl()}${c.path}` })),
});

export const faqJsonLd = (items: { q: string; a: string }[]) => ({
  "@context": "https://schema.org",
  "@type": "FAQPage",
  mainEntity: items.map((i) => ({ "@type": "Question", name: i.q, acceptedAnswer: { "@type": "Answer", text: i.a } })),
});
