/**
 * Whose KYC is it? The one place that decides which stored numbers, documents and links may be used with
 * the name on a form: checkout, late KYC, re-submission, staff entry and payment all ask here, and the
 * KYC form uses the same rules while the customer types. Pure.
 *
 * The rule: the name, the numbers, the documents and the link to a saved order belong to one person.
 *  - The same name (capitals and spaces aside) is the same person: what was left alone is kept.
 *  - Another name keeps nothing silently. The PAN and passport number must be entered again. If they are
 *    the stored ones, the name was only corrected and the documents stay. If either differs, it is
 *    another traveller and everything starts afresh. With no PAN on file the passport alone decides.
 *  - Details saved from an EARLIER order are only a convenience, so there another name simply gets
 *    nothing: no numbers to confirm, no documents, no link.
 */
import { isKycName, looksMasked, maskPan } from "@/lib/payIdentity";

const id = (v: string | null | undefined) => (v ?? "").replace(/\s/g, "").toUpperCase();
const given = (v: string | null | undefined) => (id(v) ? id(v) : undefined);
const same = (a: string | null | undefined, b: string | null | undefined) => id(a) === id(b);

export type Person = { name: string | null; pan: string | null; passport: string | null };
export type Entered = { name: string | undefined; pan?: string; passport?: string };

/** CONFIRM: another name, and these numbers must be entered before we can tell. */
export type Who = { is: "SAME" } | { is: "CORRECTED" } | { is: "OTHER" } | { is: "CONFIRM"; fields: ("pan" | "passport_number")[] };

/** `panNeeded`: this customer must have a PAN (a resident); others may leave it out. */
export function whoIs(now: Entered, onFile: Person, panNeeded: boolean): Who {
  // no name yet: nothing to decide, the form asks for it
  if (!onFile.name || !now.name?.trim() || isKycName(now.name, onFile.name)) return { is: "SAME" };
  const pan = given(now.pan);
  const passport = given(now.passport);
  if ((onFile.passport && passport && !same(passport, onFile.passport)) || (onFile.pan && pan && !same(pan, onFile.pan))) return { is: "OTHER" };
  const fields: ("pan" | "passport_number")[] = [];
  // judged by the PAN alone (payment): somebody without a PAN cannot be the person on file
  if (onFile.pan && !pan && !onFile.passport && !panNeeded) return { is: "OTHER" };
  if (onFile.pan && !pan) fields.push("pan");
  if (onFile.passport && !passport) fields.push("passport_number");
  if (fields.length) return { is: "CONFIRM", fields };
  return onFile.pan || onFile.passport ? { is: "CORRECTED" } : { is: "OTHER" };
}

export const NAME_CHANGED = "The name is different from before. Please enter this number again: if it is the same as before, we treat the name as corrected and your documents stay.";
export const PAN_OTHER_NAME = "The PAN on this order belongs to a different name. Please enter this traveller's own PAN.";
export const OTHER_TRAVELLER_DOC = "Please upload this for the traveller named here: the earlier document belongs to somebody else.";

export type IdentityInput = {
  now: Entered & { payout?: string; /** the account number is asked only for a bank transfer */ payoutAsked: boolean };
  panNeeded: boolean;
  staff: boolean;
  /** this order's own KYC, once one has been submitted (then a rejection brought it back) */
  own?: (Person & { payout: string | null }) | null;
  /** PAN given before any KYC, with the order (no name) or at payment (with the name it was given with) */
  paid?: { name: string | null; pan: string } | null;
  /** an earlier order's details, opened with an OTP for this form */
  saved?: (Person & { payout: string | null; passportExpired: boolean }) | null;
};

export type Identity =
  | { ok: false; code: "NAME_CHANGED" | "PAN_OTHER_NAME" | "PAN_ON_FILE"; message: string; fields: Record<string, string> }
  | {
      ok: true;
      /** what to save; undefined = nothing known, so the form's own "required" check applies */
      pan: string | undefined;
      passport: string | undefined;
      payout: string | undefined;
      /** documents already on this order still belong to this person */
      keepDocuments: boolean;
      /** the opened saved details are this person's: their documents may be reused, and the order is linked */
      useSaved: boolean;
      /** a link to an earlier order made by a previous submission still holds */
      keepLink: boolean;
      /** for the order history */
      notes: { type: string; message: string }[];
    };

export function decideIdentity(i: IdentityInput): Identity {
  const notes: { type: string; message: string }[] = [];
  const pan = given(i.now.pan);
  const passport = given(i.now.passport);
  const payout = i.now.payoutAsked ? given(i.now.payout) : undefined;
  const panChanged = (from: string) => notes.push({ type: "kyc.pan_changed", message: pan ? `PAN changed from ${maskPan(id(from))} to ${maskPan(pan)}` : `PAN ${maskPan(id(from))} removed: it belongs to another name` });

  if (i.own) {
    const who = whoIs(i.now, i.own, i.panNeeded);
    if (who.is === "CONFIRM") return { ok: false, code: "NAME_CHANGED", message: "The name is different from before. Please enter the numbers again so that we know whose KYC this is.", fields: Object.fromEntries(who.fields.map((f) => [f, NAME_CHANGED])) };
    const sameName = who.is === "SAME";
    const other = who.is === "OTHER";
    if (!sameName)
      notes.push({
        type: "kyc.name_changed",
        message: `Name changed from ${i.own.name} to ${i.now.name?.trim()} - ${other ? "different PAN or passport number: another traveller, earlier documents no longer used" : `same ${i.own.pan ? "PAN and " : ""}passport number, so treated as a corrected name`}`,
      });
    if (i.own.pan && (pan ? !same(pan, i.own.pan) : other)) panChanged(i.own.pan);
    return {
      ok: true,
      pan: pan ?? (sameName ? given(i.own.pan) : undefined),
      // staff read these from the papers in front of them, so for them an empty box is a mistake
      passport: passport ?? (sameName && !i.staff ? given(i.own.passport) : undefined),
      payout: payout ?? (sameName && !i.staff ? given(i.own.payout) : undefined),
      keepDocuments: !other,
      useSaved: false,
      keepLink: !other,
      notes,
    };
  }

  const saved = i.saved && isKycName(i.now.name ?? "", i.saved.name) ? i.saved : null;
  let panOnFile: string | undefined;
  if (i.paid) {
    const who = whoIs(i.now, { name: i.paid.name, pan: i.paid.pan, passport: null }, i.panNeeded);
    if (who.is === "CONFIRM") return { ok: false, code: "PAN_OTHER_NAME", message: PAN_OTHER_NAME, fields: { pan: PAN_OTHER_NAME } };
    if (who.is === "SAME") {
      // the payer's own PAN: a customer cannot swap it here, staff can correct it in the open
      if (pan && !same(pan, i.paid.pan) && !i.staff) {
        const message = `The PAN given earlier for this order was ${maskPan(id(i.paid.pan))}. It cannot be replaced here; please contact us if it is wrong.`;
        return { ok: false, code: "PAN_ON_FILE", message, fields: { pan: message } };
      }
      panOnFile = given(i.paid.pan);
    }
    if (pan ? !same(pan, i.paid.pan) : who.is === "OTHER") panChanged(i.paid.pan);
  }
  return {
    ok: true,
    pan: pan ?? panOnFile ?? given(saved?.pan),
    passport: passport ?? (saved && !saved.passportExpired ? given(saved.passport) : undefined),
    payout: payout ?? (saved && i.now.payoutAsked ? given(saved.payout) : undefined),
    keepDocuments: true, // nothing was submitted yet
    useSaved: !!saved,
    keepLink: false,
    notes,
  };
}

/* ---------------- payment page ---------------- */

export type PayerPan = { ok: true; /** to check and save */ entered: string | undefined; /** a PAN on file from another payer is replaced */ replace: boolean } | { ok: false; message: string };

/**
 * Which PAN goes with this payer name. `onFile`: a PAN already on the order; once a KYC was sent it is the
 * traveller's, and a different payer is flagged for staff instead (PAY-2). `saved`: the masked PAN of an
 * earlier order that the customer left as it was.
 */
export function decidePayerPan(i: { payer: string; entered?: string; onFile?: { pan: string; name: string | null; fromKyc: boolean } | null; saved?: { pan: string; name: string } | null }): PayerPan {
  const typed = given(i.entered);
  if (i.onFile) {
    if (i.onFile.fromKyc) return { ok: true, entered: typed, replace: false };
    const who = whoIs({ name: i.payer, pan: typed }, { name: i.onFile.name, pan: i.onFile.pan, passport: null }, true);
    return who.is === "CONFIRM" ? { ok: false, message: PAN_OTHER_NAME } : { ok: true, entered: typed, replace: who.is === "OTHER" };
  }
  if (typed || !i.saved) return { ok: true, entered: typed, replace: false };
  return isKycName(i.payer, i.saved.name) ? { ok: true, entered: i.saved.pan, replace: false } : { ok: false, message: PAN_OTHER_NAME };
}

/* ---------------- while typing: the browser knows stored numbers only masked ---------------- */

/** Can this typed number be the masked one? The server compares the real numbers. */
export function matchesMask(typed: string | null | undefined, mask: string | null | undefined): boolean {
  const v = id(typed);
  const m = id(mask);
  return !!v && !looksMasked(v) && v.length === m.length && [...m].every((c, i) => c === "X" || c === v[i]);
}

/** What the form can already tell about a re-submission under another name. */
export function whoIsMasked(now: Entered, onFile: { name: string; pan?: string; passport?: string }): "SAME" | "CORRECTED" | "OTHER" | "UNKNOWN" {
  if (isKycName(now.name ?? "", onFile.name)) return "SAME";
  const pairs = [[id(now.pan), onFile.pan], [id(now.passport), onFile.passport]].filter((p): p is [string, string] => !!p[1]);
  if (pairs.some(([v, m]) => v.length >= m.length && !matchesMask(v, m))) return "OTHER";
  return pairs.length && pairs.every(([v, m]) => matchesMask(v, m)) ? "CORRECTED" : "UNKNOWN";
}
