"use client";
import { buttonClass } from "@/components/ui/Button";
import { useStartOrder } from "./useStartOrder";

export function StartOrderButton({ code, side, children }: { code: string; side: "BUY" | "SELL"; children: React.ReactNode }) {
  const start = useStartOrder(side);
  return (
    <button type="button" onClick={() => start(code)} className={buttonClass(side === "BUY" ? "primary" : "secondary", "lg")} data-testid={`start-${side.toLowerCase()}`}>
      {children}
    </button>
  );
}
