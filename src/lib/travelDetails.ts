/**
 * Travel details of an order placed with "Skip and place order": asked on the payment page, before the
 * PAN, and saved to the order and its KYC. Pure and shared by PayForm (client) and
 * POST /api/orders/[ref]/pay (server), which has the final say.
 */
import { checkTravelDate } from "@/lib/compliance";
import { formatDate } from "@/lib/format";

/** YYYY-MM-DD strings; empty or missing = not given */
export type TravelInput = { travel_date?: string | null; return_date?: string | null; ticket_number?: string | null };
export type TravelErrors = Partial<Record<keyof TravelInput, string>>;

export type TravelStep =
  /** on file and still valid: nothing to ask */
  | { kind: "ON_FILE" }
  /** missing, or passed while there is still no KYC to correct it in */
  | { kind: "ASK" }
  /** a KYC is with us and its departure date has passed: only our team can sort that out */
  | { kind: "PASSED"; message: string };

export function travelStep(o: { travelDate: string | null; kycSubmitted: boolean }, now = new Date()): TravelStep {
  // only a passed date counts: the 60 days were checked when the date was given
  const onFile = o.travelDate ? checkTravelDate(o.travelDate, now) : null;
  if (onFile?.status === "pass") return { kind: "ON_FILE" };
  if (!o.kycSubmitted) return { kind: "ASK" };
  return { kind: "PASSED", message: "The departure date on this order has passed. Please contact us before paying." };
}

export function travelErrors(v: TravelInput, pickupDate: string | null, now = new Date()): TravelErrors {
  const e: TravelErrors = {};
  if (!v.travel_date) e.travel_date = "Enter your departure date";
  else {
    const t = checkTravelDate(v.travel_date, now);
    if (t.status === "fail") e.travel_date = t.message;
    else if (pickupDate && pickupDate > v.travel_date)
      e.travel_date = `Your pickup is booked for ${formatDate(pickupDate)}, after this date. Change the pickup date in the online KYC, or contact us.`;
  }
  if (v.return_date && v.travel_date && v.return_date < v.travel_date) e.return_date = "Return date must be after travel date";
  return e;
}
