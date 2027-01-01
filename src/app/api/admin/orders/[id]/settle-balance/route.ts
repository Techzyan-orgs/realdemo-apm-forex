import { z } from "zod";
import { guardAdmin } from "@/lib/adminGuard";
import { adminActor, transitionErrorResponse } from "@/lib/adminActions";
import { lockedOrderActions } from "@/lib/adminOrderActions";
import { json, validationError } from "@/lib/api";
import { prisma } from "@/lib/db";
import { applyTransition, TransitionError } from "@/lib/orderMachine";

export const dynamic = "force-dynamic";

const schema = z.object({
  reference: z.string().trim().min(2, "Enter a reference").max(80),
  /** what staff saw and dealt with; refused if the open amount has changed since */
  kind: z.enum(["COLLECT", "RETURN"]),
  amount_inr: z.number().positive(),
  /** paymentReport.version, only if staff say that the payment the customer reported is this balance: closes that report */
  report: z.string().min(1).max(100).nullish(),
});

/** Record that the open balance was collected, or the excess returned. Moves no money itself. */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const g = await guardAdmin(req);
  if ("response" in g) return g.response;
  const { id } = await ctx.params;
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return validationError(parsed.error);
  const { reference, kind, amount_inr, report } = parsed.data;
  try {
    const { order } = await prisma.$transaction(async (tx) => {
      const { settle } = (await lockedOrderActions(tx, id)).actions;
      if (settle && (settle.kind !== kind || settle.amountInr !== amount_inr))
        throw new TransitionError("AMOUNT_CHANGED", "The open amount has changed. Close this and check it again.");
      return applyTransition(id, { type: "SETTLE_BALANCE", reference, report }, adminActor(g.admin, req), { meta: { kind, amountInr: amount_inr }, tx });
    });
    return json({ ok: true, status: order.status });
  } catch (e) {
    return transitionErrorResponse(e);
  }
}
