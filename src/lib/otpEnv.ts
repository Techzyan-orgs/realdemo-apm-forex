/**
 * Settings of the SMS codes, checked in one place: next.config.ts calls checkOtpEnv() so that a wrong
 * setting stops the build with a clear message, and the provider checks again when it is used.
 * No imports, so next.config.ts can load it.
 */
type Env = Record<string, string | undefined>;

export const OTP_PROVIDERS = ["demo", "startmessaging"] as const;
export type OtpProviderName = (typeof OTP_PROVIDERS)[number];
export const DEFAULT_DAILY_LIMIT = 500;

/** An unknown name is an error, never a silent fall back to demo mode (which reveals codes). */
export function otpProviderName(env: Env = process.env): OtpProviderName {
  const name = env.OTP_PROVIDER?.trim() || "demo";
  if (!(OTP_PROVIDERS as readonly string[]).includes(name)) throw new Error(`OTP_PROVIDER is set to a provider that does not exist. Use one of: ${OTP_PROVIDERS.join(", ")}.`);
  return name as OtpProviderName;
}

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
