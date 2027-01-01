/**
 * OtpProvider: how a verification code reaches the customer. Chosen by OTP_PROVIDER.
 *  - "demo" sends nothing; the code is shown on screen instead (codeForScreen). Local work only.
 *  - "off" has no provider: nobody may ask for a code.
 *  - "startmessaging" sends a real SMS through https://startmessaging.com.
 * A provider only delivers. The code itself, its hash, expiry, attempts, limits and the single-use proof
 * stay ours (src/lib/otp.ts), whichever provider is used. Never log a code or a phone number here.
 */
import { otpProviderName, startMessagingKey } from "@/lib/otpEnv";

export type OtpMessage = {
  /** challenge id: one per code, so a repeated request can never send a second message */
  id: string;
  /** E.164 */
  mobile: string;
  code: string;
  ttlMinutes: number;
};
/** UNSURE: no answer in time. The message may or may not arrive, so the code must stay valid. */
export type OtpDelivery = "SENT" | "UNSURE";

/** The message was NOT sent. `kind` decides what the customer is told; `message` is for the server log. */
export class OtpSendError extends Error {
  constructor(
    public kind: /** wrong number */ "NUMBER" | /** come back in retryAfterSec */ "BUSY" | /** ours to fix: account, key, balance */ "UNAVAILABLE" | /** try again */ "FAILED",
    message: string,
    public retryAfterSec?: number,
  ) {
    super(message);
  }
}

export interface OtpProvider {
  name: string;
  /** every message costs money, so OTP_DAILY_LIMIT applies */
  paid: boolean;
  /** what the customer sees as the sender of the message */
  smsFrom?: string;
  send(m: OtpMessage): Promise<OtpDelivery>;
}

export class DemoOtpProvider implements OtpProvider {
  name = "demo";
  paid = false;
  async send(): Promise<OtpDelivery> {
    return "SENT"; // demo: no SMS
  }
}

const START_MESSAGING = "https://api.startmessaging.com";
/** A fake server for tests and local work; ignored in production, where the key must only go to them. */
const startMessagingUrl = () => (process.env.NODE_ENV !== "production" && process.env.STARTMESSAGING_API_URL?.trim()) || START_MESSAGING;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** The request never left: nothing can have been sent. */
const neverReached = (e: unknown) => ["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN"].includes(String((e as { cause?: { code?: string } })?.cause?.code));

/**
 * POST /otp/send as documented at https://startmessaging.com/docs/sms/send-sms (read 2026-12-31), with our
 * own code in variables.otp. We never call their /otp/verify.
 *
 * Without an answer nobody knows whether the SMS went. The same X-Idempotency-Key then gives the first
 * answer again and sends nothing new, so repeating the request is safe.
 */
export class StartMessagingOtpProvider implements OtpProvider {
  name = "startmessaging";
  paid = true;
  smsFrom = "Start Messaging";
  constructor(
    private key: string,
    private o = { url: startMessagingUrl(), timeoutMs: 5000, retryDelayMs: 1000, attempts: 3 },
  ) {}

  async send(m: OtpMessage): Promise<OtpDelivery> {
    let mayHaveGone = false;
    let trouble = "no answer";
    for (let i = 0; i < this.o.attempts; i++) {
      if (i) await sleep(this.o.retryDelayMs);
      let status: number, code: string, ref: string, retryAfter: string | null, success: boolean;
      try {
        const res = await fetch(`${this.o.url}/otp/send`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-API-Key": this.key, "X-Idempotency-Key": m.id },
          body: JSON.stringify({ phoneNumber: m.mobile, variables: { otp: m.code } }),
          signal: AbortSignal.timeout(this.o.timeoutMs),
          redirect: "error",
          cache: "no-store",
        });
        const body = (await res.json().catch(() => null)) as { success?: boolean; requestId?: unknown; error?: { code?: unknown } } | null;
        status = res.status;
        success = res.ok && body?.success === true;
        // only what is safe to log: their error code and request id, never the message or our request
        code = /^[A-Z_]{1,40}$/.exec(String(body?.error?.code))?.[0] ?? "UNKNOWN";
        ref = /^[\w-]{1,60}$/.exec(typeof body?.requestId === "string" ? body.requestId : "")?.[0] ?? "-";
        retryAfter = res.headers.get("retry-after");
      } catch (e) {
        if (!neverReached(e)) mayHaveGone = true;
        trouble = neverReached(e) ? "server not reached" : "no answer in time";
        continue;
      }
      if (success) return "SENT";
      trouble = `${status} ${code} (request ${ref})`;
      if (code === "IDEMPOTENCY_IN_PROGRESS" || (status >= 200 && status < 300)) {
        mayHaveGone = true; // our first request is still running, or answered in a way we cannot read
        continue;
      }
      if (status >= 500 || (status === 429 && mayHaveGone)) continue; // the code may be on its way: do not give it up
      throw refusal(status, code, trouble, retryAfter);
    }
    if (mayHaveGone) {
      console.error(`[otp] StartMessaging: ${trouble}; the message may or may not have been sent`);
      return "UNSURE";
    }
    throw new OtpSendError("FAILED", trouble);
  }
}

function refusal(status: number, code: string, trouble: string, retryAfter: string | null): OtpSendError {
  if (status === 403) return new OtpSendError("UNAVAILABLE", `${trouble}: the StartMessaging account is not approved yet (mobile verification or KYC)`);
  if (status === 401) return new OtpSendError("UNAVAILABLE", `${trouble}: STARTMESSAGING_API_KEY is wrong, or this server's IP is not on the key's allow list`);
  if (code === "INSUFFICIENT_BALANCE") return new OtpSendError("UNAVAILABLE", `${trouble}: the StartMessaging wallet is empty, please add money`);
  if (code === "VALIDATION_ERROR") return new OtpSendError("NUMBER", trouble);
  if (status === 429) return new OtpSendError("BUSY", trouble, Math.min(300, Math.max(1, Math.ceil(Number(retryAfter)) || 10)));
  if (code === "RATE_LIMIT_EXCEEDED") return new OtpSendError("BUSY", `${trouble}: more than 3 codes to one number in 5 minutes`, 5 * 60);
  return new OtpSendError("FAILED", trouble);
}

/** Only the demo provider may show the code in the browser; every other provider gets undefined. */
export const codeForScreen = (p: OtpProvider, code: string): string | undefined => (p instanceof DemoOtpProvider ? code : undefined);

/** Throws on an unknown name or a missing key: there is no fall back to demo mode, which reveals codes. */
export function otpProvider(name = process.env.OTP_PROVIDER): OtpProvider {
  switch (otpProviderName({ ...process.env, OTP_PROVIDER: name })) {
    case "startmessaging":
      return new StartMessagingOtpProvider(startMessagingKey());
    case "demo":
      return new DemoOtpProvider();
    case "off":
      throw new Error("Codes are switched off");
  }
}
