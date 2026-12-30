import type { Prisma } from "@prisma/client";
import { audit } from "@/lib/audit";
import { addressColumns, needsAddress, type AddressInput } from "@/lib/deliveryAddress";
import { IntakeError } from "@/lib/kycIntake";
import { lockOrder } from "@/lib/orderMachine";

/**
 * Save the first delivery address of a courier order, given outside the KYC. Never replaces one on file:
 * after that it changes only through the KYC, which leaves a note. The caller has validated it.
 */
export async function saveAddress(tx: Prisma.TransactionClient, orderId: string, address: AddressInput, where: "at payment" | "on the order page", ip: string) {
  await lockOrder(tx, orderId);
  const fresh = await tx.order.findUniqueOrThrow({ where: { id: orderId }, include: { kyc: true } });
  if (!needsAddress(fresh)) throw new IntakeError(409, "ORDER_CHANGED", "Your order already has a delivery address. Please reload the page.");
  await tx.kycRecord.update({ where: { orderId }, data: addressColumns(address) });
  await tx.orderEvent.create({ data: { orderId, type: "order.address_added", message: `Delivery address given ${where}`, actor: "CUSTOMER", meta: {} } });
  await audit(tx, { actor: "customer", action: "order.address_added", entity: "Order", entityId: orderId, ip });
}
