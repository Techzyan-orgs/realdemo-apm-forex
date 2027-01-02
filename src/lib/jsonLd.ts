/**
 * Facts about the business and its pages for search engines (schema.org). Only what the pages themselves show.
 * No ratings or reviews: Google does not allow them for a business's own reviews on its own site.
 */
import { SHARE_IMAGE } from "@/lib/pageMeta";
import { SITE, SUPPORT_PHONES } from "@/lib/site";
import { siteUrl } from "@/lib/siteUrl";

/** Safe inside a <script> tag, whatever staff typed as a currency name. */
export const jsonLdText = (data: unknown) =>
  JSON.stringify(data).replace(/[<>&\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);

const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
/** "Mon-Sun 09:00-23:00". Anything else, such as a "(placeholder)", gives nothing. */
export function openingHours(text: string) {
  const m = /^([a-z]{3})(?:\s*-\s*([a-z]{3}))?\s+(\d{2}:\d{2})\s*-\s*(\d{2}:\d{2})$/i.exec(text.trim());
  if (!m) return null;
  const day = (s: string) => DAYS.findIndex((d) => d.slice(0, 3).toLowerCase() === s.toLowerCase());
  const [from, to] = [day(m[1]), day(m[2] ?? m[1])];
  if (from < 0 || to < 0) return null;
  const count = ((to - from + 7) % 7) + 1;
  return { "@type": "OpeningHoursSpecification", dayOfWeek: Array.from({ length: count }, (_, i) => DAYS[(from + i) % 7]), opens: m[3], closes: m[4] };
}

/** "..., Kolkata, West Bengal 700079" */
export function postalAddress(address: string) {
  const m = /^(.+), ([^,]+), ([^,\d]+) (\d{6})$/.exec(address.trim());
  return m
    ? { "@type": "PostalAddress", streetAddress: m[1], addressLocality: m[2], addressRegion: m[3], postalCode: m[4], addressCountry: "IN" }
    : { "@type": "PostalAddress", streetAddress: address, addressCountry: "IN" };
}

const businessId = () => `${siteUrl()}/#business`;

/** `store`: the shop in the store locator. Hours only if the page does not show two different ones. */
export function businessJsonLd(store?: { lat: number; lng: number; hours: string }) {
  const hours = openingHours(SITE.hours);
  const agreed = hours && (!store || JSON.stringify(openingHours(store.hours)) === JSON.stringify(hours)) ? hours : null;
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
    ...(agreed ? { openingHoursSpecification: agreed } : {}),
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
