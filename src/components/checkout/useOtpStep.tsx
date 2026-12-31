"use client";
/**
 * Mobile verification: before an order is placed, before saved details are shown, before a late KYC
 * filled from them is sent, and before Track Order opens an order. `verify()` opens the dialog and resolves with a proof, or null if the
 * customer closes it. A proof stays usable for a while, so the next step needs no second code. The KYC
 * form stays mounted underneath, so typed details and chosen files are untouched either way.
 */
import { Loader2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import { Field, Input } from "@/components/ui/Field";
import { Modal } from "@/components/ui/Modal";
import { SUPPORT_PHONES, telHref } from "@/lib/site";

type Challenge = { id: string; mobile: string; expiresAt: number; demoCode?: string; smsFrom?: string; unsure?: boolean };
type Proof = { value: string; mobile: string; validUntil: number };

export type OtpPurpose = "order" | "saved" | "kyc" | "track";
const COPY: Record<OtpPurpose, { why: (number: string) => string; button: string; working: string }> = {
  order: { why: (n) => `Your order is placed only after ${n} is verified.`, button: "Verify and place order", working: "Number verified. Placing your order…" },
  saved: { why: (n) => `To protect your details, we show them only after ${n} is verified.`, button: "Verify", working: "Number verified. Looking for your details…" },
  kyc: { why: (n) => `Your form uses saved details, so ${n} must be verified before you send it.`, button: "Verify and submit", working: "Number verified. Sending your KYC…" },
  track: { why: (n) => `To protect your details, we open the order only after ${n} is verified.`, button: "Verify and open order", working: "Number verified. Opening your order…" },
};

const post = async (url: string, body: unknown) => {
  const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return { ok: res.ok, body: await res.json().catch(() => null) };
};

export function useOtpStep() {
  const [open, setOpen] = useState(false);
  const [placing, setPlacing] = useState(false);
  const [purpose, setPurpose] = useState<OtpPurpose>("order");
  const [mobile, setMobile] = useState("");
  const [challenge, setChallenge] = useState<Challenge | null>(null);
  const [resendAt, setResendAt] = useState(0);
  const [code, setCode] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<"send" | "verify" | null>(null);
  const [now, setNow] = useState(0);
  const resolver = useRef<((proof: string | null) => void) | null>(null);
  const proof = useRef<Proof | null>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, [open]);

  // a new code arrived while the dialog is open (opening itself is handled by onOpenAutoFocus)
  const challengeId = challenge?.id;
  useEffect(() => {
    if (challengeId) input.current?.focus();
  }, [challengeId]);

  const send = async (to: string) => {
    setBusy("send");
    setErr(null);
    setCode("");
    try {
      const { ok, body } = await post("/api/otp/send", { mobile: to });
      const at = Date.now();
      setNow(at);
      if (ok) {
        setChallenge({ id: body.challenge_id, mobile: to, expiresAt: at + body.expires_in * 1000, demoCode: body.demo_code, smsFrom: body.sms_from, unsure: body.unsure });
        setResendAt(at + body.resend_in * 1000);
      } else {
        setChallenge(null);
        if (body?.error?.retry_after) setResendAt(at + body.error.retry_after * 1000);
        setErr(body?.error?.fields?.mobile ?? body?.error?.message ?? "We could not send the code. Please try again.");
      }
    } catch {
      setErr("Network error - please try again.");
    } finally {
      setBusy(null);
    }
  };

  /** Proof for this mobile, or null if cancelled. After it resolves with a proof, call finish(). */
  const verify = (to: string, why: OtpPurpose = "order"): Promise<string | null> => {
    const at = Date.now();
    setPurpose(why);
    setMobile(to);
    setNow(at);
    setErr(null);
    setOpen(true);
    const p = proof.current;
    if (p && p.mobile === to && p.validUntil > at) {
      // verified a moment ago (saved details, or an order refused for another reason): no second code
      setPlacing(true);
      return Promise.resolve(p.value);
    }
    if (!(challenge && challenge.mobile === to && challenge.expiresAt > at) && busy !== "send") void send(to);
    return new Promise((resolve) => {
      resolver.current = resolve;
    });
  };

  /** Close the dialog once the order request is done. `usable: false` drops a proof the server refused. */
  const finish = useCallback((o: { usable: boolean }) => {
    if (!o.usable) proof.current = null;
    setPlacing(false);
    setOpen(false);
  }, []);

  const cancel = () => {
    if (placing || busy === "verify") return;
    setOpen(false);
    resolver.current?.(null);
    resolver.current = null;
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!challenge) return;
    if (!/^\d{6}$/.test(code)) return setErr("Enter the 6-digit code");
    setBusy("verify");
    setErr(null);
    try {
      const { ok, body } = await post("/api/otp/verify", { challenge_id: challenge.id, mobile, code });
      if (!ok) {
        setErr(body?.error?.message ?? "We could not check the code. Please try again.");
        setCode("");
        if (["OTP_EXPIRED", "OTP_LOCKED", "OTP_USED"].includes(body?.error?.code)) setChallenge(null);
        else input.current?.focus();
        return;
      }
      // a little less than the server allows, so an old proof is replaced rather than refused
      proof.current = { value: body.proof, mobile, validUntil: Date.now() + (body.valid_for - 30) * 1000 };
      setChallenge(null);
      setCode("");
      setPlacing(true);
      resolver.current?.(body.proof);
      resolver.current = null;
    } catch {
      setErr("Network error - please try again.");
    } finally {
      setBusy(null);
    }
  };

  const wait = Math.max(0, Math.ceil((resendAt - now) / 1000));
  const waitText = wait >= 90 ? `${Math.ceil(wait / 60)} min` : `${wait}s`;
  const expired = !!challenge && challenge.expiresAt <= now;
  const number = `+91 ${mobile.replace(/^\+91/, "")}`;

  const dialog = (
    <Modal
      open={open}
      onOpenChange={(o) => !o && cancel()}
      onInteractOutside={(e) => e.preventDefault()}
      onOpenAutoFocus={(e) => {
        if (!input.current) return;
        e.preventDefault();
        input.current.focus();
      }}
      title="Verify your mobile number"
      description={placing ? undefined : COPY[purpose].why(number)}
      size="sm"
      mobileSheet={false}
    >
      <div className="px-5 py-5" data-testid="otp-dialog">
        {placing ? (
          <p role="status" className="flex items-center justify-center gap-2 py-6 text-sm text-ink-muted">
            <Loader2 className="h-5 w-5 animate-spin" /> {COPY[purpose].working}
          </p>
        ) : (
          <form onSubmit={submit} noValidate className="space-y-4">
            {challenge?.demoCode && !expired && (
              <div className="rounded-xl bg-warn-soft p-3 text-sm text-ink" data-testid="otp-demo">
                <p className="font-semibold text-warn">Demo mode: no SMS was sent</p>
                <p className="mt-0.5">
                  Your code is{" "}
                  <span className="num text-base font-semibold tracking-widest" data-testid="otp-demo-code">
                    {challenge.demoCode}
                  </span>
                </p>
              </div>
            )}
            {busy === "send" ? (
              <p role="status" className="flex items-center gap-2 py-3 text-sm text-ink-muted">
                <Loader2 className="h-4 w-4 animate-spin" /> Getting your code…
              </p>
            ) : (
              challenge && (
                <Field
                  label="6-digit code"
                  required
                  error={expired ? "This code has expired. Please ask for a new one." : (err ?? undefined)}
                  hint={challenge.demoCode ? "Enter the code shown above. It is valid for 5 minutes." : `${challenge.unsure ? "Your code should arrive by SMS on" : "Sent by SMS to"} ${number}.${challenge.smsFrom ? ` It says “Powered by ${challenge.smsFrom}”.` : ""} It is valid for 5 minutes.`}
                >
                  {({ id, describedBy, invalid }) => (
                    <Input
                      ref={input}
                      id={id}
                      aria-describedby={describedBy}
                      aria-invalid={invalid}
                      value={code}
                      onChange={(e) => {
                        setCode(e.target.value.replace(/\D/g, "").slice(0, 6));
                        setErr(null);
                      }}
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      className="num text-lg tracking-[0.35em]"
                      data-testid="otp-input"
                    />
                  )}
                </Field>
              )
            )}
            {challenge?.unsure && !expired && busy !== "send" && (
              <p className="rounded-xl bg-warn-soft p-3 text-sm text-ink" data-testid="otp-unsure">
                The SMS service is slow at the moment. Please wait a little for your code before you ask for a new one.
              </p>
            )}
            {!challenge && err && (
              <p role="alert" className="text-sm text-danger" data-testid="otp-error">
                {err}
              </p>
            )}
            {busy !== "send" && !challenge?.demoCode && (
              <p className="text-sm text-ink-muted" data-testid="otp-help">
                {challenge ? "No code?" : "Need help?"} Call the store:{" "}
                {SUPPORT_PHONES.map((p, i) => (
                  <span key={p} className="whitespace-nowrap">
                    {i > 0 && " or "}
                    <a href={telHref(p)} className="font-medium text-accent underline">
                      {p}
                    </a>
                  </span>
                ))}
              </p>
            )}
            <div className="flex flex-col gap-2">
              {challenge && (
                <Button type="submit" size="lg" disabled={!!busy || expired || code.length !== 6} data-testid="otp-verify">
                  {busy === "verify" && <Loader2 className="h-4 w-4 animate-spin" />} {COPY[purpose].button}
                </Button>
              )}
              <Button variant={challenge ? "ghost" : "secondary"} disabled={!!busy || wait > 0} onClick={() => void send(mobile)} data-testid="otp-resend">
                {wait > 0 ? `New code in ${waitText}` : "Get a new code"}
              </Button>
            </div>
          </form>
        )}
      </div>
    </Modal>
  );

  return { verify, finish, dialog };
}
