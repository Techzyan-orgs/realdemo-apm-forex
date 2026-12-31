import { orderToken } from "@/lib/tokens";

/**
 * The customer's own link to their order page, and a WhatsApp chat with it (server only). Whoever has
 * the link can see and change the order, so it is made only on request (POST customer-link), never sent
 * with a list or the drawer, and never logged. `site`: the public address.
 */
export function customerLink(o: { ref: string; mobile: string; status: string }, site: string) {
  const url = new URL(`/order/${encodeURIComponent(o.ref)}?t=${orderToken(o.ref, o.mobile)}`, site).toString();
  const what = o.status === "CANCELLED" ? "see your refund" : "see its status, pay or upload documents";
  const text = `Hello from APB Forex. Open your order ${o.ref} here to ${what}:\n${url}\nPlease keep this link private.`;
  // stored as +<country code><number>; wa.me wants the digits only
  return { url, whatsapp: `https://wa.me/${o.mobile.replace(/\D/g, "")}?text=${encodeURIComponent(text)}` };
}
