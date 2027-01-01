"use client";
import { Check, Copy } from "lucide-react";
import { useState } from "react";

/** Copies `value`. `label` names it for screen readers: "Copy order ID". */
export function CopyButton({ value, label, ...rest }: { value: string; label: string; "data-testid"?: string }) {
  const [state, setState] = useState<"idle" | "done" | "failed">("idle");
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setState("done");
        } catch {
          setState("failed"); // not allowed in this browser: the value is on the page to copy by hand
        }
        setTimeout(() => setState("idle"), 1800);
      }}
      className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs font-medium text-ink hover:border-ink/30"
      aria-label={label}
      {...rest}
    >
      {state === "done" ? <Check className="h-3.5 w-3.5 text-success" /> : <Copy className="h-3.5 w-3.5" />}
      <span aria-live="polite">{state === "done" ? "Copied" : state === "failed" ? "Not copied" : "Copy"}</span>
    </button>
  );
}
