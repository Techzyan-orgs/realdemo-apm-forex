/**
 * KYC documents on Cloudinary, over its REST API (https://cloudinary.com/documentation, read 2026-12-31).
 *
 * Files are uploaded as delivery type "authenticated", so no address of theirs opens without a signature.
 * A signed delivery address never expires (expiring ones need the Advanced plan), so we never make one.
 * Files are read on our server only, with the API's download link, which does expire: after one minute.
 * No Cloudinary address leaves this file: not to a browser, not to a log.
 */
import { createHash, randomBytes } from "node:crypto";
import { sniffMime, StorageUnavailable, type StorageProvider } from "@/lib/storage";
import type { CloudinaryKeys } from "@/lib/storageEnv";

export const CLOUDINARY_PRESET = "apb-forex-kyc";
const ROOT = "apb-forex/kyc";
const TAG = "apb-forex";
const DOWNLOAD_VALID_SEC = 60;
const KEY_RE = /^(apb-forex\/kyc\/[A-Z0-9-]{3,40}\/[a-f0-9]{32})\.(webp|jpg)$/;

export const isCloudinaryKey = (key: string) => KEY_RE.test(key);

/** A fake server for tests and local work; ignored in production, where documents must only go to them. */
const apiUrl = () => (process.env.NODE_ENV !== "production" && process.env.CLOUDINARY_API_URL?.trim()) || "https://api.cloudinary.com";

/** Every parameter except file, api_key, cloud name and resource type: sorted, joined, secret at the end. */
export const cloudinarySignature = (params: Record<string, string>, secret: string) =>
  createHash("sha256").update(Object.keys(params).sort().map((k) => `${k}=${params[k]}`).join("&") + secret).digest("hex");

type Asset = { public_id?: string; type?: string; format?: string; bytes?: number; etag?: string; error?: { message?: string } };

export class CloudinaryProvider implements StorageProvider {
  constructor(
    private k: CloudinaryKeys,
    private o = { url: apiUrl(), timeoutMs: 12_000, retryDelayMs: 800 },
  ) {}

  private signed(params: Record<string, string>) {
    const all = { ...params, timestamp: String(Math.floor(Date.now() / 1000)) };
    return { ...all, api_key: this.k.apiKey, signature: cloudinarySignature(all, this.k.apiSecret) };
  }

  /** One repeat after a network error, a timeout or trouble on their side. */
  private async call(what: string, path: string, init: () => RequestInit): Promise<Response> {
    let trouble = "";
    for (let i = 0; i < 2; i++) {
      if (i) await new Promise((r) => setTimeout(r, this.o.retryDelayMs));
      try {
        const res = await fetch(`${this.o.url}/v1_1/${this.k.cloudName}/image/${path}`, { ...init(), cache: "no-store", signal: AbortSignal.timeout(this.o.timeoutMs) });
        if (res.ok) return res;
        const said = res.headers.get("x-cld-error") ?? ((await res.json().catch(() => null)) as Asset | null)?.error?.message ?? "";
        // their text can repeat the request, so only plain words of it are kept
        trouble = `${res.status} ${said.split(/[.:]/)[0].replace(/[^\w ,'-]/g, "").slice(0, 80)}`;
        if (res.status < 500 && res.status !== 420 && res.status !== 429) break;
      } catch (e) {
        trouble = e instanceof Error && e.name === "TimeoutError" ? "no answer in time" : "not reached";
      }
    }
    console.error(`[storage] Cloudinary ${what} failed: ${trouble}`);
    throw new StorageUnavailable(`Cloudinary ${what}: ${trouble}`);
  }

  async put(data: Buffer, ext: string, prefix = "kyc", orderRef = "") {
    const folder = `${ROOT}/${orderRef}`;
    const publicId = `${folder}/${randomBytes(16).toString("hex")}`;
    const key = `${publicId}.${ext}`;
    if (prefix !== "kyc" || !isCloudinaryKey(key)) throw new Error("Cloudinary takes JPG and WebP documents of an order only.");
    // overwrite=false: repeating an upload that did arrive answers with the stored file instead of a second one
    const params = { asset_folder: folder, overwrite: "false", public_id: publicId, tags: TAG, type: "authenticated", upload_preset: CLOUDINARY_PRESET };
    const res = await this.call("upload", "upload", () => {
      const body = new FormData();
      for (const [name, value] of Object.entries(this.signed(params))) body.set(name, value);
      body.set("file", new Blob([new Uint8Array(data)], { type: ext === "jpg" ? "image/jpeg" : "image/webp" }), `document.${ext}`);
      return { method: "POST", body };
    });
    const a = (await res.json().catch(() => null)) as Asset | null;
    const md5 = createHash("md5").update(data).digest("hex");
    const wrong =
      a?.public_id !== publicId ? "another name"
      : a.type !== "authenticated" ? "not private"
      : a.format !== ext || a.bytes !== data.length || (a.etag && a.etag !== md5) ? "changed by the preset"
      : null;
    if (wrong) {
      if (a?.public_id) await this.destroy(a.public_id, a.type ?? "upload").catch(() => {});
      console.error(`[storage] Cloudinary stored a document wrongly (${wrong}). Check the upload preset ${CLOUDINARY_PRESET}: signed, no transformations.`);
      throw new StorageUnavailable(`Cloudinary upload: ${wrong}`);
    }
    return { key, sha256: createHash("sha256").update(data).digest("hex"), size: data.length };
  }

  async get(key: string) {
    const m = KEY_RE.exec(key);
    if (!m) throw new Error("bad storage key");
    const res = await this.call("download", `download?${new URLSearchParams(this.signed({ expires_at: String(Math.floor(Date.now() / 1000) + DOWNLOAD_VALID_SEC), format: m[2], public_id: m[1], type: "authenticated" }))}`, () => ({}));
    const data = Buffer.from(await res.arrayBuffer());
    if (sniffMime(data)?.ext !== m[2]) throw new StorageUnavailable("Cloudinary download: not the document");
    return data;
  }

  async discard(key: string) {
    const m = KEY_RE.exec(key);
    if (!m) throw new Error("bad storage key");
    await this.destroy(m[1], "authenticated");
  }

  private async destroy(publicId: string, type: string) {
    await this.call("clean-up", "destroy", () => ({ method: "POST", body: new URLSearchParams(this.signed({ invalidate: "true", public_id: publicId, type })) }));
  }
}
