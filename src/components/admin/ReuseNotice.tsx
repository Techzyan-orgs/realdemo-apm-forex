import { AlertTriangle, History } from "lucide-react";
import { COMPLIANCE } from "@/config/compliance";
import type { OrderReuse } from "@/lib/adminOrderDetail";
import { cn } from "@/lib/format";

/** The earlier order, found through Order History. */
const OrderLink = ({ orderRef }: { orderRef: string }) => (
  <a href={`/admin/history?q=${encodeURIComponent(orderRef)}`} target="_blank" rel="noopener" className="font-semibold text-accent num hover:underline">
    {orderRef}
    <span className="sr-only"> (opens in a new tab)</span>
  </a>
);

/** Returning customer: where the details came from, and what staff still have to check. Renders nothing for other orders. */
export function ReuseNotice({ reuse, className }: { reuse: OrderReuse | null; className?: string }) {
  if (!reuse) return null;
  const { detailsFromRef, documentCount, oldAddressProof, approved } = reuse;
  return (
    <div className={cn("flex flex-col gap-1 rounded-lg border border-accent/20 bg-accent-soft px-3 py-2", className)} data-testid="reuse-notice">
      <p className="flex items-start gap-2">
        <History className="mt-0.5 h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
        <span>
          {detailsFromRef && <>The customer filled in this KYC from their earlier order <OrderLink orderRef={detailsFromRef} />. </>}
          {documentCount > 0
            ? `${documentCount} document${documentCount === 1 ? " was" : "s were"} not uploaded for this order.${approved ? "" : ` Check that ${documentCount === 1 ? "it is" : "they are"} still valid.`}`
            : "All documents were uploaded for this order."}
        </span>
      </p>
      {oldAddressProof && (
        <p className="flex items-start gap-2 font-medium text-danger">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          The address proof is more than {COMPLIANCE.kyc.addressProofMonths} months old. A utility bill must be newer.
        </p>
      )}
    </div>
  );
}
