import { servePublicImage } from "@/lib/publicMedia";

/** Banner images uploaded via /admin/banners (stored outside /public by the StorageProvider). */
export async function GET(_req: Request, ctx: { params: Promise<{ key: string[] }> }) {
  return servePublicImage("banners", (await ctx.params).key);
}
