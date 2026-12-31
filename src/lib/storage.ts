/**
 * StorageProvider: KYC documents and uploaded banners. Files are never public; they are served
 * only through guarded routes (/api/admin/orders/[id]/documents/..., /media/banners/...).
 *
 *   BLOB_READ_WRITE_TOKEN set -> Vercel Blob, private access (production / Vercel deployments)
 *   otherwise                 -> local disk under STORAGE_DIR (development only)
 *   CLOUDINARY_* set          -> new KYC documents go to Cloudinary (src/lib/cloudinary.ts); banners and the
 *                                documents stored before stay where they are. The key of a file tells where
 *                                it is, so both stay readable, also after KYC_STORAGE=blob switches back.
 *
 * On Vercel the filesystem is read-only, so a deployment without a Blob token fails loudly
 * instead of silently losing uploads.
 */
import { createHash, randomBytes } from "node:crypto";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { CloudinaryProvider, isCloudinaryKey } from "@/lib/cloudinary";
import { cloudinaryKeys, kycStorageTarget } from "@/lib/storageEnv";

/** The storage service is down, over its limit or wrongly set up. Nothing was stored. */
export class StorageUnavailable extends Error {}

/** Records of several orders can share one stored file, so a file that any record names is never deleted or replaced. */
export interface StorageProvider {
  /** orderRef: the order a KYC document is first uploaded for (its folder on Cloudinary) */
  put(data: Buffer, ext: string, prefix?: string, orderRef?: string): Promise<{ key: string; sha256: string; size: number }>;
  get(key: string): Promise<Buffer>;
  /** Only for a file stored a moment ago whose order then failed. Call it through discardUnused() (kycIntake.ts). */
  discard(key: string): Promise<void>;
}

const KEY_RE = /^[a-z0-9/_-]+\.[a-z0-9]+$/i;
const CONTENT_TYPES: Record<string, string> = { jpg: "image/jpeg", png: "image/png", webp: "image/webp", pdf: "application/pdf" };

function newKey(ext: string, prefix: string) {
  return `${prefix}/${randomBytes(4).toString("hex")}/${randomBytes(16).toString("hex")}.${ext.replace(/[^a-z0-9]/gi, "")}`;
}
function assertKey(key: string) {
  if (!KEY_RE.test(key) || key.includes("..")) throw new Error("bad storage key");
}

export class LocalDiskProvider implements StorageProvider {
  constructor(private root = path.resolve(/*turbopackIgnore: true*/ process.cwd(), process.env.STORAGE_DIR ?? "./storage")) {}
  private resolve(key: string) {
    assertKey(key);
    return path.join(this.root, key);
  }
  async put(data: Buffer, ext: string, prefix = "kyc") {
    const key = newKey(ext, prefix);
    const p = this.resolve(key);
    await mkdir(path.dirname(p), { recursive: true });
    await writeFile(p, data, { mode: 0o600, flag: "wx" }); // never over an existing file
    return { key, sha256: sha256(data), size: data.length };
  }
  async get(key: string) {
    return readFile(this.resolve(key));
  }
  async discard(key: string) {
    await unlink(this.resolve(key));
  }
}

/** Vercel Blob with private access; the SDK reads BLOB_READ_WRITE_TOKEN from the environment. */
export class VercelBlobProvider implements StorageProvider {
  async put(data: Buffer, ext: string, prefix = "kyc") {
    const { put } = await import("@vercel/blob");
    const key = newKey(ext, prefix);
    await put(key, data, {
      access: "private",
      addRandomSuffix: false,
      allowOverwrite: false,
      contentType: CONTENT_TYPES[ext] ?? "application/octet-stream",
    });
    return { key, sha256: sha256(data), size: data.length };
  }
  async get(key: string) {
    assertKey(key);
    const { get } = await import("@vercel/blob");
    const res = await get(key, { access: "private" });
    if (!res || res.statusCode !== 200) throw new Error("blob not found");
    return Buffer.from(await new Response(res.stream).arrayBuffer());
  }
  async discard(key: string) {
    assertKey(key);
    const { del } = await import("@vercel/blob");
    await del(key);
  }
}

export const sha256 = (b: Buffer) => createHash("sha256").update(b).digest("hex");

/** KYC documents of orders on Cloudinary, everything else (banners, earlier documents) on `base`. */
export class SplitStorage implements StorageProvider {
  constructor(
    private base: StorageProvider,
    private cloud: StorageProvider,
    private newTo: "cloudinary" | "blob",
  ) {}
  put(data: Buffer, ext: string, prefix = "kyc", orderRef?: string) {
    return this.newTo === "cloudinary" && prefix === "kyc" && orderRef ? this.cloud.put(data, ext, prefix, orderRef) : this.base.put(data, ext, prefix);
  }
  get(key: string) {
    return (isCloudinaryKey(key) ? this.cloud : this.base).get(key);
  }
  discard(key: string) {
    return (isCloudinaryKey(key) ? this.cloud : this.base).discard(key);
  }
}

function baseStorage(): StorageProvider {
  if (process.env.BLOB_READ_WRITE_TOKEN) return new VercelBlobProvider();
  if (process.env.VERCEL) throw new Error("BLOB_READ_WRITE_TOKEN is not set: connect a Vercel Blob store to this project.");
  return new LocalDiskProvider();
}

let _storage: StorageProvider | undefined;
export const storage = (): StorageProvider => {
  if (_storage) return _storage;
  const keys = cloudinaryKeys();
  return (_storage = keys ? new SplitStorage(baseStorage(), new CloudinaryProvider(keys), kycStorageTarget()) : baseStorage());
};

/** Detect file type from magic bytes (never trust the client MIME). */
export function sniffMime(b: Buffer): { mime: string; ext: string } | null {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { mime: "image/jpeg", ext: "jpg" };
  if (b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])))
    return { mime: "image/png", ext: "png" };
  if (b.length >= 12 && b.subarray(0, 4).toString("ascii") === "RIFF" && b.subarray(8, 12).toString("ascii") === "WEBP")
    return { mime: "image/webp", ext: "webp" };
  if (b.length >= 5 && b.subarray(0, 5).toString("ascii") === "%PDF-") return { mime: "application/pdf", ext: "pdf" };
  return null;
}

/** At most 120 characters; a long name is cut before its extension. */
export const sanitizeFilename = (name: string) => {
  const clean = (name.split(/[\\/]/).pop() ?? "file").replace(/[^\w.\- ]+/g, "_");
  const ext = clean.length > 120 ? (/\.\w{1,5}$/.exec(clean)?.[0] ?? "") : "";
  return clean.slice(0, 120 - ext.length) + ext || "file";
};
