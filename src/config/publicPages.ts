/**
 * The pages for everyone. Used by the sitemap and by the redirect from the old address. A test checks that every
 * page under src/app/(site) is either here or known to be private.
 * `rates`: the page shows today's rates, so it changes when they do. `noindex`: open to all, but not for search.
 */
export const PUBLIC_PAGES: { path: string; rates?: true; noindex?: true }[] = [
  { path: "/" },
  { path: "/buy-forex", rates: true },
  { path: "/sell-forex", rates: true },
  { path: "/about" },
  { path: "/terms" },
  { path: "/privacy" },
  { path: "/grievance" },
  // who took the banknote photos: the licences ask for it, but nobody searches for it
  { path: "/credits", noindex: true },
];
/** one page per currency: see src/lib/currencyPages.ts */
export const CURRENCY_PAGE = "/buy-forex/:slug";
