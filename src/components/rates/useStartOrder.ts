"use client";
import { useOrderDraft } from "@/stores/orderDraft";
import { useUi } from "@/stores/ui";

/** Adds a currency to the order being prepared and opens the calculator. An order is either a purchase or a sale. */
export function useStartOrder(side: "BUY" | "SELL") {
  const openCalculator = useUi((s) => s.openCalculator);
  return (code: string) => {
    const d = useOrderDraft.getState();
    if (d.side !== side) d.setFields({ side, lines: [] });
    d.addLine(code);
    openCalculator({ screen: "list" });
  };
}
