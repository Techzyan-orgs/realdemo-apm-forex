import { AlertTriangle } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { FLAG_LABELS } from "@/lib/compliance";
import { cn, formatDateTime, formatInr } from "@/lib/format";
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
export const PaymentPill = ({ status, mode }: { status: string; mode?: string | null }) => {
  const s = PAY[status] ?? { label: status, tone: "neutral" as const };
  return <Badge tone={s.tone}>{s.label}{status === "PAID" && mode ? ` · ${mode.replace(/_/g, " ").toLowerCase()}` : ""}</Badge>;
};
export const StatusPill = ({ status }: { status: string }) => {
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
            <strong className="text-ink">{formatMoney(r.amountInr)}</strong> reported {formatDateTime(r.reportedAt)}
          </span>
        </span>
      )}
      {r?.state === "NOT_FOUND" && <Badge tone="warn">Reported payment not found</Badge>}
      {m.documentsAtDoor ? <Badge tone="accent">Documents at door</Badge> : m.paidKycPending && <Badge tone="warn">Paid, KYC pending</Badge>}
      {m.payerCheck === "MISMATCH" && <Badge tone="danger">Name mismatch</Badge>}
      {m.balanceDueInr > 0 && <Badge tone="danger" className="num">Balance due {formatMoney(m.balanceDueInr)}</Badge>}
      {m.excessPaidInr > 0 && <Badge tone="warn" className="num">Overpaid {formatMoney(m.excessPaidInr)}</Badge>}
      {m.refundDue && <Badge tone="danger" className="num">Refund due {formatMoney(m.refundDueInr)}</Badge>}
      {m.refundSentAt && <Badge tone="success" className="num">Refund sent {formatMoney(m.refundSentInr)}</Badge>}
    </>
  );
}

/** `show`: OrderActions.simulatedPayment. Wherever staff could release forex, or money, for an order paid before UPI payments. */
export const SimulatedPaymentWarning = ({ show, refund = false, className }: { show: boolean; refund?: boolean; className?: string }) =>
  show && (
    <p role="note" className={cn("flex items-start gap-2 rounded-xl border border-danger/30 bg-danger/5 p-3 text-sm text-danger", className)}>
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <strong>Simulated payment. No money was received through the site. Check the bank before {refund ? "you refund anything" : "hand-over"}.</strong>
    </p>
  );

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
