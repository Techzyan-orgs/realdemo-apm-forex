import type { Metadata } from "next";
import Link from "next/link";
import { OrderAccessDenied } from "@/components/checkout/OrderAccessDenied";
import { PayForm } from "@/components/checkout/PayForm";
import { AnotherPayment, UpiPayment } from "@/components/checkout/UpiPayment";
import { UPI } from "@/config/upi";
import { countryName } from "@/data/countries";
import { num, prisma } from "@/lib/db";
import { addressFields, hasAddress, needsAddress } from "@/lib/deliveryAddress";
import { formatDateTime, formatInr } from "@/lib/format";
import { loadOrderForCustomer } from "@/lib/orderAccess";
import { toPublicStatus } from "@/lib/orderDto";
import { maskPan, panStep } from "@/lib/payIdentity";
import { paymentFacts, reportTotalChanged } from "@/lib/paymentFacts";
import { paymentProviderName } from "@/lib/payments";
import { qrShape } from "@/lib/qr";
import { savedForPayment } from "@/lib/savedDetails";
import { travelStep } from "@/lib/travelDetails";
import { upiLink } from "@/lib/upi";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Pay for your order", robots: { index: false, follow: false } };

const day = (d: Date | null) => d?.toISOString().slice(0, 10) ?? null;

export default async function PayPage({ params, searchParams }: { params: Promise<{ ref: string }>; searchParams: Promise<{ t?: string; edit?: string }> }) {
  const [{ ref }, { t, edit }] = await Promise.all([params, searchParams]);
  const access = await loadOrderForCustomer(ref, t);
  if (!access) return <OrderAccessDenied />;
  const { order, token, reportTotalInr } = access;
  const s = toPublicStatus(order, reportTotalInr);
  // the full PAN stays on the server: PayForm only gets the masked form
  const kyc = s.canPay ? await prisma.kycRecord.findUnique({ where: { orderId: order.id }, select: { pan: true, residentialStatus: true } }) : null;
  const kycSent = !!order.kyc && order.kyc.status !== "NOT_SUBMITTED";
  const travel = travelStep({ travelDate: day(order.travelDate), kycSubmitted: kycSent });
  const pan = panStep({ residentialStatus: kyc?.residentialStatus, panOnFile: kyc?.pan || order.pan });
  const askAddress = needsAddress(order);
  const saved = s.canPay && (pan.kind === "ASK" || askAddress) ? await savedForPayment(order) : null;
  const amountInr = num(order.totalInr);
  const provider = paymentProviderName();
  const { paymentReport: report, unverifiedPayment } = paymentFacts(order);
  const shownReport = report && { state: report.state, reportedAt: formatDateTime(report.reportedAt), amountInr: report.amountInr, totalChanged: reportTotalChanged(report, amountInr, reportTotalInr), reference: report.reference };
  // the details are on file, so a reload or the way back from the UPI app opens the QR code again
  const ready = s.canPay && provider === "upi" && !!order.paymentReportName && travel.kind === "ON_FILE" && !askAddress && pan.kind !== "ASK" && edit !== "1";
  // money may be on its way even if the order was cancelled or its KYC rejected after the QR code was shown
  const showUpi = ready || (!s.paid && (report?.state === "CHECKING" || (!!order.paymentReportName && !s.canPay)));
  const link = ready ? upiLink({ orderRef: order.ref, attempt: order.paymentAttempt }) : null;
  const here = `/order/${order.ref}/pay?t=${encodeURIComponent(token)}`;
  const closedNote = s.status === "KYC_REJECTED" ? "Please correct your documents and upload them again. You can pay as soon as they are sent." : s.status === "CANCELLED" ? "This order was cancelled. Please do not pay for it." : unverifiedPayment ? "We need to check the payment of this order with you first. Please do not pay again. Our team will contact you." : "This order cannot be paid online.";
  const back = `/order/${order.ref}?t=${encodeURIComponent(token)}`;

  return (
    <main className="mx-auto max-w-lg px-4 pb-16 pt-24 sm:px-6 lg:pt-28">
      <div className="rounded-[20px] border border-line bg-surface p-6 sm:p-8">
        <h1 className="font-display text-2xl font-semibold">{s.paid ? "Payment for" : "Pay for"} {order.ref}</h1>
        {s.paid && order.paymentReportName ? (
          <div className="mt-4 space-y-5">
            <p className="text-sm text-ink" data-testid="pay-unavailable">
              {s.status === "CANCELLED" ? "Your payment for this order is already recorded." : "This order is already paid."} <strong>Please do not pay again.</strong>
            </p>
            <AnotherPayment orderRef={order.ref} token={token} attempt={order.paymentAttempt} report={shownReport} />
          </div>
        ) : showUpi ? (
          <div className="mt-6 space-y-5">
            {ready && (
              <div className="rounded-2xl bg-accent-soft p-5">
                <p className="text-sm text-accent">Amount payable</p>
                <p className="num font-display text-3xl font-semibold text-ink" data-testid="pay-amount">
                  {formatInr(amountInr, 0)}
                </p>
              </div>
            )}
            <UpiPayment
              orderRef={order.ref}
              token={token}
              amountInr={amountInr}
              attempt={order.paymentAttempt}
              payerName={order.paymentReportName ?? ""}
              kycName={order.kyc?.fullName ?? ""}
              editHref={`${here}&edit=1`}
              upi={link ? { upiId: UPI.upiId, payeeName: UPI.payeeName, link, qr: qrShape(link) } : null}
              closedNote={ready ? null : closedNote}
              report={shownReport}
            />
          </div>
        ) : s.canPay && travel.kind === "PASSED" ? (
          <p className="mt-4 text-sm text-ink-muted" data-testid="pay-travel-passed">
            {travel.message}
          </p>
        ) : s.canPay ? (
          <div className="mt-6">
            <PayForm
              orderRef={order.ref}
              token={token}
              amountInr={amountInr}
              kycName={order.kyc?.fullName ?? ""}
              provider={provider}
              payerName={order.paymentReportName ?? ""}
              showUpiHref={here}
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
            {s.paid ? "This order is already paid." : closedNote}
          </p>
        )}
        <Link href={back} className="mt-6 inline-block text-sm font-medium text-accent underline underline-offset-2">
          Back to order status
        </Link>
      </div>
    </main>
  );
}
