import { servePublicImage } from "@/lib/publicMedia";

/** Banknote images uploaded in the admin rates panel (stored outside /public by the StorageProvider). */
export async function GET(_req: Request, ctx: { params: Promise<{ key: string[] }> }) {
  return servePublicImage("currencies", (await ctx.params).key);
}
