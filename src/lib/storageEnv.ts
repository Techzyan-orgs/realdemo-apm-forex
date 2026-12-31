/**
 * Settings of the KYC document storage, checked in one place: next.config.ts calls checkStorageEnv() so that
 * a half-finished setup stops the build. No imports, so next.config.ts can load it.
 */
type Env = Record<string, string | undefined>;

const KEYS = ["CLOUDINARY_CLOUD_NAME", "CLOUDINARY_API_KEY", "CLOUDINARY_API_SECRET"] as const;
export type CloudinaryKeys = { cloudName: string; apiKey: string; apiSecret: string };

/** Null without any of the keys; an error when only some are set. */
export function cloudinaryKeys(env: Env = process.env): CloudinaryKeys | null {
  const [cloudName, apiKey, apiSecret] = KEYS.map((k) => env[k]?.trim() ?? "");
  const missing = KEYS.filter((k) => !env[k]?.trim());
  if (missing.length === KEYS.length) return null;
  if (missing.length) throw new Error(`Cloudinary is only partly set up: ${missing.join(" and ")} ${missing.length > 1 ? "are" : "is"} not set. Set all of ${KEYS.join(", ")}, or none.`);
  if (!/^[\w-]+$/.test(cloudName)) throw new Error("CLOUDINARY_CLOUD_NAME must be the cloud name only, without an address.");
  return { cloudName, apiKey, apiSecret };
}

/** Where new KYC documents go. Files already stored stay readable from both places. */
export function kycStorageTarget(env: Env = process.env): "cloudinary" | "blob" {
  const keys = cloudinaryKeys(env);
  const v = env.KYC_STORAGE?.trim().toLowerCase();
  if (!v) return keys ? "cloudinary" : "blob";
  if (v !== "cloudinary" && v !== "blob") throw new Error('KYC_STORAGE must be "cloudinary" or "blob".');
  if (v === "cloudinary" && !keys) throw new Error(`KYC_STORAGE is "cloudinary" but ${KEYS.join(", ")} are not set.`);
  return v;
}

export const checkStorageEnv = (env: Env = process.env) => void kycStorageTarget(env);
