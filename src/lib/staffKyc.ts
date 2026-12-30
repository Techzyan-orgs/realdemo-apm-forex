/**
 * When staff may enter the KYC themselves: at the counter for Store Pickup, or for a courier order that
 * has been dispatched, from the documents checked at the door. Pure, for client and server.
 */
export const staffCanEnterKyc = (o: { fulfilment: string; status: string; kycStatus: string }) =>
  o.fulfilment === "STORE_PICKUP"
    ? o.status === "PLACED" || o.status === "KYC_REJECTED"
    : o.status === "DISPATCHED" && (o.kycStatus === "NOT_SUBMITTED" || o.kycStatus === "REJECTED");
