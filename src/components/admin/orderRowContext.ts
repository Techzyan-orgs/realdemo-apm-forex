"use client";
import { createContext, useContext } from "react";
import { useRouter } from "next/navigation";

export type OrderRowState = {
  orderRef: string;
  expanded: boolean;
  panelId?: string;
  toggle: () => void;
  /** staff changed this order: re-read the list and the open drawer */
  changed: () => void;
};

export const OrderRowContext = createContext<OrderRowState | null>(null);

/** What to call after an action: refreshes the surrounding row and drawer, or the page (KYC review). */
export function useOrderChanged() {
  const row = useContext(OrderRowContext);
  const router = useRouter();
  return row?.changed ?? (() => router.refresh());
}
