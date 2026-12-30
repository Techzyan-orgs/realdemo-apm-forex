import JSZip from "jszip";
import { guardAdmin } from "@/lib/adminGuard";
import { apiError, clientIp } from "@/lib/api";
import { audit } from "@/lib/audit";
import { prisma } from "@/lib/db";
import { reuseInclude, reuseInfo } from "@/lib/savedDetails";
import { sanitizeFilename, storage } from "@/lib/storage";

export const dynamic = "force-dynamic";

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const g = await guardAdmin(req);
  if ("response" in g) return g.response;
  const { id } = await ctx.params;
  const order = await prisma.order.findUnique({ where: { id }, include: { kyc: { include: { ...reuseInclude, documents: { ...reuseInclude.documents, orderBy: [{ createdAt: "asc" }, { type: "asc" }, { id: "asc" }] } } } } });
  if (!order) return apiError(404, "NOT_FOUND", "Order not found");
  const docs = order.kyc?.documents ?? [];
  if (!docs.length) return apiError(404, "NO_DOCUMENTS", "No documents uploaded for this order");
  const zip = new JSZip();
  const index: string[] = ["type,filename,sha256,size_bytes,superseded,uploaded_at,reused_from_order,first_uploaded_at"];
  // a returning customer's file: "uploaded_at" is only when it was added to this order
  const reused = new Map(reuseInfo(order.kyc)?.documents.map((x) => [x.id, [x.fromRef, x.uploadedAt]]));
  for (const [i, d] of docs.entries()) {
    try {
      const buf = await storage().get(d.storageKey);
      const name = sanitizeFilename(`${String(i + 1).padStart(2, "0")}-${d.type}${d.superseded ? "-superseded" : ""}-${d.originalFilename}`);
      zip.file(name, buf);
      index.push([d.type, name, d.sha256, d.sizeBytes, d.superseded, d.createdAt.toISOString(), ...(reused.get(d.id) ?? ["", ""])].join(","));
    } catch {
      index.push([d.type, "MISSING", d.sha256, d.sizeBytes, d.superseded, d.createdAt.toISOString(), ...(reused.get(d.id) ?? ["", ""])].join(","));
    }
  }
  zip.file("INDEX.csv", index.join("\n") + "\n");
  const out = await zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
  await audit(prisma, { actor: g.admin.name, action: "kyc.documents_zip", entity: "Order", entityId: id, after: { count: docs.length }, ip: clientIp(req) });
  return new Response(new Uint8Array(out), {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="${order.ref}-documents.zip"`,
      "Cache-Control": "no-store",
    },
  });
}
