/**
 * Where customers pay by UPI. This is the only place these values are written, and they are not editable in
 * the admin on purpose: whoever can change them can redirect every payment. Taken from the shop's own QR sticker.
 */
export const UPI: { upiId: string; payeeName: string; merchantCode: string | null; sendReference: boolean } = {
  upiId: "8335842778@cnrb",
  /** the registered name; the customer's UPI app shows it before they pay */
  payeeName: "APB FOREX PRIVATE LIMITED",
  /** `mc` in the link. Set to null to leave it out, if a UPI app refuses the payment because of it. */
  merchantCode: "2842",
  /** `tr` in the link, unique per order. Set to false to leave it out, for the same reason. */
  sendReference: true,
};
