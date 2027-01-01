/**
 * Settings of the SMS codes, checked in one place: next.config.ts calls checkOtpEnv() so that a wrong
 * setting stops the build with a clear message, and the provider checks again when it is used.
 * No imports, so next.config.ts can load it.
 */
type Env = Record<string, string | undefined>;

/** "off": no codes at all. Orders are placed without one, and everything that needs a proven number is closed. */
export const OTP_PROVIDERS = ["off", "demo", "startmessaging"] as const;
export type OtpProviderName = (typeof OTP_PROVIDERS)[number];
export const DEFAULT_DAILY_LIMIT = 500;

/**
 * May real customers reach this server, or their data? Previews on Vercel count too: they normally use the live
 * database. Where Vercel does not pass VERCEL_ENV on, a production build with a public address counts.
 */
function isLive(env: Env): boolean {
  if (env.VERCEL_ENV) return env.VERCEL_ENV !== "development";
  return env.NODE_ENV === "production" && /^https:\/\/(?!localhost\b|127\.)/i.test(env.NEXT_PUBLIC_SITE_URL?.trim() ?? "");
}

/**
 * An unknown name is an error, never a silent fall back to demo mode (which reveals codes). Demo mode exists
 * only for local work: on a live server "demo", or nothing, means "off", whatever else is set.
 */
export function otpProviderName(env: Env = process.env): OtpProviderName {
  const name = env.OTP_PROVIDER?.trim() || "demo";
  if (!(OTP_PROVIDERS as readonly string[]).includes(name)) throw new Error(`OTP_PROVIDER is set to a provider that does not exist. Use one of: ${OTP_PROVIDERS.join(", ")}.`);
  return name === "demo" && isLive(env) ? "off" : (name as OtpProviderName);
}

/** Are codes in use? Decided here, on the server, and never by anything the browser says. */
export const otpOn = (env: Env = process.env) => otpProviderName(env) !== "off";

export function startMessagingKey(env: Env = process.env): string {
  const key = env.STARTMESSAGING_API_KEY?.trim();
  if (!key) throw new Error('OTP_PROVIDER is "startmessaging" but STARTMESSAGING_API_KEY is not set. Add the key in the project\'s environment variables.');
  return key;
}

/** Paid messages in any 24 hours, over all customers: the most that abuse can cost. */
export function otpDailyLimit(env: Env = process.env): number {
  const raw = env.OTP_DAILY_LIMIT?.trim();
  if (!raw) return DEFAULT_DAILY_LIMIT;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1) throw new Error("OTP_DAILY_LIMIT must be a whole number of messages, 1 or more.");
  return n;
}

export function checkOtpEnv(env: Env = process.env) {
  if (otpProviderName(env) !== "startmessaging") return;
  startMessagingKey(env);
  otpDailyLimit(env);
}
