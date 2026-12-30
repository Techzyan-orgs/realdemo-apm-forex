import { z } from "zod";
import { guardAdmin } from "@/lib/adminGuard";
import { adminActor, transitionErrorResponse } from "@/lib/adminActions";
import { doorCheckStep } from "@/lib/adminOrderActions";
import { json, validationError } from "@/lib/api";
import { audit } from "@/lib/audit";
import { prisma } from "@/lib/db";
import { lockOrder, TransitionError } from "@/lib/orderMachine";

export const dynamic = "force-dynamic";

const schema = z.object({
  originals_seen: z.literal(true, { message: "Confirm that the courier saw the original documents" }),
  photocopies_collected: z.literal(true, { message: "Confirm that the courier collected the photocopies" }),
});

/**
 * The courier checked the documents at the door. Opens the staff KYC entry for this order (the KYC
 * route refuses without it). A check that failed is not recorded here: staff cancel the order.
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const g = await guardAdmin(req);
  if ("response" in g) return g.response;
  const { id } = await ctx.params;
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return validationError(parsed.error);
  const actor = adminActor(g.admin, req);
  try {
    await prisma.$transaction(async (tx) => {
      await lockOrder(tx, id);
      const order = await tx.order.findUnique({ where: { id }, include: { kyc: { select: { id: true, status: true, originalsSighted: true } } } });
      if (!order?.kyc) throw new TransitionError("NOT_FOUND", "Order not found");
      const step = doorCheckStep(order);
      if (step === "DETAILS") throw new TransitionError("ALREADY_RECORDED", "The door check of this order is already recorded.");
      if (step !== "RECORD") throw new TransitionError("ILLEGAL_TRANSITION", "A door check is recorded only for a dispatched courier order that still needs its KYC.");
      await tx.kycRecord.update({ where: { id: order.kyc.id }, data: { originalsSighted: true } });
      await tx.orderEvent.create({
        data: { orderId: id, type: "kyc.door_check", message: "Door check recorded: originals seen, photocopies collected", actor: actor.kind, meta: {} },
      });
      await audit(tx, { actor: actor.name, action: "order.door_check", entity: "Order", entityId: id, after: { originalsSeen: true, photocopiesCollected: true }, ip: actor.ip });
    });
    return json({ ok: true });
  } catch (e) {
    return transitionErrorResponse(e);
  }
}
