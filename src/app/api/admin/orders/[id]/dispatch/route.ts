import { z } from "zod";
import { guardAdmin } from "@/lib/adminGuard";
import { adminActor, transitionErrorResponse } from "@/lib/adminActions";
import { lockedOrderActions } from "@/lib/adminOrderActions";
import { json, validationError } from "@/lib/api";
import { audit } from "@/lib/audit";
import { prisma } from "@/lib/db";
import { formatDate } from "@/lib/format";
import { applyTransition, TransitionError } from "@/lib/orderMachine";
import { dispatchSchema } from "@/lib/schemas";

export const dynamic = "force-dynamic";

const schema = dispatchSchema.extend({
  /** needed once the departure date has passed: that date, to say the customer confirmed the trip is still on */
  confirmed_departure: z.string().optional(),
});

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const g = await guardAdmin(req);
  if ("response" in g) return g.response;
  const { id } = await ctx.params;
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return validationError(parsed.error);
  const { courier_name: courierName, awb, confirmed_departure } = parsed.data;
  const actor = adminActor(g.admin, req);
  try {
    const { order } = await prisma.$transaction(async (tx) => {
      const { departurePassed } = (await lockedOrderActions(tx, id)).actions;
      // first, so that an order that cannot be dispatched at all says why; a refusal below undoes it
      const done = await applyTransition(id, { type: "DISPATCH", courierName, awb }, actor, { meta: { courierName, awb }, tx });
      if (departurePassed) {
        const date = formatDate(departurePassed);
        if (confirmed_departure !== departurePassed)
          throw new TransitionError("TRIP_NOT_CONFIRMED", `The departure date, ${date}, has passed. Close this window, open it again and confirm the trip with the customer.`);
        await tx.orderEvent.create({
          data: { orderId: id, type: "order.trip_confirmed", message: `Dispatched after the departure date (${date}): staff confirmed the trip with the customer`, actor: actor.kind, meta: {} },
        });
        await audit(tx, { actor: actor.name, action: "order.trip_confirmed", entity: "Order", entityId: id, after: { departurePassed: true, tripConfirmed: true }, ip: actor.ip });
      }
      return done;
    });
    return json({ ok: true, status: order.status });
  } catch (e) {
    return transitionErrorResponse(e);
  }
}
