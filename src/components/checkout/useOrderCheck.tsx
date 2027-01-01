"use client";
/**
 * The bot check when an order is placed without a code (Cloudflare Turnstile). Every try to place the order calls
 * `run()`, which gets a fresh token: one works once, and only for about five minutes. The KYC form stays mounted
 * underneath, so typed details and chosen files are untouched whatever happens here.
 */
import { Loader2 } from "lucide-react";
import { useCallback, useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { StorePhones } from "@/components/ui/StorePhones";
import { TurnstileCheck } from "./TurnstileCheck";

type Step = { is: "check" } | { is: "failed"; message: string } | { is: "placing" };

/** `siteKey` undefined: no check is set up, `run()` answers at once and nothing is shown. */
export function useOrderCheck(siteKey?: string) {
  const [step, setStep] = useState<Step | null>(null);
  /** makes each check a new one */
  const [n, setN] = useState(0);
  const resolver = useRef<((r: { token?: string } | null) => void) | null>(null);

  const check = () => {
    setN((x) => x + 1);
    setStep({ is: "check" });
  };
  /** A token for this one try, or null if the customer closes the dialog. After a token, call finish(). */
  const run = (): Promise<{ token?: string } | null> => {
    if (!siteKey) return Promise.resolve({});
    check();
    return new Promise((resolve) => {
      resolver.current = resolve;
    });
  };
  /** The order request is done: close the dialog. */
  const finish = useCallback(() => setStep(null), []);

  const answer = (r: { token: string } | null) => {
    setStep(r ? { is: "placing" } : null);
    resolver.current?.(r);
    resolver.current = null;
  };

  const dialog = (
    <Modal
      open={!!step}
      onOpenChange={(o) => !o && step?.is !== "placing" && answer(null)}
      onInteractOutside={(e) => e.preventDefault()}
      title="Placing your order"
      size="sm"
      mobileSheet={false}
    >
      <div className="space-y-4 px-5 py-5" data-testid="order-check">
        {step?.is === "check" && <TurnstileCheck key={n} siteKey={siteKey!} use="order" onToken={(token) => answer({ token })} onProblem={(message) => setStep({ is: "failed", message })} />}
        {step?.is === "failed" && (
          <>
            <p role="alert" className="text-sm text-danger" data-testid="order-check-error">
              Your order has not been placed yet. {step.message}
            </p>
            <p className="text-sm text-ink-muted">
              Your details and files are still in the form. Need help? Call the store: <StorePhones />
            </p>
          </>
        )}
        {step?.is === "placing" ? (
          <p role="status" className="flex items-center justify-center gap-2 py-6 text-sm text-ink-muted">
            <Loader2 className="h-5 w-5 animate-spin" /> Placing your order…
          </p>
        ) : (
          // also needed by the keyboard: the dialog lets Tab into Cloudflare's box only if something follows it
          <div className="flex flex-col gap-2">
            {step?.is === "failed" && (
              <Button variant="secondary" onClick={check} data-testid="order-check-retry">
                Try again
              </Button>
            )}
            <Button variant="ghost" onClick={() => answer(null)} data-testid="order-check-cancel">
              Cancel
            </Button>
          </div>
        )}
      </div>
    </Modal>
  );

  return { run, finish, dialog };
}
