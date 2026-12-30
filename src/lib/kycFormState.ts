/**
 * What the KYC form shows and sends while the customer fills in saved details, changes the name, types
 * numbers, changes back or clears. Pure, so every order of steps can be tested; KycForm only draws it.
 */
import { ADDRESS_KEYS } from "@/lib/deliveryAddress";
import { whoIsMasked } from "@/lib/identity";
import type { MaskedOnFile } from "@/lib/kycPrefill";
import type { KycValues } from "@/lib/kycValidation";
import { isKycName } from "@/lib/payIdentity";

/** What belongs to the person, not to the trip or this order. PAN, passport and account number are separate. */
export const PERSONAL = [
  "full_name", "date_of_birth", "gender", "nationality", "residential_status", "email", "occupation", "passport_issue_date", "passport_expiry_date", "passport_place_of_issue",
  ...ADDRESS_KEYS, "address_differs_from_passport", "payout_bank_account_name", "payout_ifsc",
] as const satisfies readonly (keyof KycValues)[];
type Key = (typeof PERSONAL)[number];
const inAddress = (k: Key) => (ADDRESS_KEYS as readonly string[]).includes(k) || k === "address_differs_from_passport";

type Stored = { values: Partial<KycValues>; masks: MaskedOnFile };
export type FormIdentityInput = {
  values: KycValues;
  /** saved details of an earlier order, once opened */
  saved: Stored | null;
  /** this order's own numbers: the PAN given at payment, or everything after a rejection */
  onFile: MaskedOnFile;
  /** a KYC of this order that was rejected */
  own: { name: string } | null;
  /** the PAN on file is a saved one that was used at payment */
  panFromSaved: boolean;
  /** the server said that the PAN on file is another person's */
  panReleased: boolean;
};

export function formIdentity(i: FormIdentityInput) {
  const name = i.values.full_name;
  const savedOther = !!i.saved && !isKycName(name ?? "", i.saved.values.full_name);
  const again = i.own && name ? whoIsMasked({ name, pan: i.values.pan, passport: i.values.passport_number }, { name: i.own.name, pan: i.onFile.pan, passport: i.onFile.passport_number }) : "SAME";
  const ownMasks: MaskedOnFile = again === "SAME" ? { ...i.onFile } : {};
  if (i.panReleased || (i.panFromSaved && savedOther)) delete ownMasks.pan;
  return {
    /** the opened saved details are somebody else's: nothing of them is used */
    savedOther,
    /** sent again after a rejection: the same person, a corrected name, another one, or not known yet */
    again,
    ownMasks,
    /** stored numbers that may be used, masked; what is on file for this order wins */
    masks: { ...(savedOther ? {} : i.saved?.masks), ...ownMasks } as MaskedOnFile,
    /** must the stored personal details be out of the form? null = leave them as they are for now */
    wantOut: i.saved ? savedOther : again === "OTHER" ? true : again === "UNKNOWN" ? null : false,
  };
}

/**
 * One box for a number that may be on file. The mask is shown, and the stored number used, only while
 * nothing is typed: so the box on the page is always exactly what is sent.
 */
export function numberBox(typed: string | undefined, mask: string | undefined, changing = false): "MASK" | "TYPE_OR_KEEP" | "TYPE" {
  if (!mask) return "TYPE";
  return typed?.trim() || changing ? "TYPE_OR_KEEP" : "MASK";
}

/** Fill what is still empty; anything the customer has typed stays. An address is filled only as a whole. */
export function fillPersonal(now: Partial<KycValues>, stored: Partial<KycValues>): Partial<KycValues> {
  const typedAddress = ADDRESS_KEYS.some((k) => now[k]);
  const set: Record<string, unknown> = {};
  for (const k of PERSONAL) {
    if (stored[k] === undefined) continue;
    const preset = (k === "nationality" && now.nationality === "Indian") || (k === "residential_status" && now.residential_status === "Resident Indian");
    if (inAddress(k) ? !typedAddress : preset || !now[k]) set[k] = stored[k];
  }
  return set;
}

/** Empty the fields that were filled in, unless the customer has typed over them. The name is never touched. */
export function emptyPersonal(now: Partial<KycValues>, stored: Partial<KycValues>, filled: ReadonlySet<string>, keepAddress = false): Partial<KycValues> {
  const blank: Partial<KycValues> = { nationality: "Indian", residential_status: "Resident Indian", address_differs_from_passport: false };
  const set: Record<string, unknown> = {};
  for (const k of PERSONAL) if (k !== "full_name" && filled.has(k) && now[k] === stored[k] && !(keepAddress && inAddress(k))) set[k] = blank[k] ?? "";
  return set;
}

/** The values as sent: a box that is not on the page sends nothing. */
export function sentValues(v: KycValues): KycValues {
  const out = { ...v };
  if (v.payout_mode !== "BANK_TRANSFER_PAYOUT") delete out.payout_account_number;
  return out;
}
