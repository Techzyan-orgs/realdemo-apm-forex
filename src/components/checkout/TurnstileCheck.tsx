"use client";
/**
 * Cloudflare Turnstile, shown only where a code is asked for at checkout. It gives one fresh token and is then
 * taken away again: every new code mounts a new check, because a token works once. Most customers see only
 * the short text; the box appears when Cloudflare wants a click.
 */
import { Loader2, ShieldCheck } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { TURNSTILE_ACTION } from "@/lib/turnstileAction";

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
const failed = (code: string) => `The security check did not finish${code ? ` (code ${code})` : ""}. Please try again.`;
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

export function TurnstileCheck({ siteKey, onToken, onProblem }: { siteKey: string; onToken: (token: string) => void; onProblem: (message: string) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [asks, setAsks] = useState(false);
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
        timer = setTimeout(() => end(() => problem(SLOW)), ANSWER_TIMEOUT_MS);
        id = t.render(box.current, {
          sitekey: siteKey,
          action: TURNSTILE_ACTION,
          theme: "light",
          // "flexible" needs 300 px; the smallest phones get the narrow box
          size: box.current.clientWidth >= 300 ? "flexible" : "compact",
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
            if (live) setAsks(true);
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
  }, [siteKey]);

  return (
    <div data-testid="otp-check">
      <p role="status" className="flex items-center gap-2 py-1 text-sm text-ink-muted">
        {asks ? <ShieldCheck className="h-4 w-4 shrink-0 text-accent" aria-hidden="true" /> : <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true" />}
        {asks ? "Please confirm below that you are human. Then we send your code." : "Quick security check…"}
      </p>
      {/* a little wider than the text, so that the box fits on a 360 px screen */}
      <div ref={box} className="-mx-2.5 [&:not(:empty)]:mt-2" />
    </div>
  );
}
