import { cn } from "@/lib/format";
import { GANESHA_BOX as B, GANESHA_PATH } from "./ganesha";

const SYMBOL_HEIGHT = 40;
const SCALE = SYMBOL_HEIGHT / B.height;

/** The Ganesha symbol with the "APB Forex" name; `inverted` is for dark backgrounds. */
export function Logo({ className, inverted = false }: { className?: string; inverted?: boolean }) {
  const ink = inverted ? "#FFFFFF" : "#0E1726";
  return (
    <svg viewBox="0 0 154 42" role="img" aria-label="APB Forex" className={cn("h-[42px] w-auto", className)}>
      <path d={GANESHA_PATH} transform={`translate(0 1) scale(${SCALE.toFixed(5)}) translate(${-B.x} ${-B.y})`} fill={inverted ? "#FFFFFF" : "#0F766E"} />
      <text x="40" y="27.5" fontFamily="var(--font-jakarta), system-ui, sans-serif" fontWeight="700" fontSize="17" fill={ink} letterSpacing="-0.2">
        APB
      </text>
      <text x="83" y="27.5" fontFamily="var(--font-jakarta), system-ui, sans-serif" fontWeight="600" fontSize="17" fill={inverted ? "#CDEDE7" : "#0F766E"}>
        Forex
      </text>
    </svg>
  );
}
