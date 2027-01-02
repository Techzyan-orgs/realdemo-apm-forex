/**
 * The public address of the site, always without a slash at the end, so that `${siteUrl()}/path` is right however
 * the setting was typed. No imports, so next.config.ts can load it.
 */
export const cleanSiteUrl = (raw: string | undefined) => (raw ?? "").trim().replace(/\/+$/, "");

/** empty when the setting is not there */
export const configuredSiteUrl = () => cleanSiteUrl(process.env.NEXT_PUBLIC_SITE_URL);
export const siteUrl = () => configuredSiteUrl() || "http://localhost:3000";
