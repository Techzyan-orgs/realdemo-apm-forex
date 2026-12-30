import type { AmountLine } from "@/lib/amountLines";
import { formatInr } from "@/lib/format";

/** Small right-aligned lines under the KYC form's buttons. */
export function AmountLines({ lines }: { lines: AmountLine[] }) {
  return (
    <div className="text-right text-xs text-ink-muted" data-testid="kyc-amount">
      {lines.map((l) => (
        <p key={l.label}>
          {l.label}: <span className="num font-medium text-ink">{formatInr(l.inr, 0)}</span>
        </p>
      ))}
    </div>
  );
}
