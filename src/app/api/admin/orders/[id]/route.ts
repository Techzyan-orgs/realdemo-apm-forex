import { z } from "zod";
import { guardAdmin } from "@/lib/adminGuard";
import { transitionErrorResponse } from "@/lib/adminActions";
import { lockedOrderActions } from "@/lib/adminOrderActions";
import { apiError, clientIp, json, validationError } from "@/lib/api";
import { getOrderDetail } from "@/lib/adminOrderDetail";
import { audit } from "@/lib/audit";
import { prisma } from "@/lib/db";
import { TransitionError } from "@/lib/orderMachine";

export const dynamic = "force-dynamic";

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const g = await guardAdmin(req);
  if ("response" in g) return g.response;
  const { id } = await ctx.params;
  const detail = await getOrderDetail(id);
  if (!detail) return apiError(404, "NOT_FOUND", "Order not found");
  return json({ order: detail });
}

const patchSchema = z.object({
  payer_matches_applicant: z.boolean(),
  /** the two names staff compared; refused if either has changed since */
  payer_name: z.string().optional(),
  kyc_name: z.string().optional(),
});

/** PAY-2: staff confirm a payer whose name differs from the KYC, or take that confirmation back. */
export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const g = await guardAdmin(req);
  if ("response" in g) return g.response;
  const { id } = await ctx.params;
  const parsed = patchSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return validationError(parsed.error);
  const { payer_matches_applicant: confirm, payer_name, kyc_name } = parsed.data;
  try {
    await prisma.$transaction(async (tx) => {
      const { order, actions } = await lockedOrderActions(tx, id);
      const names = confirm ? actions.confirmPayer : actions.withdrawPayer;
      if (!names)
        throw new TransitionError("NO_MISMATCH", confirm ? "There is no name mismatch to confirm on this order." : "There is no payer confirmation to withdraw on this order.");
      if ((payer_name ?? names.payerName) !== names.payerName || (kyc_name ?? names.kycName) !== names.kycName)
        throw new TransitionError("NAMES_CHANGED", "The names on this order have changed. Close this and compare them again.");
      await tx.order.update({ where: { id }, data: { payerMatchesApplicant: confirm } });
      await tx.orderEvent.create({
        data: { orderId: id, type: "payment.payer_verified", message: confirm ? "Payer confirmed by staff (name differs from the KYC)" : "Payer confirmation withdrawn", actor: "ADMIN", meta: {} },
      });
      await audit(tx, { actor: g.admin.name, action: "order.payer_matches_applicant", entity: "Order", entityId: id, before: { payerMatchesApplicant: order.payerMatchesApplicant }, after: { payerMatchesApplicant: confirm }, ip: clientIp(req) });
    });
    return json({ ok: true });
  } catch (e) {
    return transitionErrorResponse(e);
  }
}
