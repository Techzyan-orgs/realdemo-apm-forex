"use client";
import { Loader2, ShieldCheck } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { Field, Input } from "@/components/ui/Field";
import { formatInr } from "@/lib/format";
import { isKycName, isValidPan, normalizePan, type PanStep } from "@/lib/payIdentity";

type Err = { message: string; field?: "pan" | "payer" | "confirm" };

/**
 * Last step before payment: PAN (only if the KYC has none) -> full name -> "Proceed to pay".
 * PAY-2: payment must come from the applicant's own account, so the name must match the KYC.
 */
export function PayForm({
  orderRef,
  token,
  amountInr,
  kycName,
  provider,
  panStep,
}: {
  orderRef: string;
  token: string;
  amountInr: number;
  kycName: string;
  provider: string;
  panStep: PanStep;
}) {
  const router = useRouter();
  const [pan, setPan] = useState("");
  const [panTouched, setPanTouched] = useState(false);
  const [payer, setPayer] = useState("");
  const [payerTouched, setPayerTouched] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Err | null>(null);

  const panReady = panStep.kind !== "ASK" || isValidPan(pan);
  const nameReady = isKycName(payer, kycName);
  const panErr =
    err?.field === "pan" ? err.message : (panTouched || pan.length === 10) && !panReady ? (pan ? "PAN must look like ABCDE1234F" : "Enter your PAN") : undefined;
  const payerErr =
    err?.field === "payer" ? err.message : payerTouched && !nameReady ? (payer.trim() ? "Must match the name on your KYC" : "Enter your full name") : undefined;

  const pay = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!panReady || !nameReady) return;
    if (!confirmed) return setErr({ message: "Confirm that the payment is from your own account.", field: "confirm" });
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch(`/api/orders/${orderRef}/pay`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token, payer_name: payer, payer_confirmed: true, ...(panStep.kind === "ASK" ? { pan } : {}) }),
      });
      const j = await res.json().catch(() => null);
      if (!res.ok) {
        const f = j?.error?.fields;
        setErr(
          f?.pan ? { message: f.pan, field: "pan" }
          : f?.payer_name ? { message: f.payer_name, field: "payer" }
          : { message: j?.error?.message ?? "Payment could not be started." },
        );
        return;
      }
      if (j.status === "REDIRECT" && j.redirectUrl) {
        window.location.href = j.redirectUrl;
        return;
      }
      router.push(`/order/${orderRef}?t=${encodeURIComponent(token)}`);
      router.refresh();
    } catch {
      setErr({ message: "Network error - please try again." });
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={pay} noValidate className="space-y-5" data-testid="pay-form">
      <div className="rounded-2xl bg-accent-soft p-5">
        <p className="text-sm text-accent">Amount payable</p>
        <p className="num font-display text-3xl font-semibold text-ink" data-testid="pay-amount">
          {formatInr(amountInr, 0)}
        </p>
      </div>
      <div className="rounded-xl border border-line p-4 text-sm">
        <p className="text-ink-muted">Applicant (as per KYC)</p>
        <p className="font-medium text-ink">{kycName}</p>
      </div>
      <div>
        <label className="flex items-start gap-3 text-sm">
          <input
            type="checkbox"
            checked={confirmed}
            onChange={(e) => {
              setConfirmed(e.target.checked);
              setErr(null);
            }}
            className="mt-0.5 h-5 w-5 shrink-0 accent-[var(--accent)]"
            aria-invalid={err?.field === "confirm"}
            aria-describedby="pay-confirm-err"
            data-testid="pay-confirm"
          />
          <span>
            I confirm this payment is made from my own bank account or card, in the applicant&apos;s name.<span className="text-danger">*</span>
          </span>
        </label>
        <p id="pay-confirm-err" aria-live="polite" className={err?.field === "confirm" ? "ml-8 mt-1 text-xs text-danger" : "sr-only"}>
          {err?.field === "confirm" ? err.message : ""}
        </p>
      </div>

      {panStep.kind === "ON_FILE" && (
        <Field label="PAN" hint="From your KYC.">
          {({ id, describedBy }) => (
            <Input id={id} aria-describedby={describedBy} value={panStep.masked} readOnly className="bg-bg tracking-wide text-ink-muted" data-testid="pay-pan-on-file" />
          )}
        </Field>
      )}
      {panStep.kind === "ASK" && (
        <Field label="PAN" required error={panErr} hint="Mandatory for resident Indians. It will be added to your KYC.">
          {({ id, describedBy, invalid }) => (
            <Input
              id={id}
              aria-describedby={describedBy}
              aria-invalid={invalid}
              value={pan}
              onChange={(e) => {
                setPan(normalizePan(e.target.value).slice(0, 10));
                setErr(null);
              }}
              onBlur={() => setPanTouched(true)}
              placeholder="ABCDE1234F"
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              className="uppercase tracking-wide placeholder:normal-case"
              data-testid="pay-pan"
            />
          )}
        </Field>
      )}
      {panReady && (
        <Field label={panStep.kind === "NOT_NEEDED" ? "Full name as per passport" : "Full name as per PAN"} required error={payerErr} hint="Must match the applicant's name on the KYC.">
          {({ id, describedBy, invalid }) => (
            <Input
              id={id}
              aria-describedby={describedBy}
              aria-invalid={invalid}
              value={payer}
              onChange={(e) => {
                setPayer(e.target.value);
                setErr(null);
              }}
              onBlur={() => setPayerTouched(true)}
              autoComplete="name"
              data-testid="pay-name"
            />
          )}
        </Field>
      )}
      {err && !err.field && (
        <p role="alert" className="text-sm text-danger">
          {err.message}
        </p>
      )}
      <Button type="submit" size="lg" className="w-full" disabled={busy || !panReady || !nameReady} data-testid="pay-submit">
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />}
        Proceed to pay
      </Button>
      {provider === "mock" && <p className="text-center text-xs text-ink-muted">Development mock payment provider - no money is charged.</p>}
    </form>
  );
}
