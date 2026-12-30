import type { Fulfilment } from "@/lib/compliance";

/** What the customer does about documents. One wording for every page, specific to the chosen delivery. */
const HOW: Record<Fulfilment, string> = {
  COURIER:
    "Upload your documents for online KYC, or keep the originals and photocopies ready: the courier checks them at your door, collects the photocopies, then hands over your order.",
  STORE_PICKUP: "Upload your documents for online KYC, or bring the originals and photocopies to the store.",
};
export const documentsHowTo = (fulfilment: Fulfilment) => HOW[fulfilment];
