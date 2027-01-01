/**
 * What a check is for: before a code is sent, or, while codes are switched off, before an order is placed. The
 * browser sends the name to Cloudflare and siteverify gives it back, so a token is good for one of them only.
 */
export const TURNSTILE_ACTION = { code: "order-otp", order: "place-order" } as const;
export type CheckFor = keyof typeof TURNSTILE_ACTION;
