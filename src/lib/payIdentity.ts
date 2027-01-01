/**
 * Who is paying: PAN and name rules for the payment page. Pure and shared by PayForm (client)
 * and POST /api/orders/[ref]/pay (server), which has the final say.
 * PAN: one already on file always wins, and every order placed since the PAN became part of the order has one.
 * The rest is for older orders: residents must give one, and so must everyone who
 * pays before KYC (residency is not known yet); an NRI or foreign national without a PAN completes
 * KYC first and is then not asked.
 */
import { residencyFromLabel } from "@/lib/compliance";
import { PAN_RE } from "@/lib/schemas";

export const normalizePan = (v: string | null | undefined) => (v ?? "").replace(/\s/g, "").toUpperCase();
export const isValidPan = (v: string | null | undefined) => PAN_RE.test(normalizePan(v));

/** ABCDE1234F -> ABXXXXXX4F. The only form of a stored PAN that may reach the browser. */
export const maskPan = (pan: string) => `${pan.slice(0, 2)}${"X".repeat(Math.max(0, pan.length - 4))}${pan.slice(-2)}`;

/**
 * Mask for any other stored number (passport, bank account), in the same style as the PAN: first and
 * last two characters. Short values show less, never the whole value.
 */
export const maskStored = (v: string) => {
  const head = v.length >= 8 ? 2 : 0;
  const tail = v.length >= 5 ? 2 : 0;
  return `${v.slice(0, head)}${"X".repeat(v.length - head - tail)}${tail ? v.slice(-tail) : ""}`;
};
/** Text that came from a mask, not a real number. */
export const looksMasked = (v: string | null | undefined) => /X{3,}/i.test(v ?? "");

const normName = (s: string | null | undefined) => (s ?? "").trim().replace(/\s+/g, " ").toLowerCase();
/** PAY-2: is the payer name the KYC name (ignoring case and extra spaces)? A difference is flagged for staff, not refused. */
export const isKycName = (entered: string, kycName: string | null | undefined) => normName(entered) !== "" && normName(entered) === normName(kycName);

/** A plausible full name: at least two letters, in any script. */
export const isFullName = (v: string) => (v.match(/\p{L}/gu) ?? []).length >= 2;

export type PanStep =
  | { kind: "ON_FILE"; masked: string }
  /** beforeKyc: residency unknown, so NRIs / foreign nationals must be told to do KYC first */
  | { kind: "ASK"; beforeKyc: boolean }
  /** NRI / foreign national without a PAN */
  | { kind: "NOT_NEEDED" };

/** residentialStatus: from a submitted KYC only; null means no KYC yet */
type OnRecord = { residentialStatus: string | null | undefined; panOnFile: string | null | undefined };

export function panStep({ residentialStatus, panOnFile }: OnRecord): PanStep {
  if (panOnFile) return { kind: "ON_FILE", masked: maskPan(panOnFile) };
  return residencyFromLabel(residentialStatus) === "RESIDENT" ? { kind: "ASK", beforeKyc: !residentialStatus } : { kind: "NOT_NEEDED" };
}

export type PanResult = { ok: true; /** to be saved on the KYC record and the order */ newPan: string | null } | { ok: false; message: string };

/** Decide what to do with the PAN sent by the browser. */
export function resolvePan({ residentialStatus, panOnFile, entered }: OnRecord & { entered: string | null | undefined }): PanResult {
  const pan = normalizePan(entered);
  const step = panStep({ residentialStatus, panOnFile });
  if (step.kind === "ON_FILE")
    return !pan || pan === normalizePan(panOnFile) ? { ok: true, newPan: null } : { ok: false, message: "A PAN is already on file for this order and cannot be changed here." };
  if (step.kind === "NOT_NEEDED") return { ok: true, newPan: null };
  if (!pan)
    return {
      ok: false,
      message: step.beforeKyc ? "PAN is required to pay before KYC. If you do not have one (NRI or foreign national), complete your KYC first." : "PAN is required for resident Indians.",
    };
  if (!isValidPan(pan)) return { ok: false, message: "PAN must look like ABCDE1234F" };
  return { ok: true, newPan: pan };
}
