import { z } from "zod";
import { cleanUpiReference } from "@/lib/upi";

/** What staff copy from the shop's UPI app, for the order's own payment and for another one. */
export const receivedPayment = z.object({
  /** what the UPI app shows; zero and below are refused by the state machine */
  amount_inr: z.number().max(1e9, "Check the amount").refine((n) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-4, "Enter rupees and paise, for example 47604.50"),
  /** spaces, dashes and letter case must not hide that a reference was used before */
  reference: z.string().max(200).default("").transform((v) => cleanUpiReference(v).toUpperCase()),
  /** required, so that the name the customer typed is never taken for the real sender */
  payer_name: z.string().trim().min(2, "Enter the sender's name as the UPI app shows it").max(120),
});
