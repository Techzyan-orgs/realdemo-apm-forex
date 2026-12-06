import { revalidatePath } from "next/cache";
import { guardAdmin } from "@/lib/adminGuard";
import { clientIp, json, validationError } from "@/lib/api";
import { audit } from "@/lib/audit";
import { businessUpdateSchema, getBusinessDetails } from "@/lib/business";
import { prisma } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const g = await guardAdmin(req);
  if ("response" in g) return g.response;
  return json({ business: await getBusinessDetails() });
}

/** Update the RBI licence no., CIN and GSTIN shown on the public site and on PDFs. */
export async function PUT(req: Request) {
  const g = await guardAdmin(req);
  if ("response" in g) return g.response;
  const parsed = businessUpdateSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return validationError(parsed.error);
  const v = parsed.data;
  const before = await getBusinessDetails();
  const data = { rbiLicenceNo: v.rbi_licence_no, cin: v.cin, gstin: v.gstin, updatedBy: g.admin.name };
  await prisma.$transaction(async (tx) => {
    await tx.businessProfile.upsert({ where: { id: 1 }, create: { id: 1, ...data }, update: data });
    await audit(tx, {
      actor: g.admin.name,
      action: "business.update",
      entity: "BusinessProfile",
      entityId: "1",
      before: { rbiLicenceNo: before.rbiLicenceNo, cin: before.cin, gstin: before.gstin },
      after: { rbiLicenceNo: data.rbiLicenceNo, cin: data.cin, gstin: data.gstin },
      ip: clientIp(req),
    });
  });
  revalidatePath("/", "layout"); // footer / About / Terms pick up the new values
  const row = await prisma.businessProfile.findUniqueOrThrow({ where: { id: 1 } });
  return json({
    business: { rbiLicenceNo: row.rbiLicenceNo, cin: row.cin, gstin: row.gstin, updatedAt: row.updatedAt.toISOString(), updatedBy: row.updatedBy },
  });
}
