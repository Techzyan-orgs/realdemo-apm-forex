"use client";
import { useRouter } from "next/navigation";
import { useState, useSyncExternalStore } from "react";
import { ADDRESS_KEYS } from "@/lib/deliveryAddress";
import { clearKycDraft, loadKycDraft } from "@/lib/kycDraft";
import type { MaskedOnFile } from "@/lib/kycPrefill";
import type { KycValues } from "@/lib/kycValidation";
import { KycForm, type KycFormOrder, type StoreOpt, type SubmitResult, type UnlockResult } from "./KycForm";
import { loadSavedDetails } from "./loadSavedDetails";
import { useOtpStep } from "./useOtpStep";

type Props = {
  orderRef: string;
  token: string;
  order: KycFormOrder;
  stores: StoreOpt[];
  existingDocs: string[];
  initialValues: Partial<KycValues>;
  /** first KYC for an order placed with "Skip": prefill what was typed at checkout in this tab */
  restoreTyped: boolean;
  /** masked numbers from the payment page (PAN) or an earlier KYC */
  onFile: MaskedOnFile;
  /** the first KYC may not replace the PAN given at payment; after a rejection it can be corrected */
  panLocked: boolean;
  /** the PAN on file is a saved one that was used at payment */
  panFromSaved: boolean;
  /** a rejected KYC being sent again */
  own: { name: string; reusedDocs: string[] } | null;
  /** already dispatched to the address on file: shown, not editable */
  addressLocked: boolean;
  /** offer returning customers their saved details (first KYC of the order only) */
  savedDetails: boolean;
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

function ResubmitForm({ orderRef, token, order, stores, existingDocs, initialValues, restoreTyped, onFile, panLocked, panFromSaved, own, addressLocked, savedDetails }: Props) {
  const router = useRouter();
  const otp = useOtpStep();
  const unlockSaved = async (): Promise<UnlockResult> => {
    const proof = await otp.verify(order.mobile, "saved", orderRef);
    if (!proof) return null;
    const { result, proofUsable } = await loadSavedDetails(order.mobile, proof, { ref: orderRef, token });
    otp.finish({ usable: proofUsable });
    return result;
  };
  const [typed] = useState(() => {
    const kept = restoreTyped ? loadKycDraft(orderRef) : null;
    // the PAN given at payment wins over one typed at checkout
    if (kept && onFile.pan) delete kept.pan;
    // so do the travel details given there, all three together
    if (kept && initialValues.travel_date) for (const k of ["travel_date", "return_date", "ticket_pnr_or_number"] as const) delete kept[k];
    if (kept && initialValues.address_line1) for (const k of ADDRESS_KEYS) delete kept[k];
    return kept;
  });
  const submit = async (fd: FormData): Promise<SubmitResult> => {
    fd.set("token", token);
    if (fd.has("saved")) {
      const proof = await otp.verify(order.mobile, "kyc", orderRef); // the code entered a moment ago still counts
      if (!proof) return { ok: false, message: "Your KYC has not been sent. Verify your mobile number to send it." };
      fd.set("otp", proof);
    }
    try {
      const res = await fetch(`/api/orders/${orderRef}/kyc`, { method: "POST", body: fd });
      const j = await res.json().catch(() => null);
      otp.finish({ usable: !res.ok && !String(j?.error?.code ?? "").startsWith("OTP_") });
      if (!res.ok) return { ok: false, message: j?.error?.message ?? "Could not submit KYC.", fields: j?.error?.fields, code: j?.error?.code };
      clearKycDraft(orderRef);
      router.push(j.redirect);
      router.refresh();
      return { ok: true };
    } catch {
      otp.finish({ usable: true });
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
      <KycForm mode="resubmit" order={order} stores={stores} existingDocs={existingDocs} initialValues={{ ...initialValues, ...typed }} submit={submit} onFile={onFile} panLocked={panLocked} panFromSaved={panFromSaved} own={own} addressLocked={addressLocked} unlockSaved={savedDetails ? unlockSaved : undefined} />
      {otp.dialog}
    </>
  );
}
