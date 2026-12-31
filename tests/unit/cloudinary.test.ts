import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cloudinarySignature, CloudinaryProvider, isCloudinaryKey } from "@/lib/cloudinary";
import { checkStorageEnv, cloudinaryKeys, kycStorageTarget } from "@/lib/storageEnv";
import { SplitStorage, StorageUnavailable, type StorageProvider } from "@/lib/storage";
import { FAKE_KEYS, startFakeCloudinary, type Scenario } from "../fakeCloudinary";

const REF = "APB-270115-0042";
const webp = await sharp({ create: { width: 40, height: 30, channels: 3, background: "#c84" } }).webp().toBuffer();
const jpg = await sharp({ create: { width: 40, height: 30, channels: 3, background: "#48c" } }).jpeg().toBuffer();
let fake: Awaited<ReturnType<typeof startFakeCloudinary>>;
let logged: string[];
beforeEach(async () => {
  fake = await startFakeCloudinary({ hangMs: 300 });
  logged = [];
  vi.spyOn(console, "error").mockImplementation((...a) => void logged.push(a.join(" ")));
});
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  await fake.close();
});
const cloud = (o: Partial<typeof FAKE_KEYS> = {}, url = fake.url) => new CloudinaryProvider({ ...FAKE_KEYS, ...o }, { url, timeoutMs: 120, retryDelayMs: 5 });
/** nothing that opens a document or an account */
const clean = () => { for (const s of [FAKE_KEYS.apiSecret, FAKE_KEYS.apiKey, "signature", "http", "apb-forex/kyc/"]) expect(logged.join("\n")).not.toContain(s); };

describe("Cloudinary: storing and reading", () => {
  it("stores privately, in the order's folder, under a name nobody can guess, and reads the same bytes back", async () => {
    const a = await cloud().put(webp, "webp", "kyc", REF);
    const b = await cloud().put(jpg, "jpg", "kyc", REF);
    expect(a.key).toMatch(new RegExp(`^apb-forex/kyc/${REF}/[a-f0-9]{32}\\.webp$`));
    expect(isCloudinaryKey(a.key) && isCloudinaryKey(b.key)).toBe(true);
    expect(fake.calls[0].params).toMatchObject({ type: "authenticated", overwrite: "false", tags: "apb-forex", asset_folder: `apb-forex/kyc/${REF}`, upload_preset: "apb-forex-kyc" });
    expect((await cloud().get(a.key)).equals(webp)).toBe(true);
    expect((await cloud().get(b.key)).equals(jpg)).toBe(true);
  });
  it("reads with a link that expires after a minute", async () => {
    const { key } = await cloud().put(webp, "webp", "kyc", REF);
    await cloud().get(key);
    const { action, params } = fake.calls.at(-1)!;
    expect([action, params.type, params.format]).toEqual(["download", "authenticated", "webp"]);
    const left = Number(params.expires_at) - Date.now() / 1000;
    expect(left).toBeGreaterThan(50);
    expect(left).toBeLessThanOrEqual(60);
  });
  it("signs as in Cloudinary's documentation (their example, there with SHA-1)", async () => {
    const { createHash } = await import("node:crypto");
    const params = { timestamp: "1315060510", public_id: "sample_image", eager: "w_400,h_300,c_pad|w_260,h_200,c_crop" };
    const text = "eager=w_400,h_300,c_pad|w_260,h_200,c_crop&public_id=sample_image&timestamp=1315060510abcd";
    expect(createHash("sha1").update(text).digest("hex")).toBe("bfd09f95f331f558cbd1320e67aa8d488770583e");
    expect(cloudinarySignature(params, "abcd")).toBe(createHash("sha256").update(text).digest("hex"));
  });
  it("takes documents of an order only", async () => {
    for (const [ext, ref] of [["pdf", REF], ["webp", ""], ["webp", "../x"], ["webp", "a/b"]]) await expect(cloud().put(webp, ext, "kyc", ref)).rejects.toThrow();
    for (const key of ["kyc/ab/cd.webp", `apb-forex/kyc/${REF}/short.webp`, `apb-forex/kyc/../${"a".repeat(32)}.webp`]) await expect(cloud().get(key)).rejects.toThrow("bad storage key");
    expect(fake.calls).toHaveLength(0);
  });
});

describe("Cloudinary: trouble", () => {
  it.each<[Scenario, number]>([["down", 2], ["limit", 2], ["disabled", 1]])("%s: fails clearly after %i requests", async (s, n) => {
    fake.set(s);
    await expect(cloud().put(webp, "webp", "kyc", REF)).rejects.toBeInstanceOf(StorageUnavailable);
    expect(fake.calls).toHaveLength(n);
    expect(fake.files.size).toBe(0);
    expect(logged[0]).toMatch(/^\[storage\] Cloudinary upload failed: \d{3} /);
    clean();
  });
  it("a late answer: asked again under the same name, so there is one file", async () => {
    fake.set("slow_once");
    const { key } = await cloud().put(webp, "webp", "kyc", REF);
    expect(fake.calls).toHaveLength(2);
    expect([...fake.files.keys()]).toEqual([key.replace(".webp", "")]);
  });
  it("no answer, not reached, wrong secret", async () => {
    fake.set("silent");
    await expect(cloud().put(webp, "webp", "kyc", REF)).rejects.toThrow("no answer in time");
    fake.set("ok");
    await expect(cloud({ apiSecret: "wrong" }).put(webp, "webp", "kyc", REF)).rejects.toThrow("401");
    const gone = await startFakeCloudinary();
    await gone.close();
    await expect(cloud({}, gone.url).get(`apb-forex/kyc/${REF}/${"a".repeat(32)}.webp`)).rejects.toThrow("not reached");
    clean();
  });
  it.each<[Scenario, string]>([["public", "not private"], ["changed", "changed by the preset"]])("a preset that makes the file %s: refused, taken away, and the log names the preset", async (s, why) => {
    fake.set(s);
    await expect(cloud().put(webp, "webp", "kyc", REF)).rejects.toThrow(why);
    expect(fake.files.size).toBe(0);
    expect(logged.join()).toContain("apb-forex-kyc");
  });
});

describe("where a file goes and where it is read", () => {
  const spy = (name: string, seen: string[]): StorageProvider => ({
    put: async (_d, _e, prefix, ref) => (seen.push(`${name}.put ${prefix} ${ref ?? "-"}`), { key: "k", sha256: "", size: 0 }),
    get: async (key) => (seen.push(`${name}.get ${key}`), Buffer.alloc(0)),
    discard: async (key) => void seen.push(`${name}.discard ${key}`),
  });
  const CLOUD_KEY = `apb-forex/kyc/${REF}/${"a".repeat(32)}.webp`;
  it("new documents on Cloudinary, banners on Blob, and every file where it was stored, also after switching back", async () => {
    for (const [target, put] of [["cloudinary", `cloud.put kyc ${REF}`], ["blob", "blob.put kyc -"]] as const) {
      const seen: string[] = [];
      const s = new SplitStorage(spy("blob", seen), spy("cloud", seen), target);
      await s.put(webp, "webp", "kyc", REF);
      await s.put(webp, "webp", "banners");
      await s.get("kyc/ab12/cd34.jpg");
      await s.get(CLOUD_KEY);
      await s.discard(CLOUD_KEY);
      expect(seen).toEqual([put, "blob.put banners -", "blob.get kyc/ab12/cd34.jpg", `cloud.get ${CLOUD_KEY}`, `cloud.discard ${CLOUD_KEY}`]);
    }
  });
  it("the address of the fake server is ignored in production", async () => {
    vi.stubEnv("CLOUDINARY_API_URL", fake.url);
    vi.stubEnv("NODE_ENV", "production");
    const urls: string[] = [];
    vi.stubGlobal("fetch", async (u: string) => (urls.push(u.split("?")[0]), new Response(new Uint8Array(webp))));
    await new CloudinaryProvider(FAKE_KEYS).get(CLOUD_KEY);
    expect(urls).toEqual(["https://api.cloudinary.com/v1_1/demo-test/image/download"]);
  });
});

describe("settings", () => {
  const all = { CLOUDINARY_CLOUD_NAME: "c", CLOUDINARY_API_KEY: "1", CLOUDINARY_API_SECRET: "s" };
  it("none: as before. All: Cloudinary. Only some: an error that names the missing ones, not the values", () => {
    expect([kycStorageTarget({}), cloudinaryKeys({})]).toEqual(["blob", null]);
    expect(kycStorageTarget(all)).toBe("cloudinary");
    expect(() => checkStorageEnv({ ...all, CLOUDINARY_API_SECRET: " " })).toThrow("CLOUDINARY_API_SECRET is not set");
    expect(() => checkStorageEnv({ CLOUDINARY_CLOUD_NAME: "c" })).toThrow("CLOUDINARY_API_KEY and CLOUDINARY_API_SECRET are not set");
    expect(() => checkStorageEnv({ ...all, CLOUDINARY_CLOUD_NAME: "https://x/y" })).toThrow("cloud name only");
  });
  it("KYC_STORAGE=blob switches back and keeps the keys for reading", () => {
    expect([kycStorageTarget({ ...all, KYC_STORAGE: "blob" }), !!cloudinaryKeys({ ...all, KYC_STORAGE: "blob" })]).toEqual(["blob", true]);
    expect(() => checkStorageEnv({ KYC_STORAGE: "cloudinary" })).toThrow("are not set");
    expect(() => checkStorageEnv({ KYC_STORAGE: "s3" })).toThrow("KYC_STORAGE");
  });
});
