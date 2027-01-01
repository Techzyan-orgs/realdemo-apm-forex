"use client";
/**
 * Cloudflare Turnstile at checkout: before a code is sent, or, without codes, when the order is placed. It gives
 * one fresh token and is then taken away again: every new try mounts a new check, because a token works once.
 * Most customers see only the short text; the box appears when Cloudflare wants a click.
 */
import { Loader2, ShieldCheck } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { cn } from "@/lib/format";
import { TURNSTILE_ACTION, type CheckFor } from "@/lib/turnstileAction";

type Options = {
  sitekey: string;
  action: string;
  theme: "light";
  size: "flexible" | "compact";
  appearance: "interaction-only";
  "response-field": false;
  "retry-interval": number;
  callback: (token: string) => void;
  "error-callback": (code?: string | number) => boolean;
  "unsupported-callback": () => void;
  "before-interactive-callback": () => void;
};
type Turnstile = { render: (el: HTMLElement, o: Options) => string | undefined; remove: (id: string) => void };
declare global {
  interface Window {
    turnstile?: Turnstile;
  }
}

const SRC = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
const LOAD_TIMEOUT_MS = 15_000;
/** without a token, an error or a question by then, something in between is blocking */
const ANSWER_TIMEOUT_MS = 25_000;

const BLOCKED = "The security check could not load. Check your internet connection, switch off any ad blocker for this site, and try again.";
const SLOW = "The security check is taking too long. Please try again.";
const OLD_BROWSER = "This browser cannot run the security check. Please open the site in an up-to-date browser.";
const failed = (code: string) => `The security check did not finish${code ? ` (error ${code})` : ""}. Please try again.`;
/** wrong key, wrong site, wrong clock: trying again by itself does not help */
const FINAL = /^(110[12]|200100|400)/;

let loading: Promise<Turnstile> | null = null;
function load(): Promise<Turnstile> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  loading ??= new Promise<Turnstile>((resolve, reject) => {
    const s = document.createElement("script");
    const end = (ok: boolean) => {
      clearTimeout(timer);
      if (ok && window.turnstile) return resolve(window.turnstile);
      // forget this try, so that "Try again" really loads the script again
      s.remove();
      loading = null;
      reject(new Error("turnstile"));
    };
    const timer = setTimeout(() => end(false), LOAD_TIMEOUT_MS);
    s.src = SRC;
    s.async = true;
    s.onload = () => end(true);
    s.onerror = () => end(false);
    document.head.append(s);
  });
  return loading;
}

export function TurnstileCheck({ siteKey, use, onToken, onProblem }: { siteKey: string; use: CheckFor; onToken: (token: string) => void; onProblem: (message: string) => void }) {
  const box = useRef<HTMLDivElement>(null);
  /** the size of the box, once Cloudflare wants a click */
  const [asks, setAsks] = useState<"flexible" | "compact" | null>(null);
  const token = useEffectEvent(onToken);
  const problem = useEffectEvent(onProblem);

  useEffect(() => {
    let live = true;
    let api: Turnstile | undefined;
    let id: string | undefined;
    let errors = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const end = (tell: () => void) => {
      if (!live) return;
      live = false;
      clearTimeout(timer);
      tell();
    };
    load().then(
      (t) => {
        if (!live || !box.current) return;
        api = t;
        // "flexible" needs 300 px; the smallest phones get the narrow box
        const size = box.current.clientWidth >= 300 ? "flexible" : "compact";
        timer = setTimeout(() => end(() => problem(SLOW)), ANSWER_TIMEOUT_MS);
        id = t.render(box.current, {
          sitekey: siteKey,
          action: TURNSTILE_ACTION[use],
          theme: "light",
          size,
          appearance: "interaction-only",
          "response-field": false,
          "retry-interval": 2000,
          callback: (value) => end(() => token(value)),
          "error-callback": (code) => {
            const c = String(code ?? "").replace(/\D/g, "").slice(0, 8);
            // one quiet retry by the widget itself, for a short network problem
            if (++errors > 1 || FINAL.test(c)) end(() => problem(c === "200500" ? BLOCKED : failed(c)));
            return true;
          },
          "unsupported-callback": () => end(() => problem(OLD_BROWSER)),
          "before-interactive-callback": () => {
            clearTimeout(timer); // now it waits for the customer
            if (live) setAsks(size);
          },
        });
      },
      () => end(() => problem(BLOCKED)),
    );
    return () => {
      live = false;
      clearTimeout(timer);
      if (api && id) api.remove(id);
    };
  }, [siteKey, use]);

  return (
    <div data-testid="bot-check">
      <p role="status" className="flex items-center gap-2 py-1 text-sm text-ink-muted">
        {asks ? <ShieldCheck className="h-4 w-4 shrink-0 text-accent" aria-hidden="true" /> : <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true" />}
        {asks ? `Please confirm below that you are human. Then we ${use === "code" ? "send your code" : "place your order"}.` : "Quick security check…"}
      </p>
      {/* a little wider than the text, so that the box fits on a 360 px screen */}
      <div className={cn("relative -mx-2.5", asks && "mt-2", asks === "flexible" && "min-h-[65px]", asks === "compact" && "min-h-[140px]")}>
        {/* Cloudflare's box can take several seconds to draw, and a page is not told when it has. So this lies
            behind it: seen through the frame while that is still empty, covered by the box afterwards. */}
        {asks && (
          <p aria-hidden="true" className={cn("absolute inset-y-0 left-0 flex items-center justify-center gap-2 text-center text-sm text-ink-muted", asks === "compact" ? "w-[150px] flex-col px-2" : "w-full")} data-testid="bot-check-loading">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading the check…
          </p>
        )}
        <div ref={box} className="relative" />
      </div>
    </div>
  );
}
