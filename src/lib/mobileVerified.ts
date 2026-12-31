/**
 * The "mobile.verified" event of an order, written when it is placed. In demo mode the code was on screen,
 * so the number was never proven. Staff read that in the timeline, and once real SMS is on such an order no
 * longer opens saved details: anybody could have placed it under somebody else's number.
 */
import { otpProviderName } from "@/lib/otpEnv";

const DEMO = "Mobile number verified (demo code, no SMS)";
const SMS = "Mobile number verified by OTP";

export const verifiedMessage = () => (otpProviderName() === "demo" ? DEMO : SMS);
/** Filter for events that count as proof under the provider in use now. */
export const verifiedEvent = () => ({ type: "mobile.verified", ...(otpProviderName() === "demo" ? {} : { message: { not: DEMO } }) });
