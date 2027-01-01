"use client";
import { useEffect, useSyncExternalStore } from "react";

/**
 * The amounts this browser tab has shown on the payment page of an order, oldest first. The total can change while
 * the customer is in their UPI app; they then have to be able to say that they paid the old amount.
 * Kept for the tab, so a reload does not forget it. If the browser refuses storage, until the page is left.
 */
const memory = new Map<string, string>();
const listeners = new Set<() => void>();
const subscribe = (f: () => void) => (listeners.add(f), () => void listeners.delete(f));

function read(key: string): string {
  const own = memory.get(key);
  if (own !== undefined) return own;
  try {
    return sessionStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}

export const parseAmounts = (raw: string) => raw.split(",").map(Number).filter((n) => Number.isFinite(n) && n > 0);
/** The list with this amount at the end; the same list if it is there already. */
export const withAmount = (raw: string, amount: number) => (parseAmounts(raw).includes(amount) ? raw : [...parseAmounts(raw), amount].join(","));

/** `shown`: the amount on the QR code now, or null if there is none. */
export function useEarlierAmounts(orderRef: string, attempt: number, shown: number | null): number[] {
  const key = `upi-amounts:${orderRef}:${attempt}`;
  const raw = useSyncExternalStore(subscribe, () => read(key), () => "");
  useEffect(() => {
    if (shown === null) return;
    const now = read(key);
    const next = withAmount(now, shown);
    if (next === now) return;
    memory.set(key, next);
    try {
      sessionStorage.setItem(key, next);
    } catch {
      // private mode: the page itself still remembers
    }
    listeners.forEach((f) => f());
  }, [key, shown]);
  return parseAmounts(raw);
}
