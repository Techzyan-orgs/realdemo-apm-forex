/**
 * TRACK_ORDER_DETAILS: "on" (default) lets Track Order open an order after a code; "off" shows the status
 * only. Meant for the time without SMS, when the code is on screen and protects nothing. Links a customer
 * already has work either way. Without codes (src/lib/otpEnv.ts) it is always the status only.
 */
import { otpOn } from "@/lib/otpEnv";

export const trackOpensOrders = (v = process.env.TRACK_ORDER_DETAILS) => otpOn() && !["off", "false", "0", "no"].includes((v ?? "").trim().toLowerCase());
