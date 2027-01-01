"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, ExternalLink, Phone, RotateCw } from "lucide-react";
import { CustomerLink } from "@/components/admin/CustomerLink";
import { DoorCheckLink } from "@/components/admin/DoorCheck";
import { DocumentGallery } from "@/components/admin/DocumentGallery";
import { CancelOrder, OrderMoneyActions } from "@/components/admin/OrderMoneyActions";
import { ExtraPaymentsPanel, PaymentButtons, PaymentReportPanel, UnreportedPayment, usePaymentCheck } from "@/components/admin/PaymentCheck";
import { DepartureBadge, formatMoney, KycPill, MoneyBadges, PaymentPill, ReturningBadge, SimulatedPaymentWarning } from "@/components/admin/pills";
import { ReuseNotice } from "@/components/admin/ReuseNotice";
import { Button } from "@/components/ui/Button";
import type { OrderDrawerDTO } from "@/lib/adminOrderDetail";
import {
  cn,
  formatDate,
  formatDateTime,
  formatInr,
  formatNumber,
  formatRate,
} from "@/lib/format";

/** Loads one order's details when mounted, and again (quietly, in place) when refreshKey changes. A failed load is tried again when retryKey changes. */
export function OrderDrawer({
  orderId,
  orderRef,
  refreshKey,
  retryKey,
}: {
  orderId: string;
  orderRef: string;
  refreshKey: string;
  retryKey: number;
}) {
  const [order, setOrder] = useState<OrderDrawerDTO | null>(null);
  const [failed, setFailed] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const started = useRef(0);
  const applied = useRef(0);

  const load = useCallback(async () => {
    const seq = ++started.current;
    let next: OrderDrawerDTO | null = null;
    try {
      const r = await fetch(`/api/admin/orders/${orderId}/drawer`, { cache: "no-store" });
      if (r.ok) next = (await r.json()).order;
    } catch {
      /* offline: reported below */
    }
    if (seq < applied.current) return; // a newer answer is already on screen
    applied.current = seq;
    if (next) setOrder(next);
    setFailed(!next);
  }, [orderId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on open and on every refresh
    void load();
  }, [load, refreshKey]);

  const failedNow = useRef(false);
  useEffect(() => {
    failedNow.current = failed;
  }, [failed]);
  useEffect(() => {
    // the dashboard is reachable again
    if (failedNow.current) void load();
  }, [load, retryKey]);

  const retry = () => {
    setFailed(false);
    box.current?.focus(); // the retry button is about to disappear
    void load();
  };

  return (
    <div ref={box} tabIndex={-1} className="p-3 outline-none @2xl:p-4" data-testid="order-drawer">
      {failed && (
        <div
          role="alert"
          className={cn(
            "flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-danger/20 bg-danger/5 px-3 py-2 text-sm text-danger",
            order && "mb-3",
          )}
        >
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
          {order
            ? "Could not refresh these details. They may be out of date."
            : "Could not load the order details."}
          <Button size="sm" variant="secondary" onClick={retry}>
            <RotateCw className="h-3.5 w-3.5" /> Try again
          </Button>
        </div>
      )}
      {order ? (
        <Details order={order} />
      ) : (
        !failed && (
          <div role="status">
            <span className="sr-only">Loading details for order {orderRef}</span>
            <div aria-hidden="true" className="grid animate-pulse gap-3 @2xl:grid-cols-2 @4xl:grid-cols-3">
              {[0, 1, 2].map((i) => (
                <div key={i} className="h-72 rounded-xl bg-ink/5" />
              ))}
            </div>
          </div>
        )
      )}
    </div>
  );
}

function Details({ order: o }: { order: OrderDrawerDTO }) {
  const buy = o.side === "BUY";
  const { charges: c, kyc, payment, money, actions } = o;
  const check = usePaymentCheck(o);
  const unverified = money.unverifiedPayment;
  const moneyBadges = !!money.paymentReport || money.paidKycPending || money.payerCheck === "MISMATCH" || money.balanceDueInr > 0 || money.excessPaidInr > 0 || money.refundDue || !!money.refundSentAt || money.extraToReturnInr > 0;
  const docs = o.documents.filter((d) => !d.superseded);
  const replaced = o.documents.length - docs.length;
  const submitted = kyc.status !== "NOT_SUBMITTED";

  return (
    <div className="grid items-start gap-3 @2xl:grid-cols-2 @4xl:grid-cols-3">
      <SimulatedPaymentWarning actions={actions} refund={money.refundDue} className="@2xl:col-span-2 @4xl:col-span-3">
        {unverified && !money.paymentReport && <PaymentButtons check={check} />}
      </SimulatedPaymentWarning>
      <PaymentReportPanel order={o} check={check} className="@2xl:col-span-2 @4xl:col-span-3" />
      <ExtraPaymentsPanel order={o} extras={money.extraPayments} check={check} className="@2xl:col-span-2 @4xl:col-span-3" />
      {check.dialog}
      <div className="flex min-w-0 flex-col gap-3">
        <Section title="Customer" right={<ReturningBadge fromRef={o.reuse?.detailsFromRef ?? null} />}>
          <Fields
            rows={[
              ["Name", o.customerName],
              [
                "Mobile",
                <a
                  key="tel"
                  href={`tel:${o.mobile}`}
                  className="inline-flex items-center gap-1 text-accent num hover:underline"
                >
                  <Phone className="h-3 w-3" aria-hidden="true" /> {o.mobile}
                </a>,
              ],
              ["Email", o.email],
            ]}
          />
          <div className="mt-3 empty:hidden"><CustomerLink order={o} /></div>
        </Section>
        <Section title={o.fulfilment === "COURIER" ? "Trip & courier" : buy ? "Trip & pickup" : "Store visit"}>
          <Fields
            rows={[
              ["Placed", o.createdAt && formatDateTime(o.createdAt)],
              ["Purpose", o.purposeLabel],
              ...(buy
                ? ([
                    ["Destination", o.destinationName],
                    [
                      "Travel date",
                      o.travelDate && (
                        <span className="inline-flex flex-wrap items-center gap-1.5">
                          {formatDate(o.travelDate)} <DepartureBadge passed={actions.departurePassed} />
                        </span>
                      ),
                    ],
                    ["Return date", o.returnDate && formatDate(o.returnDate)],
                    ["Ticket / PNR", o.ticketNumber],
                  ] as Row[])
                : []),
              ...(o.fulfilment === "COURIER"
                ? ([
                    ["Deliver to", o.deliveryAddress ?? "No address given yet"],
                    ["Courier", o.courier.name ?? "Not dispatched yet"],
                    ...(o.courier.name
                      ? ([
                          ["AWB", o.courier.awb],
                          [
                            "Dispatched",
                            o.courier.dispatchedAt && formatDateTime(o.courier.dispatchedAt),
                          ],
                        ] as Row[])
                      : []),
                  ] as Row[])
                : ([
                    ["Store", o.store && `${o.store.name}, ${o.store.address}`],
                    [buy ? "Pickup date" : "Visit date", o.pickupDate && formatDate(o.pickupDate)],
                  ] as Row[])),
              ...(o.handedOverAt
                ? ([["Handed over", formatDateTime(o.handedOverAt)]] as Row[])
                : []),
            ]}
          />
        </Section>
      </div>

      <Section title={buy ? "Order · Buy" : "Order · Sell"}>
        <table className="w-full num">
          <thead className="text-left text-[11px] text-ink-muted">
            <tr>
              <th scope="col" className="pb-1 font-medium">Amount</th>
              <th scope="col" className="pb-1 text-right font-medium">Rate</th>
              <th scope="col" className="pb-1 text-right font-medium">INR</th>
            </tr>
          </thead>
          <tbody>
            {o.lines.map((l) => (
              <tr key={l.currency} className="border-t border-line">
                <td className="py-1.5 font-medium">
                  {l.currency} {formatNumber(l.forexAmount)}
                </td>
                <td className="py-1.5 text-right text-ink-muted">{formatRate(l.rate)}</td>
                <td className="py-1.5 text-right">{formatInr(l.inrAmount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <dl className="mt-1 grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 border-t border-line pt-2 num">
          {(
            [
              ["Service charge", c.serviceChargeInr],
              ["GST", c.gstInr],
              ["TCS", c.tcsInr],
            ] as const
          ).map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="text-ink-muted">{k}</dt>
              <dd className="text-right">{formatInr(v)}</dd>
            </div>
          ))}
          <dt className="font-semibold">{!buy ? "Total receivable" : money.amountPaidInr === null ? "Total payable" : "Order total"}</dt>
          <dd className="text-right text-base font-bold">{formatInr(c.totalInr, 0)}</dd>
        </dl>
      </Section>

      <div className="flex min-w-0 flex-col gap-3 @2xl:col-span-2 @2xl:grid @2xl:grid-cols-2 @4xl:col-span-1 @4xl:flex">
        <Section title="KYC" right={<KycPill status={kyc.status} />}>
          {kyc.rejectionReason && (
            <p className="mb-2 rounded-lg bg-danger/5 px-2.5 py-1.5 text-danger">
              Rejected: {kyc.rejectionReason}
            </p>
          )}
          <ReuseNotice reuse={o.reuse} className="mb-2" />
          {submitted ? (
            <Fields
              rows={[
                ["PAN", kyc.panMasked],
                ["Passport", kyc.passportMasked],
                ["Passport expiry", kyc.passportExpiry && formatDate(kyc.passportExpiry)],
                ["Residency", kyc.residentialStatus],
                [
                  "Submitted",
                  kyc.submittedAt &&
                    `${formatDateTime(kyc.submittedAt)}${kyc.enteredBy === "STAFF" ? " (by staff)" : ""}`,
                ],
                ...(kyc.reviewedAt
                  ? ([["Reviewed", formatDateTime(kyc.reviewedAt)]] as Row[])
                  : []),
                ["Originals sighted", kyc.originalsSighted ? "Yes" : "Not yet"],
              ]}
            />
          ) : (
            <p className="text-ink-muted">
              {!money.documentsAtDoor
                ? "The customer has not submitted KYC yet."
                : actions.doorCheck === "DETAILS"
                  ? "No online KYC. The courier saw the originals and collected the photocopies."
                  : "No online KYC. The courier checks the originals and collects photocopies at the door."}
            </p>
          )}
          {actions.doorCheck && (
            <div className="mt-3">
              <DoorCheckLink orderId={o.id} orderRef={o.ref} step={actions.doorCheck} />
            </div>
          )}
          <a
            href={`/admin/orders/${o.id}/kyc`}
            target="_blank"
            rel="noopener"
            className="mt-3 inline-flex items-center gap-1 font-medium text-accent hover:underline"
          >
            Open full KYC page
            <ExternalLink className="h-3 w-3" aria-label="(opens in a new tab)" />
          </a>
        </Section>
        <Section
          title={buy ? "Payment" : "Payout"}
          right={<PaymentPill status={payment.status} unverified={unverified} />}
        >
          {moneyBadges && (
            <div className="mb-2 flex flex-wrap gap-1">
              <MoneyBadges money={money} />
            </div>
          )}
          {actions.confirmPayer && (
            <div className="mb-2 rounded-lg bg-danger/5 px-2.5 py-1.5">
              <p className="text-danger">Paid by {actions.confirmPayer.payerName}, but the KYC name is {actions.confirmPayer.kycName}.</p>
              <p className="mt-1">Same person, spelled differently: confirm it. Someone else paid: cancel the order, which then shows Refund due.</p>
            </div>
          )}
          <Fields
            rows={unverified ? [["Received", "Nothing. The payment was simulated."], ["Simulated on", payment.paidAt && formatDateTime(payment.paidAt)]] : [
              ["Mode", modeLabel(payment.mode ?? o.payout?.mode)],
              ...(buy
                ? ([
                    ...(money.amountPaidInr !== null
                      ? ([["Amount paid", formatMoney(money.amountPaidInr)]] as Row[])
                      : []),
                    [
                      "Payer",
                      money.payerCheck === "MISMATCH_CONFIRMED"
                        ? `${payment.payerName} (name differs, confirmed by staff)`
                        : payment.payerName,
                    ],
                    ["Payer account", payment.payerAccount],
                  ] as Row[])
                : ([["Bank account", o.payout?.accountMasked]] as Row[])),
              ["Reference", payment.reference],
              ...(payment.paidAt
                ? ([["Paid", formatDateTime(payment.paidAt)]] as Row[])
                : []),
              ...(money.refundSentAt
                ? ([
                    ["Refund sent", `${formatMoney(money.refundSentInr)} · ${formatDateTime(money.refundSentAt)}`],
                    ["Refund ref.", money.refundReference],
                    ["Recorded by", money.refundSentBy],
                  ] as Row[])
                : []),
            ]}
          />
          <div className="mt-3 flex flex-wrap gap-1.5 empty:hidden">
            <OrderMoneyActions order={o} />
          </div>
          {check.received && !money.paymentReport && !unverified && !money.extraPayments.length && <div className="mt-3"><UnreportedPayment check={check} /></div>}
        </Section>
      </div>

      <Section title={`Documents (${docs.length})`} className="@2xl:col-span-2">
        <DocumentGallery orderId={o.id} docs={docs} compact />
        {replaced > 0 && (
          <p className="mt-2 text-ink-muted">
            {replaced} replaced {replaced === 1 ? "file is" : "files are"} on the KYC page.
          </p>
        )}
      </Section>

      <Section title="Timeline" className="@2xl:col-span-2 @4xl:col-span-1">
        <ol className="relative ml-1 border-l border-line">
          {o.events.map((e) => (
            <li key={e.id} className="relative mb-2.5 ml-3.5 last:mb-0">
              <span
                className="absolute top-1.5 -left-[18px] h-2 w-2 rounded-full bg-accent"
                aria-hidden="true"
              />
              <p>{e.message}</p>
              <p className="text-[11px] text-ink-muted">
                {e.at ? formatDateTime(e.at) : ""} · {e.actor.toLowerCase()}
              </p>
            </li>
          ))}
        </ol>
      </Section>

      {(actions.release || actions.cancel) && (
        <div className="flex flex-wrap items-center justify-between gap-2 @2xl:col-span-2 @4xl:col-span-3">
          <p className="text-ink-muted">
            {actions.release && <>Next step: <span className="font-medium text-ink">{actions.release.note}</span></>}
          </p>
          <CancelOrder order={o} />
        </div>
      )}
    </div>
  );
}

type Row = [label: string, value: React.ReactNode];

/** "CARD_OR_UPI_AT_STORE" -> "Card or upi at store", as on the payment pill */
const modeLabel = (m: string | null | undefined) =>
  m ? m[0] + m.slice(1).replace(/_/g, " ").toLowerCase() : null;

function Section({
  title,
  right,
  className,
  children,
}: {
  title: string;
  right?: React.ReactNode;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <section className={cn("min-w-0 rounded-xl border border-line bg-surface p-3", className)}>
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-accent">{title}</h3>
        {right}
      </div>
      {children}
    </section>
  );
}

function Fields({ rows }: { rows: Row[] }) {
  return (
    <dl className="grid grid-cols-[104px_minmax(0,1fr)] gap-x-3 gap-y-1">
      {rows.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-ink-muted">{k}</dt>
          <dd className="font-medium break-words">{v || "-"}</dd>
        </div>
      ))}
    </dl>
  );
}
