import { storage } from "@/lib/storage";

/** Images uploaded in the admin and shown to everyone: banners and banknotes. Nothing else in the storage is reachable here. */
export async function servePublicImage(folder: "banners" | "currencies", key: string[]) {
  const k = `${folder}/${key.join("/")}`;
  if (!/^(banners|currencies)\/[a-f0-9]{8}\/[a-f0-9]{32}\.webp$/.test(k)) return new Response("Not found", { status: 404 });
  try {
    const data = await storage().get(k);
    return new Response(new Uint8Array(data), {
      headers: { "Content-Type": "image/webp", "Cache-Control": "public, max-age=31536000, immutable", "Content-Length": String(data.length) },
    });
  } catch {
    return new Response("Not found", { status: 404 });
  }
}
