import { CheckCircle2, CreditCard, Upload, XCircle } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { AddAddressForm } from "@/components/checkout/AddAddressForm";
import { CopyRef } from "@/components/checkout/CopyRef";
import { OrderDocumentsLater } from "@/components/checkout/DocumentsLater";
import { OrderAccessDenied } from "@/components/checkout/OrderAccessDenied";
import { Timeline } from "@/components/checkout/Timeline";
import { buttonClass } from "@/components/ui/Button";
import { countryName } from "@/data/countries";
import { purposeLabel } from "@/data/purposes";
import { num } from "@/lib/db";
import { amountLines } from "@/lib/amountLines";
import { formatAddress } from "@/lib/deliveryAddress";
import { cn, formatForex, formatInr } from "@/lib/format";
import { loadOrderForCustomer } from "@/lib/orderAccess";
import { toPublicStatus } from "@/lib/orderDto";
import { paymentFacts } from "@/lib/paymentFacts";
import { trackOpensOrders } from "@/lib/trackSetting";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Your order", robots: { index: false, follow: false } };

export default async function OrderPage({ params, searchParams }: { params: Promise<{ ref: string }>; searchParams: Promise<{ t?: string }> }) {
  const [{ ref }, { t }] = await Promise.all([params, searchParams]);
  const access = await loadOrderForCustomer(ref, t);
  if (!access) return <OrderAccessDenied />;
  const { order, token } = access;
  const s = toPublicStatus(order, access.reportTotalInr);
  const refund = paymentFacts(order); // the reference is shown here only, never in Track Order
  const deliverTo = s.fulfilment === "COURIER" ? formatAddress(order.kyc) : null; // like the refund reference: not in Track Order
  const q = `?t=${encodeURIComponent(token)}`;

  return (
    <main className="mx-auto max-w-3xl px-4 pb-16 pt-24 sm:px-6 lg:pt-28">
      <div className="rounded-[20px] border border-line bg-surface p-6 sm:p-8">
        <div className="flex items-start gap-3">
          {s.status === "CANCELLED" ? <XCircle className="mt-1 h-7 w-7 shrink-0 text-danger" /> : <CheckCircle2 className="mt-1 h-7 w-7 shrink-0 text-success" />}
          <div className="min-w-0">
            <h1 className="font-display text-2xl font-semibold">{s.status === "HANDED_OVER" ? "Order completed" : s.status === "CANCELLED" ? "Order cancelled" : "Order received"}</h1>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <span className="text-sm text-ink-muted">Order ID</span>
              <span className="num font-display text-lg font-semibold tracking-wide" data-testid="order-ref">
                {s.ref}
              </span>
              <CopyRef value={s.ref} />
            </div>
            {!trackOpensOrders() && s.status !== "HANDED_OVER" && s.status !== "CANCELLED" && (
              <p className="mt-2 text-sm text-ink-muted" data-testid="keep-link">
                Please bookmark this page. You need its link to pay or send documents later; Track Order shows only the status.
              </p>
            )}
          </div>
        </div>

        <div className="mt-6 rounded-2xl bg-accent-soft p-4" data-testid="next-step">
          <p className="text-xs font-semibold uppercase tracking-wide text-accent">Next step</p>
          <p className="mt-1 text-sm text-ink">{s.nextStep}</p>
          {s.rejectionReason && <p className="mt-2 text-sm text-danger">Reason: {s.rejectionReason}</p>}
          <div className="mt-3 flex flex-wrap gap-2">
            {s.canPay && (
              <Link href={`/order/${s.ref}/pay${q}`} className={buttonClass("primary", "md")} data-testid="pay-now">
                <CreditCard className="h-4 w-4" /> {s.paymentReported ? "Check your payment" : "Pay now"}
              </Link>
            )}
            {!s.canPay && s.paymentReported && (
              <Link href={`/order/${s.ref}/pay${q}`} className={buttonClass("secondary", "md")} data-testid="payment-details">
                <CreditCard className="h-4 w-4" /> {s.paymentReported === "CHECKING" ? "Payment details" : "Check your payment"}
              </Link>
            )}
            {s.extraReported && (
              <Link href={`/order/${s.ref}/pay${q}`} className={buttonClass("secondary", "md")} data-testid="extra-payment-details">
                <CreditCard className="h-4 w-4" /> Your other payment
              </Link>
            )}
            {s.needsKyc && (
              <Link href={`/order/${s.ref}/kyc${q}`} className={buttonClass(s.canPay ? "secondary" : "primary", "md")} data-testid="reupload-kyc">
                <Upload className="h-4 w-4" /> {s.kycRejected ? "Upload again" : "Upload documents"}
              </Link>
            )}
          </div>
        </div>

        {s.notices.length > 0 && (
          <ul className="mt-4 space-y-2 rounded-2xl bg-warn-soft p-4 text-sm text-ink" data-testid="order-notices">
            {s.notices.map((n) => (
              <li key={n}>{n}</li>
            ))}
            {refund.extraPayments.map(
              (e) =>
                e.returnReference && (
                  <li key={e.id} data-testid="extra-return-reference">
                    Reference of the returned {formatInr(e.amountInr, 0)}: <span className="num break-all font-semibold">{e.returnReference}</span>
                  </li>
                ),
            )}
            {refund.refundReference && (
              <li data-testid="refund-reference">
                Refund reference: <span className="num break-all font-semibold">{refund.refundReference}</span>
              </li>
            )}
          </ul>
        )}

        {s.needsAddress && <AddAddressForm orderRef={s.ref} token={token} />}

        {s.documentsOpen && (
          <OrderDocumentsLater
            orderRef={s.ref}
            order={{ side: s.side, purpose: order.purpose, fulfilment: s.fulfilment, grossInr: num(order.grossInr), usdEquivalent: num(order.usdEquivalent) }}
          />
        )}

        <div className="mt-8 grid gap-8 sm:grid-cols-2">
          <section aria-labelledby="tl">
            <h2 id="tl" className="mb-4 font-display text-base font-semibold">
              Status
            </h2>
            <Timeline steps={s.timeline} />
          </section>
          <section aria-labelledby="sum">
            <h2 id="sum" className="mb-4 font-display text-base font-semibold">
              Summary
            </h2>
            <dl className="space-y-2 text-sm">
              {s.lines.map((l) => (
                <div key={l.currency} className="flex justify-between">
                  <dt className="text-ink-muted">{s.side === "BUY" ? "Buying" : "Selling"}</dt>
                  <dd className="num font-medium">{formatForex(l.currency, l.forexAmount)}</dd>
                </div>
              ))}
              <div className="flex justify-between">
                <dt className="text-ink-muted">Purpose</dt>
                <dd>{purposeLabel(order.purpose)}</dd>
              </div>
              {order.destinationCountry && (
                <div className="flex justify-between">
                  <dt className="text-ink-muted">Destination</dt>
                  <dd>{countryName(order.destinationCountry)}</dd>
                </div>
              )}
              <div className="flex justify-between">
                <dt className="text-ink-muted">Fulfilment</dt>
                <dd>{s.fulfilment === "COURIER" ? "Courier" : "Store Pickup"}</dd>
              </div>
              {deliverTo && (
                <div className="flex justify-between gap-6">
                  <dt className="shrink-0 text-ink-muted">Deliver to</dt>
                  <dd className="min-w-0 text-right [overflow-wrap:anywhere]" data-testid="deliver-to">
                    {deliverTo}
                  </dd>
                </div>
              )}
              {amountLines({ side: s.side, totalInr: s.totalInr, completed: s.status === "HANDED_OVER", paid: s.paid ? refund : null }).map((l, i) => (
                <div key={l.label} className={cn("flex justify-between", l.strong && "text-base font-semibold", i === 0 && "border-t border-line pt-2")} data-testid="order-amount">
                  <dt className={l.strong ? undefined : "text-ink-muted"}>{l.label}</dt>
                  <dd className="num">{formatInr(l.inr, 0)}</dd>
                </div>
              ))}
            </dl>
            {!s.paid && <p className="mt-3 text-xs text-ink-muted">Rates are indicative and are locked only on payment / at the counter.</p>}
          </section>
        </div>
      </div>
    </main>
  );
}
