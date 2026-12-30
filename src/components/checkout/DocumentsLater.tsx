"use client";
/** "Submit your documents later" notices for orders placed without KYC (checkout step + order page). */
import { FileText } from "lucide-react";
import { useSyncExternalStore } from "react";
import { documentLabel, requiredDocuments, residencyFromLabel, type Fulfilment } from "@/lib/compliance";
import { parseKycDraft, readKycDraftRaw } from "@/lib/kycDraft";
import type { KycValues } from "@/lib/kycValidation";

type OrderFacts = { side: "BUY" | "SELL"; purpose: string; fulfilment: Fulfilment; grossInr: number; usdEquivalent: number };
type Answers = Pick<KycValues, "residential_status" | "visa_status" | "address_differs_from_passport">;

/** The documents this customer needs, from the order and whatever they have answered so far. */
export function DocumentsLaterList({ order, values }: { order: OrderFacts; values: Answers }) {
  const docs = requiredDocuments({
    ...order,
    residency: residencyFromLabel(values.residential_status),
    visaStatus: values.visa_status,
    addressDiffersFromPassport: !!values.address_differs_from_passport,
  }).map(documentLabel);
  if (order.side === "BUY" && !values.visa_status) docs.push(`${documentLabel("VISA")}, if you hold one`);
  return (
    <ul className="mt-2 grid gap-x-6 gap-y-1.5 text-sm text-ink-muted sm:grid-cols-2" data-testid="documents-later-list">
      {docs.map((label) => (
        <li key={label} className="flex gap-2">
          <FileText className="mt-0.5 h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
          <span>{label}</span>
        </li>
      ))}
    </ul>
  );
}

const noop = () => () => {};

/** Order page, after "Skip and place order". Uses the answers kept in this tab, if there are any. */
export function OrderDocumentsLater({ orderRef, order, paid }: { orderRef: string; order: OrderFacts; paid: boolean }) {
  const raw = useSyncExternalStore(noop, () => readKycDraftRaw(orderRef), () => null);
  return (
    <div role="status" className="mt-4 rounded-2xl border border-line p-4 text-sm" data-testid="documents-later">
      <p className="font-semibold text-ink">Your documents are still to be submitted</p>
      <p className="mt-1 text-ink">
        You placed this order without KYC. Use &quot;Complete KYC online&quot; to submit the documents below.{" "}
        {paid ? "Your payment is received, but your forex is dispatched only after KYC approval." : "You can pay before or after that. Your forex is dispatched only after KYC approval and payment."}
      </p>
      <DocumentsLaterList order={order} values={parseKycDraft(raw) ?? {}} />
    </div>
  );
}
