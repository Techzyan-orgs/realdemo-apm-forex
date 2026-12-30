"use client";
import { useRouter } from "next/navigation";
import { useState, useSyncExternalStore } from "react";
import { clearKycDraft, loadKycDraft } from "@/lib/kycDraft";
import type { KycValues } from "@/lib/kycValidation";
import { KycForm, type KycFormOrder, type StoreOpt, type SubmitResult } from "./KycForm";

type Props = {
  orderRef: string;
  token: string;
  order: KycFormOrder;
  stores: StoreOpt[];
  existingDocs: string[];
  initialValues: Partial<KycValues>;
  /** first KYC for an order placed with "Skip": prefill what was typed at checkout in this tab */
  restoreTyped: boolean;
  /** masked PAN from the payment page or an earlier KYC */
  panOnFile: string | null;
  /** a rejected KYC may correct it; the first KYC may not replace the one given at payment */
  panChangeable: boolean;
};

const noop = () => () => {};
/** filled in by the form itself, so not a sign that the customer typed anything */
const PRESET = new Set(["nationality", "residential_status", "destination_country", "travel_date", "store_id", "pickup_date", "prior_lrs_inr"]);

/** Late / re-submitted KYC for an existing order (token-gated). */
export function ResubmitKyc(props: Props) {
  // the typed details live in sessionStorage, so the form can only be built in the browser
  const isClient = useSyncExternalStore(noop, () => true, () => false);
  if (props.restoreTyped && !isClient) return <div className="h-96" aria-busy="true" />;
  return <ResubmitForm {...props} />;
}

function ResubmitForm({ orderRef, token, order, stores, existingDocs, initialValues, restoreTyped, panOnFile, panChangeable }: Props) {
  const router = useRouter();
  const [typed] = useState(() => {
    const kept = restoreTyped ? loadKycDraft(orderRef) : null;
    // the PAN given at payment wins over one typed at checkout
    if (kept && panOnFile) delete kept.pan;
    return kept;
  });
  const submit = async (fd: FormData): Promise<SubmitResult> => {
    fd.set("token", token);
    try {
      const res = await fetch(`/api/orders/${orderRef}/kyc`, { method: "POST", body: fd });
      const j = await res.json().catch(() => null);
      if (!res.ok) return { ok: false, message: j?.error?.message ?? "Could not submit KYC.", fields: j?.error?.fields };
      clearKycDraft(orderRef);
      router.push(j.redirect);
      router.refresh();
      return { ok: true };
    } catch {
      return { ok: false, message: "Network error - please try again." };
    }
  };
  const restored = typed && Object.keys(typed).some((k) => !PRESET.has(k));
  return (
    <>
      {restored && (
        <p role="status" className="mb-5 rounded-xl bg-accent-soft p-3 text-sm text-ink" data-testid="kyc-restored">
          We filled in the details you typed at checkout. Please check them, then add your documents and declarations.
        </p>
      )}
      <KycForm mode="resubmit" order={order} stores={stores} existingDocs={existingDocs} initialValues={{ ...initialValues, ...typed }} submit={submit} panOnFile={panOnFile} panChangeable={panChangeable} />
    </>
  );
}
