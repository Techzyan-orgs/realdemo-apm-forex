"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { ClipboardCheck } from "lucide-react";
import { postJson } from "@/components/admin/OrderActionDialogs";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import type { DoorCheckStep } from "@/lib/adminOrderActions";

/** First step for a courier order dispatched without KYC: what the courier confirmed at the door. */
export function DoorCheck({ orderId, orderRef, documents }: { orderId: string; orderRef: string; documents: string[] }) {
  const router = useRouter();
  const toast = useToast();
  const [seen, setSeen] = useState(false);
  const [collected, setCollected] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const { ok, json } = await postJson(`/api/admin/orders/${orderId}/door-check`, { originals_seen: seen, photocopies_collected: collected });
    setBusy(false);
    if (!ok) return setError(json.error?.message ?? "Not saved");
    toast({ title: `Door check recorded - ${orderRef}`, description: "Now enter the KYC details and upload the photocopies.", tone: "success" });
    router.refresh();
  }
  return (
    <form onSubmit={submit} className="flex flex-col gap-3 text-sm" data-testid="door-check">
      <p>Ask the courier about these documents before the forex is handed over:</p>
      <ul className="list-disc pl-5 text-ink-muted">
        {documents.map((d) => <li key={d}>{d}</li>)}
      </ul>
      <label className="flex items-start gap-2">
        <input type="checkbox" className="mt-0.5" checked={seen} onChange={(e) => setSeen(e.target.checked)} />
        The courier saw the originals, and they belong to the traveller
      </label>
      <label className="flex items-start gap-2">
        <input type="checkbox" className="mt-0.5" checked={collected} onChange={(e) => setCollected(e.target.checked)} />
        The courier collected the photocopies
      </label>
      <p aria-live="polite" className="text-danger empty:hidden">{error}</p>
      <div>
        <Button type="submit" disabled={busy || !seen || !collected}>{busy ? "Saving…" : "Record door check"}</Button>
      </div>
    </form>
  );
}

const STEP: Record<DoorCheckStep, string> = { RECORD: "Record door check", DETAILS: "Enter KYC details", APPROVE: "Review and approve KYC" };

/** The next step of such an order, for the live list and the drawer. The work itself is on the KYC page. */
export function DoorCheckLink({ orderId, orderRef, step }: { orderId: string; orderRef: string; step: DoorCheckStep }) {
  return (
    <a
      href={`/admin/orders/${orderId}/kyc${step === "APPROVE" ? "" : "#door-check"}`}
      target="_blank"
      rel="noopener"
      aria-label={`${STEP[step]} for ${orderRef} (opens in a new tab)`}
      className="inline-flex h-8 items-center gap-1 rounded-lg bg-accent px-2.5 text-xs font-medium text-white hover:bg-accent/90"
    >
      <ClipboardCheck className="h-3.5 w-3.5" aria-hidden="true" /> {STEP[step]}
    </a>
  );
}
