type Env = Record<string, string | undefined>;

/**
 * May real customers reach this server, or their data? Previews on Vercel count too: they normally use the live
 * database. Where Vercel does not pass VERCEL_ENV on, a production build with a public address counts.
 * No imports, so next.config.ts can load it.
 */
export function isLive(env: Env): boolean {
  if (env.VERCEL_ENV) return env.VERCEL_ENV !== "development";
  return env.NODE_ENV === "production" && /^https:\/\/(?!localhost\b|127\.)/i.test(env.NEXT_PUBLIC_SITE_URL?.trim() ?? "");
}
