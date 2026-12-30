/**
 * Delivery address of a courier order. It is the residential address of the KYC record; a customer who
 * skips the KYC gives it on the payment page (or on the order page, if already paid). Pure, shared by
 * the forms and the routes. An order cannot be dispatched without it (orderMachine).
 */
import { FIELD_LABELS, pincodeError } from "@/lib/kycValidation";

export const ADDRESS_KEYS = ["address_line1", "address_line2", "city", "state", "pincode"] as const;
export type AddressInput = Partial<Record<(typeof ADDRESS_KEYS)[number], string | null>>;
export type AddressErrors = Partial<Record<(typeof ADDRESS_KEYS)[number], string>>;

/** as stored on the KYC record */
export type StoredAddress = { addressLine1?: string | null; addressLine2?: string | null; city?: string | null; state?: string | null; pincode?: string | null };

export const ADDRESS_WHY = "We need this address to deliver your forex.";
export const ADDRESS_BE_THERE =
  "Please be there yourself with your original documents and photocopies: forex is handed only to the traveller in person.";

const tidy = (v: string | null | undefined) => (v ?? "").trim().replace(/\s+/g, " ");

/** Same checks as the KYC form. */
export function addressErrors(v: AddressInput): AddressErrors {
  const e: AddressErrors = {};
  for (const k of ["address_line1", "city", "state", "pincode"] as const) if (!tidy(v[k])) e[k] = `${FIELD_LABELS[k]} is required`;
  if (!e.pincode) {
    const bad = pincodeError(tidy(v.pincode));
    if (bad) e.pincode = bad;
  }
  return e;
}

export const addressColumns = (v: AddressInput) => ({
  addressLine1: tidy(v.address_line1) || null,
  addressLine2: tidy(v.address_line2) || null,
  city: tidy(v.city) || null,
  state: tidy(v.state) || null,
  pincode: tidy(v.pincode) || null,
});

export const addressFields = (a: StoredAddress): Record<(typeof ADDRESS_KEYS)[number], string> => ({
  address_line1: a.addressLine1 ?? "",
  address_line2: a.addressLine2 ?? "",
  city: a.city ?? "",
  state: a.state ?? "",
  pincode: a.pincode ?? "",
});

export const hasAddress = (a: StoredAddress | null | undefined) => !!a && [a.addressLine1, a.city, a.state, a.pincode].every((x) => !!tidy(x));

/** One line for staff, the PDF and the order page; null while it is incomplete. */
export const formatAddress = (a: StoredAddress | null | undefined) =>
  a && hasAddress(a) ? `${[a.addressLine1, a.addressLine2, a.city, a.state].map(tidy).filter(Boolean).join(", ")} ${tidy(a.pincode)}` : null;

/** Ignores capitals and spacing. */
export const sameAddress = (a: StoredAddress, b: StoredAddress) => {
  const key = (x: StoredAddress) => [x.addressLine1, x.addressLine2, x.city, x.state, x.pincode].map((s) => tidy(s).toLowerCase()).join("|");
  return key(a) === key(b);
};

/** Is the address still to be asked? Only for courier orders that are not on the way or closed. */
export const needsAddress = (o: { side: string; fulfilment: string; status: string; kyc: StoredAddress | null | undefined }) =>
  o.side === "BUY" && o.fulfilment === "COURIER" && !["DISPATCHED", "HANDED_OVER", "CANCELLED"].includes(o.status) && !hasAddress(o.kyc);
