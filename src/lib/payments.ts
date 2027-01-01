/**
 * A4: PaymentProvider interface. On the live site customers pay by UPI (UpiProvider): the site cannot see that
 * money, so only staff mark an order paid. MockProvider marks the order PAID immediately, for local work only.
 * PAY-2: adapters must record payer name/account for reconciliation.
 */
import { isLive } from "@/lib/liveServer";

export type PaymentStart = { orderRef: string; amountInr: number; payerName: string; returnUrl: string };
export type PaymentSession = { provider: string; sessionId: string; redirectUrl?: string; immediatelyPaid?: boolean; /** the customer pays outside this site and reports it; staff check */ reported?: boolean; payerAccount?: string };
/** amountInr: what was charged. Real adapters must fill it in; without it the current order total is assumed. */
export type PaymentWebhookResult = { orderRef: string; paid: boolean; reference: string; amountInr?: number; payerName?: string; payerAccount?: string };

export interface PaymentProvider {
  name: string;
  start(p: PaymentStart): Promise<PaymentSession>;
  /** parse + verify a provider webhook */
  verifyWebhook(req: Request): Promise<PaymentWebhookResult | null>;
}

export class MockProvider implements PaymentProvider {
  name = "mock";
  async start(p: PaymentStart): Promise<PaymentSession> {
    if (isLive(process.env)) throw new Error("Mock payments are not allowed on a live server.");
    return { provider: this.name, sessionId: `mock_${p.orderRef}_${Date.now()}`, immediatelyPaid: true, payerAccount: "MOCK-ACCOUNT" };
  }
  async verifyWebhook(req: Request) {
    if (process.env.NODE_ENV === "production" || isLive(process.env)) return null;
    const body = (await req.json().catch(() => null)) as { orderRef?: string; reference?: string; amountInr?: number; payerName?: string } | null;
    if (!body?.orderRef) return null;
    return { orderRef: body.orderRef, paid: true, reference: body.reference ?? `mock_${Date.now()}`, amountInr: body.amountInr, payerName: body.payerName };
  }
}

/** UPI to the shop's own account (src/config/upi.ts). Nothing here, and no webhook, can say that money arrived. */
export class UpiProvider implements PaymentProvider {
  name = "upi";
  async start(p: PaymentStart): Promise<PaymentSession> {
    return { provider: this.name, sessionId: p.orderRef, reported: true };
  }
  async verifyWebhook() {
    return null;
  }
}

/** Razorpay adapter stub - implement with the Razorpay Orders API + webhook signature check. */
export class RazorpayProvider implements PaymentProvider {
  name = "razorpay";
  async start(): Promise<PaymentSession> {
    throw new Error("Razorpay adapter not implemented yet. See README > Payments.");
  }
  async verifyWebhook(): Promise<PaymentWebhookResult | null> {
    // TODO: verify X-Razorpay-Signature (HMAC-SHA256 of raw body with webhook secret)
    return null;
  }
}

/**
 * "mock" or nothing means mock payments locally and UPI on a live server, so a live order can never be marked
 * paid by itself. Any other unknown name also means UPI: the one that never takes a payment for granted.
 */
export function paymentProviderName(env: Record<string, string | undefined> = process.env): "mock" | "upi" | "razorpay" {
  const name = env.PAYMENT_PROVIDER?.trim() || "mock";
  if (name === "razorpay") return name;
  return name === "mock" && !isLive(env) ? "mock" : "upi";
}

export function paymentProvider(): PaymentProvider {
  const name = paymentProviderName();
  return name === "razorpay" ? new RazorpayProvider() : name === "mock" ? new MockProvider() : new UpiProvider();
}
