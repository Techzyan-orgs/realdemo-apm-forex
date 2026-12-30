/**
 * Who is paying: PAN and name rules for the payment page. Pure and shared by PayForm (client)
 * and POST /api/orders/[ref]/pay (server), which has the final say.
 * PAN is mandatory for resident Indians only; one already on file always wins.
 */
import { residencyFromLabel } from "@/lib/compliance";
import { PAN_RE } from "@/lib/schemas";

export const normalizePan = (v: string | null | undefined) => (v ?? "").replace(/\s/g, "").toUpperCase();
export const isValidPan = (v: string | null | undefined) => PAN_RE.test(normalizePan(v));

/** ABCDE1234F -> ABXXXXXX4F. The only form of a stored PAN that may reach the browser. */
export const maskPan = (pan: string) => `${pan.slice(0, 2)}${"X".repeat(Math.max(0, pan.length - 4))}${pan.slice(-2)}`;

const normName = (s: string | null | undefined) => (s ?? "").trim().replace(/\s+/g, " ").toLowerCase();
/** PAY-2: the payer name must be the KYC name (ignoring case and extra spaces). */
export const isKycName = (entered: string, kycName: string | null | undefined) => normName(entered) !== "" && normName(entered) === normName(kycName);

export type PanStep =
  | { kind: "ON_FILE"; masked: string }
  | { kind: "ASK" }
  /** NRI / foreign national without a PAN */
  | { kind: "NOT_NEEDED" };

type OnRecord = { residentialStatus: string | null | undefined; panOnFile: string | null | undefined };

export function panStep({ residentialStatus, panOnFile }: OnRecord): PanStep {
  if (panOnFile) return { kind: "ON_FILE", masked: maskPan(panOnFile) };
  return residencyFromLabel(residentialStatus) === "RESIDENT" ? { kind: "ASK" } : { kind: "NOT_NEEDED" };
}

export type PanResult = { ok: true; /** to be saved on the KYC record and the order */ newPan: string | null } | { ok: false; message: string };

/** Decide what to do with the PAN sent by the browser. */
export function resolvePan({ residentialStatus, panOnFile, entered }: OnRecord & { entered: string | null | undefined }): PanResult {
  const pan = normalizePan(entered);
  const step = panStep({ residentialStatus, panOnFile });
  if (step.kind === "ON_FILE")
    return !pan || pan === normalizePan(panOnFile) ? { ok: true, newPan: null } : { ok: false, message: "A PAN is already on file for this order and cannot be changed here." };
  if (step.kind === "NOT_NEEDED") return { ok: true, newPan: null };
  if (!pan) return { ok: false, message: "PAN is required for resident Indians." };
  if (!isValidPan(pan)) return { ok: false, message: "PAN must look like ABCDE1234F" };
  return { ok: true, newPan: pan };
}
