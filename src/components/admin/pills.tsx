import { AlertTriangle } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { FLAG_LABELS } from "@/lib/compliance";
import { cn, formatDateTime, formatInr } from "@/lib/format";
import type { OrderActions } from "@/lib/adminOrderActions";
import type { PaymentFacts } from "@/lib/paymentFacts";

const KYC: Record<string, { label: string; tone: "neutral" | "accent" | "warn" | "danger" | "success" }> = {
  NOT_SUBMITTED: { label: "Not submitted", tone: "neutral" },
  SUBMITTED: { label: "Submitted", tone: "warn" },
  APPROVED: { label: "Approved", tone: "success" },
  REJECTED: { label: "Rejected", tone: "danger" },
};
const PAY: Record<string, { label: string; tone: "neutral" | "accent" | "warn" | "danger" | "success" }> = {
  NOT_DUE: { label: "Not due", tone: "neutral" },
  PENDING: { label: "Pending", tone: "warn" },
  PAID: { label: "Paid", tone: "success" },
};
const STATUS: Record<string, { label: string; tone: "neutral" | "accent" | "warn" | "danger" | "success" }> = {
  PLACED: { label: "Placed", tone: "neutral" },
  KYC_SUBMITTED: { label: "KYC submitted", tone: "warn" },
  KYC_REJECTED: { label: "KYC rejected", tone: "danger" },
  KYC_APPROVED: { label: "KYC approved", tone: "accent" },
  PAYMENT_PENDING: { label: "Payment pending", tone: "warn" },
  PAID: { label: "Paid", tone: "accent" },
  DISPATCHED: { label: "Dispatched", tone: "accent" },
  HANDED_OVER: { label: "Completed", tone: "success" },
  CANCELLED: { label: "Cancelled", tone: "neutral" },
};

export const KycPill = ({ status }: { status: string }) => {
  const s = KYC[status] ?? { label: status, tone: "neutral" as const };
  return <Badge tone={s.tone}>{s.label}</Badge>;
};
/** `unverified`: PaymentFacts.unverifiedPayment, marked paid though no money is known to have come in */
export const PaymentPill = ({ status, mode, unverified }: { status: string; mode?: string | null; unverified: boolean }) => {
  if (unverified) return <Badge tone="danger">Simulated, not paid</Badge>;
  const s = PAY[status] ?? { label: status, tone: "neutral" as const };
  return <Badge tone={s.tone}>{s.label}{status === "PAID" && mode ? ` · ${mode.replace(/_/g, " ").toLowerCase()}` : ""}</Badge>;
};
export const StatusPill = ({ status, unverified }: { status: string; unverified: boolean }) => {
  if (unverified && status === "PAID") return <Badge tone="neutral">Payment missing</Badge>;
  const s = STATUS[status] ?? { label: status, tone: "neutral" as const };
  return <Badge tone={s.tone}>{s.label}</Badge>;
};
export const statusLabel = (s: string) => STATUS[s]?.label ?? s;

/** Whole rupees when there are no paise, so a balance is never shown rounded. */
export const formatMoney = (n: number) => formatInr(n, Number.isInteger(n) ? 0 : 2);

/** What staff must know about the money, next to the payment pill. Renders nothing for an ordinary order. */
export function MoneyBadges({ money: m }: { money: PaymentFacts & { documentsAtDoor: boolean } }) {
  const r = m.paymentReport;
  return (
    <>
      {r?.state === "CHECKING" && (
        <span className="inline-flex flex-wrap items-center gap-x-1.5 gap-y-0.5" data-testid="payment-to-check">
          <Badge tone="danger" className="!bg-danger !text-white">Payment to check</Badge>
          <span className="text-[11px] text-ink-muted num">
            {r.extra && <><strong className="text-danger">Another payment</strong>, order is already paid: </>}{r.amountInr === null ? <>customer says they paid, amount not stated,</> : <><strong className="text-ink">{formatMoney(r.amountInr)}</strong> reported</>} {formatDateTime(r.reportedAt)}
          </span>
        </span>
      )}
      {r?.state === "NOT_FOUND" && <Badge tone={r.extra ? "neutral" : "warn"}>{r.extra ? "Other reported payment not found" : "Reported payment not found"}</Badge>}
      {m.documentsAtDoor && !m.unverifiedPayment ? <Badge tone="accent">Documents at door</Badge> : m.paidKycPending && <Badge tone="warn">Paid, KYC pending</Badge>}
      {m.payerCheck === "MISMATCH" && <Badge tone="danger">Name mismatch</Badge>}
      {m.balanceDueInr > 0 && <Badge tone="danger" className="num">Balance due {formatMoney(m.balanceDueInr)}</Badge>}
      {m.excessPaidInr > 0 && <Badge tone="warn" className="num">Overpaid {formatMoney(m.excessPaidInr)}</Badge>}
      {m.refundDue && <Badge tone="danger" className="num">Refund due {formatMoney(m.refundDueInr)}</Badge>}
      {m.refundSentAt && <Badge tone="success" className="num">Refund sent {formatMoney(m.refundSentInr)}</Badge>}
      {m.extraToReturnInr > 0 && <Badge tone="danger" className="whitespace-normal num">Extra to return {formatMoney(m.extraToReturnInr)}</Badge>}
    </>
  );
}

/**
 * Wherever staff could release forex, or money, for an order marked paid by the earlier simulated payment. On a live
 * server such an order is blocked (paymentReceived.replacesSimulated); elsewhere this only warns. children: the way out.
 */
export function SimulatedPaymentWarning({ actions, refund = false, className, children }: { actions: OrderActions; refund?: boolean; className?: string; children?: React.ReactNode }) {
  if (!actions.simulatedPayment) return null;
  const real = actions.paymentReceived?.replacesSimulated ? actions.paymentReceived : null;
  return (
    <div role="note" data-testid="simulated-payment" className={cn("flex items-start gap-2 rounded-xl border border-danger/30 bg-danger/5 p-3 text-sm", className)}>
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-danger" aria-hidden="true" />
      <div className="min-w-0">
        {!real ? (
          <strong className="text-danger">Simulated payment. No money was received through the site. Check the bank before {refund ? "you refund anything" : "hand-over"}.</strong>
        ) : (
          <>
            <strong className="text-danger">Simulated payment. No money was received for this order.</strong>
            <p className="mt-0.5">
              {real.afterCancel ? "The order is cancelled and no refund is due. If a real payment did arrive, record it: the order then shows Refund due."
                : real.afterHandOver ? "The forex was handed over all the same. Check the shop's UPI app and bank. If a real payment is there, record it."
                : actions.release?.counterPayment ? "The order is blocked until a real payment is recorded: by UPI, or paid at the store during the hand-over."
                : "The order cannot be dispatched or handed over until a real payment is recorded."}
            </p>
          </>
        )}
        {children && <div className="mt-2 flex flex-wrap items-center gap-2 empty:hidden">{children}</div>}
      </div>
    </div>
  );
}

/** In the dispatch and hand-over dialogs: other money on this order, which does not stop the release. */
export function ExtraMoneyNotice({ money: m }: { money: Pick<PaymentFacts, "paymentReport" | "extraToReturnInr"> }) {
  const open = m.paymentReport?.extra && m.paymentReport.state === "CHECKING" ? m.paymentReport : null;
  if (!open && !m.extraToReturnInr) return null;
  return (
    <div role="note" data-testid="extra-money" className="flex items-start gap-2 rounded-xl border border-warn/20 bg-warn-soft p-3 text-sm">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warn" aria-hidden="true" />
      <div className="min-w-0">
        {m.extraToReturnInr > 0 && <p><strong>Extra payment of <span className="num">{formatMoney(m.extraToReturnInr)}</span> still to return.</strong></p>}
        {open && <p><strong>The customer reported another payment{open.amountInr !== null && <> of <span className="num">{formatMoney(open.amountInr)}</span></>}</strong> that nobody has checked yet.</p>}
        <p className="mt-0.5">This order itself is paid, so you can go on. The extra money stays listed on the order.</p>
      </div>
    </div>
  );
}

/** `fromRef`: LiveOrderDTO.savedFromRef */
export const ReturningBadge = ({ fromRef }: { fromRef: string | null }) =>
  fromRef && <span title={`KYC filled in from order ${fromRef}`}><Badge tone="accent">Returning customer</Badge></span>;

/** `passed`: OrderActions.departurePassed */
export const DepartureBadge = ({ passed }: { passed: string | null }) => passed && <Badge tone="danger">Departure date passed</Badge>;

export function FlagBadges({ flags }: { flags: string[] }) {
  const shown = flags.filter((f) => f !== "HIGH_VALUE");
  if (!shown.length) return <span className="text-ink-muted">-</span>;
  return (
    <div className="flex flex-wrap gap-1">
      {shown.map((f) => (
        <Badge key={f} tone="warn" className="!text-[11px]">
          {FLAG_LABELS[f] ?? f}
        </Badge>
      ))}
    </div>
  );
}
