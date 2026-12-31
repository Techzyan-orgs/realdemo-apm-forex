/**
 * A stand-in for https://api.cloudinary.com, following https://cloudinary.com/documentation (Upload API,
 * authentication signatures, private_download_url; read 2026-12-31). For unit tests, and for the browser:
 *   npx tsx tests/fakeCloudinary.ts      (port 3198, files in memory, prints what arrives)
 * then run the site with CLOUDINARY_CLOUD_NAME=demo-test CLOUDINARY_API_KEY=111 CLOUDINARY_API_SECRET=test-secret
 * CLOUDINARY_API_URL=http://localhost:3198. `curl localhost:3198/fake/down` picks what happens next (Scenario).
 */
import { createHash } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { pathToFileURL } from "node:url";

export const FAKE_KEYS = { cloudName: "demo-test", apiKey: "111", apiSecret: "test-secret" };
const SCENARIOS = ["ok", "down", "disabled", "limit", "slow_once", "silent", "public", "changed", "fail_third"] as const;
export type Scenario = (typeof SCENARIOS)[number];
type Stored = { data: Buffer; type: string; format: string; folder: string; tags: string };

export async function startFakeCloudinary(o: { port?: number; hangMs?: number; log?: (s: string) => void } = {}) {
  const files = new Map<string, Stored>();
  const calls: { action: string; params: Record<string, string> }[] = [];
  const state = { scenario: "ok" as Scenario, slow: 0, uploads: 0 };
  const md5 = (b: Buffer) => createHash("md5").update(b).digest("hex");
  /** as documented: all but file, api_key, signature; sorted; secret appended; SHA-256 allowed */
  const signedRight = (p: Record<string, string>) => {
    const { signature, api_key, ...rest } = p;
    const s = Object.keys(rest).sort().map((k) => `${k}=${rest[k]}`).join("&") + FAKE_KEYS.apiSecret;
    return api_key === FAKE_KEYS.apiKey && ["sha256", "sha1"].some((a) => createHash(a).update(s).digest("hex") === signature) && Math.abs(Date.now() / 1000 - Number(p.timestamp)) < 3600;
  };

  const server: Server = createServer(async (req, res) => {
    const url = new URL(req.url!, "http://x");
    const json = (status: number, body: object, headers = {}) => void res.writeHead(status, { "content-type": "application/json", ...headers }).end(JSON.stringify(body));
    const error = (status: number, message: string) => json(status, { error: { message } }, { "x-cld-error": message });
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const pick = /^\/fake\/(\w+)$/.exec(url.pathname)?.[1] as Scenario | undefined;
    if (pick) return SCENARIOS.includes(pick) ? (Object.assign(state, { scenario: pick, slow: 0, uploads: 0 }), json(200, { scenario: pick, files: [...files.keys()] })) : error(400, "unknown scenario");

    const action = new RegExp(`^/v1_1/${FAKE_KEYS.cloudName}/image/(upload|download|destroy)$`).exec(url.pathname)?.[1];
    if (!action) return error(404, "Not found");
    let params = Object.fromEntries(url.searchParams);
    let file: Buffer | null = null;
    if (req.method === "POST") {
      const form = await new Response(new Uint8Array(Buffer.concat(chunks)), { headers: { "content-type": req.headers["content-type"]! } }).formData();
      const f = form.get("file");
      if (f instanceof File) file = Buffer.from(await f.arrayBuffer());
      params = Object.fromEntries([...form.entries()].filter((e): e is [string, string] => typeof e[1] === "string"));
    }
    calls.push({ action, params });
    if (action !== "destroy") {
      if (state.scenario === "down") return error(503, "Service unavailable");
      if (state.scenario === "disabled") return error(401, "cloud_name is disabled");
      if (state.scenario === "limit") return error(420, "Rate limit exceeded");
      if (state.scenario === "fail_third" && action === "upload" && ++state.uploads >= 3) return error(401, "cloud_name is disabled");
    }
    if (!signedRight(params)) return error(401, "Invalid Signature");
    const id = params.public_id;

    if (action === "destroy") {
      const hit = files.get(id)?.type === params.type && files.delete(id);
      o.log?.(`destroy ${id}: ${hit}`);
      return json(200, { result: hit ? "ok" : "not found" });
    }
    if (action === "download") {
      const f = files.get(id);
      if (params.expires_at && Number(params.expires_at) < Date.now() / 1000) return error(401, "Link expired");
      if (!f || f.type !== params.type || f.format !== params.format) return error(404, "Resource not found");
      return void res.writeHead(200, { "content-type": `image/${f.format === "jpg" ? "jpeg" : f.format}` }).end(f.data);
    }
    if (!file || params.upload_preset !== "apb-forex-kyc") return error(400, "Upload preset not found");
    const format = file.toString("latin1", 8, 12) === "WEBP" ? "webp" : file[0] === 0xff && file[1] === 0xd8 ? "jpg" : null;
    if (!format) return error(400, "An unknown file format not allowed");
    const existing = files.has(id) && params.overwrite === "false";
    if (!existing) files.set(id, { data: state.scenario === "changed" ? file.subarray(0, file.length - 1) : file, type: state.scenario === "public" ? "upload" : params.type, format, folder: params.asset_folder, tags: params.tags });
    const f = files.get(id)!;
    o.log?.(`upload ${id}.${f.format} ${f.type} ${f.data.length} bytes, folder ${f.folder}, tag ${f.tags}`);
    // the file is stored, but the answer comes too late
    if (state.scenario === "silent" || (state.scenario === "slow_once" && !state.slow++)) await new Promise((r) => setTimeout(r, o.hangMs ?? 60_000));
    json(200, { public_id: id, type: f.type, format: f.format, bytes: f.data.length, etag: md5(f.data), resource_type: "image", asset_folder: f.folder, tags: [f.tags], secure_url: `https://res.cloudinary.com/${id}`, ...(existing ? { existing: true } : {}) });
  });
  await new Promise<void>((r) => server.listen(o.port ?? 0, r));
  return {
    url: `http://localhost:${(server.address() as AddressInfo).port}`,
    files,
    calls,
    set: (scenario: Scenario) => void Object.assign(state, { scenario, slow: 0, uploads: 0 }),
    close: () => new Promise<void>((r) => (server.closeAllConnections(), server.close(() => r()))),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  void startFakeCloudinary({ port: 3198, log: console.log }).then((f) => console.log(`fake Cloudinary on ${f.url}`));
