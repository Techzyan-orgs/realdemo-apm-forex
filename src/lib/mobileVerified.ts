/**
 * What an order's history says about its mobile number, written when it is placed. In demo mode the code was on
 * screen, so the number was never proven. Staff read that in the timeline, and once real SMS is on such an order
 * no longer opens saved details: anybody could have placed it under somebody else's number. With codes switched
 * off the event has a type of its own, which no check for a proven number ever looks for.
 */
import { otpProviderName } from "@/lib/otpEnv";

const DEMO = "Mobile number verified (demo code, no SMS)";
const SMS = "Mobile number verified by OTP";
const NONE = "Mobile number not verified (no code was sent). Please confirm it with the customer.";

export function mobileEvent(): { type: "mobile.verified" | "mobile.not_verified"; message: string } {
  const name = otpProviderName();
  return name === "off" ? { type: "mobile.not_verified", message: NONE } : { type: "mobile.verified", message: name === "demo" ? DEMO : SMS };
}
/** Filter for events that count as proof under the provider in use now: a demo code only in demo mode itself. */
export const verifiedEvent = () => ({ type: "mobile.verified", ...(otpProviderName() === "demo" ? {} : { message: { not: DEMO } }) });
