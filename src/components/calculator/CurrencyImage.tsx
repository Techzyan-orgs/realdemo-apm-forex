"use client";
/* eslint-disable @next/next/no-img-element */
import { useState } from "react";
import { cn } from "@/lib/format";

/**
 * Banknote image (/public/currencies, or uploaded in the admin).
 * Falls back to a designed tile (symbol + code on a soft gradient) if there is no image.
 */
export function CurrencyImage({ code, src, symbol, className, size = "md", alt = "" }: { /** only where no text beside it names the currency */ alt?: string; code: string; src?: string; symbol?: string; className?: string; size?: "sm" | "md" }) {
  const [failed, setFailed] = useState<string | null>(null);
  if (!src || failed === src)
    return (
      <div
        aria-hidden="true"
        className={cn(
          "relative grid aspect-[3/2] place-items-center overflow-hidden bg-gradient-to-br from-accent-soft via-surface to-[#f1efe8]",
          className,
        )}
      >
        <span className={cn("font-display font-bold text-accent/80", size === "sm" ? "text-sm" : "text-3xl")}>{symbol ?? code}</span>
        {size === "md" && <span className="absolute bottom-1.5 right-2 text-[10px] font-semibold tracking-widest text-ink-muted">{code}</span>}
      </div>
    );
  return (
    <img
      src={src}
      alt={alt}
      aria-hidden={alt ? undefined : true}
      loading="lazy"
      onError={() => setFailed(src)}
      className={cn("aspect-[3/2] object-cover", className)}
    />
  );
}
