/**
 * The rule that the traveller pays from their own bank account, in the words customers see.
 * All of it is here, so that the client's compliance adviser can ask for other words in one place.
 * Says nothing about how or when a rejected payment is refunded: those terms are not decided yet.
 */
export const OWN_ACCOUNT = {
  heading: "Pay only from the traveller's own bank account",
  body: "The person travelling, whose details and KYC are on this order, must pay from their own bank account, as per RBI guidelines. Paying for someone else is not allowed, and the order will be rejected.",
  /** next to the checkbox at the step before payment */
  short: "Paying for someone else is not allowed as per RBI guidelines, and the order will be rejected.",
  checkbox: "I am the traveller, and I am paying from my own bank account.",
  checkboxMissing: "Confirm that you are the traveller and pay from your own bank account.",
  /** before payment: a different name is not blocked, as spellings differ between PAN, passport and bank */
  nameDiffers: "This is different from the name on your KYC. Continue only if it is the same person with a different spelling. A payment by someone else will be rejected.",
  /** after payment, on the order page and in Track Order */
  nameDiffersPaid: "The name given at payment is different from the name on your KYC. Our team will check that it is the same person before we hand over your order. A payment by someone else will be rejected.",
  terms: "Payment must come from the traveller's own bank account, as per RBI guidelines. Paying for someone else is not allowed: a payment by someone else will be rejected. If the name given at payment is spelled differently from the KYC, we check that it is the same person before handing over the order.",
} as const;
