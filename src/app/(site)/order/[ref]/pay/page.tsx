import type { Metadata } from "next";
import Link from "next/link";
import { OrderAccessDenied } from "@/components/checkout/OrderAccessDenied";
import { PayForm } from "@/components/checkout/PayForm";
import { countryName } from "@/data/countries";
import { num, prisma } from "@/lib/db";
import { addressFields, hasAddress, needsAddress } from "@/lib/deliveryAddress";
import { loadOrderForCustomer } from "@/lib/orderAccess";
import { toPublicStatus } from "@/lib/orderDto";
import { maskPan, panStep } from "@/lib/payIdentity";
import { paymentProvider } from "@/lib/payments";
import { savedForPayment } from "@/lib/savedDetails";
import { travelStep } from "@/lib/travelDetails";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Pay for your order", robots: { index: false, follow: false } };

const day = (d: Date | null) => d?.toISOString().slice(0, 10) ?? null;

export default async function PayPage({ params, searchParams }: { params: Promise<{ ref: string }>; searchParams: Promise<{ t?: string }> }) {
  const [{ ref }, { t }] = await Promise.all([params, searchParams]);
  const access = await loadOrderForCustomer(ref, t);
  if (!access) return <OrderAccessDenied />;
  const { order, token } = access;
  const s = toPublicStatus(order);
  // the full PAN stays on the server: PayForm only gets the masked form
  const kyc = s.canPay ? await prisma.kycRecord.findUnique({ where: { orderId: order.id }, select: { pan: true, residentialStatus: true } }) : null;
  const kycSent = !!order.kyc && order.kyc.status !== "NOT_SUBMITTED";
  const travel = travelStep({ travelDate: day(order.travelDate), kycSubmitted: kycSent });
  const pan = panStep({ residentialStatus: kyc?.residentialStatus, panOnFile: kyc?.pan || order.pan });
  const askAddress = needsAddress(order);
  const saved = s.canPay && (pan.kind === "ASK" || askAddress) ? await savedForPayment(order) : null;
  const back = `/order/${order.ref}?t=${encodeURIComponent(token)}`;

  return (
    <main className="mx-auto max-w-lg px-4 pb-16 pt-24 sm:px-6 lg:pt-28">
      <div className="rounded-[20px] border border-line bg-surface p-6 sm:p-8">
        <h1 className="font-display text-2xl font-semibold">Pay for {order.ref}</h1>
        {s.canPay && travel.kind === "PASSED" ? (
          <p className="mt-4 text-sm text-ink-muted" data-testid="pay-travel-passed">
            {travel.message}
          </p>
        ) : s.canPay ? (
          <div className="mt-6">
            <PayForm
              orderRef={order.ref}
              token={token}
              amountInr={num(order.totalInr)}
              kycName={order.kyc?.fullName ?? ""}
              provider={paymentProvider().name}
              kycHref={s.needsKyc ? `/order/${order.ref}/kyc?t=${encodeURIComponent(token)}` : null}
              fulfilment={s.fulfilment}
              travel={travel.kind === "ASK" ? { destination: countryName(order.destinationCountry), pickupDate: day(order.pickupDate) } : null}
              askAddress={askAddress}
              panStep={pan}
              savedPan={saved?.pan && pan.kind === "ASK" ? { masked: maskPan(saved.pan), version: saved.version } : null}
              savedAddress={saved && askAddress && hasAddress(saved.address) ? addressFields(saved.address) : null}
            />
          </div>
        ) : (
          <p className="mt-4 text-sm text-ink-muted" data-testid="pay-unavailable">
            {s.paid ? "This order is already paid." : s.status === "KYC_REJECTED" ? "Please correct your documents and upload them again. You can pay as soon as they are sent." : "This order cannot be paid online."}
          </p>
        )}
        <Link href={back} className="mt-6 inline-block text-sm font-medium text-accent underline underline-offset-2">
          Back to order status
        </Link>
      </div>
    </main>
  );
}
