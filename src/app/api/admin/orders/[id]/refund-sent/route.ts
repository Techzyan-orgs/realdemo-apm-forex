import { z } from "zod";
import { guardAdmin } from "@/lib/adminGuard";
import { adminActor, transitionErrorResponse } from "@/lib/adminActions";
import { lockedOrderActions } from "@/lib/adminOrderActions";
import { json, validationError } from "@/lib/api";
import { prisma } from "@/lib/db";
import { applyTransition, TransitionError } from "@/lib/orderMachine";

export const dynamic = "force-dynamic";

const schema = z.object({
  /** bank UTR or similar; its length is checked by the state machine */
  reference: z.string().default(""),
  /** what staff saw and sent; refused if the amount due is no longer the same */
  amount_inr: z.number().positive(),
});

/** Record that staff returned the money of a cancelled order. Moves no money itself, and cannot be undone. */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const g = await guardAdmin(req);
  if ("response" in g) return g.response;
  const { id } = await ctx.params;
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return validationError(parsed.error);
  const { reference, amount_inr } = parsed.data;
  try {
    const { order } = await prisma.$transaction(async (tx) => {
      const { refund } = (await lockedOrderActions(tx, id)).actions;
      if (refund && refund.amountInr !== amount_inr)
        throw new TransitionError("AMOUNT_CHANGED", "The refund amount has changed. Close this and check it again.");
      return applyTransition(id, { type: "REFUND_SENT", reference }, adminActor(g.admin, req), { tx });
    });
    return json({ ok: true, status: order.status });
  } catch (e) {
    return transitionErrorResponse(e);
  }
}
