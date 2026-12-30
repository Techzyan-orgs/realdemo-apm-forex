import type { UnlockResult } from "./KycForm";

/** Ask for the saved details of a number that was just verified. */
export async function loadSavedDetails(mobile: string, otp: string, order?: { ref: string; token: string }): Promise<{ result: UnlockResult; proofUsable: boolean }> {
  try {
    const res = await fetch("/api/saved-details", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ mobile, otp, ...order }) });
    const j = await res.json().catch(() => null);
    if (!res.ok)
      return { result: { ok: false, message: j?.error?.message ?? "We could not load your details. Please try again." }, proofUsable: !String(j?.error?.code ?? "").startsWith("OTP_") };
    return { result: { ok: true, details: j.found ? j.details : null }, proofUsable: true };
  } catch {
    return { result: { ok: false, message: "Network error - please try again." }, proofUsable: true };
  }
}
