import { guardAdmin } from "@/lib/adminGuard";
import { changedFrom, newCursor } from "@/lib/adminCursor";
import { json } from "@/lib/api";
import { prisma } from "@/lib/db";

export const dynamic = "force-dynamic";

const select = { id: true, name: true, mobile: true, preferredTime: true, note: true, source: true, handled: true, createdAt: true } as const;

/**
 * Callback requests. Default: open (unhandled) requests only, oldest first, for the side panel.
 * `?since=cursor` (from an earlier answer): only requests changed since then, handled ones as ids in `closed`.
 * `?scope=all` adds handled ones (most recent first). Handled requests are kept, never deleted.
 */
export async function GET(req: Request) {
  const g = await guardAdmin(req);
  if ("response" in g) return g.response;
  const sp = new URL(req.url).searchParams;
  const all = sp.get("scope") === "all";
  const cursor = newCursor(); // before reading
  const from = all ? null : changedFrom(sp.get("since"));
  if (from) {
    const changed = await prisma.callbackRequest.findMany({ where: { updatedAt: { gte: from } }, select, orderBy: { createdAt: "asc" } });
    return json({ callbacks: changed.filter((c) => !c.handled), closed: changed.filter((c) => c.handled).map((c) => c.id), full: false, cursor });
  }
  const [open, handled] = await Promise.all([
    prisma.callbackRequest.findMany({ where: { handled: false }, select, orderBy: { createdAt: "asc" } }),
    all
      ? prisma.callbackRequest.findMany({
          where: { handled: true },
          select,
          orderBy: { handledAt: "desc" },
          take: 200,
        })
      : [],
  ]);
  return json({ callbacks: [...open, ...handled], closed: [], full: true, cursor });
}
