"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, Check, Copy, Link2, MessageCircle } from "lucide-react";
import { postJson } from "@/components/admin/OrderActionDialogs";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import type { OrderActions } from "@/lib/adminOrderActions";

type Order = { id: string; ref: string; actions: OrderActions };
type Link = { url: string; whatsapp: string; mobile: string };

/** For a customer who lost their order page. Shown while the order still needs something from them. */
export function CustomerLink({ order }: { order: Order }) {
  const [open, setOpen] = useState(false);
  if (!order.actions.customerLink) return null;
  return (
    <>
      <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>
        <Link2 className="h-3.5 w-3.5" aria-hidden="true" /> Copy customer link
      </Button>
      {open && <LinkDialog order={order} onClose={() => setOpen(false)} />}
    </>
  );
}

/**
 * The link is loaded first and then copied or sent with a second tap: phones allow both only directly
 * from a tap, not after waiting for the server. It is forgotten when the dialog closes.
 */
function LinkDialog({ order, onClose }: { order: Order; onClose: () => void }) {
  const [link, setLink] = useState<Link | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<"yes" | "blocked" | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const asked = useRef(false);

  const load = useCallback(async () => {
    setError(null);
    const { ok, json } = await postJson(`/api/admin/orders/${order.id}/customer-link`, {});
    if (ok) setLink(json as unknown as Link);
    else setError(json.error?.message ?? "Could not load the link.");
  }, [order.id]);
  useEffect(() => {
    if (asked.current) return; // one audit entry each time
    asked.current = true;
    void load();
  }, [load]);

  async function copy() {
    if (!link) return;
    let ok = false;
    try {
      await navigator.clipboard.writeText(link.url);
      ok = true;
    } catch {
      // blocked, or not https: select the link on screen, so that it can also be copied by hand
      field.current?.focus();
      field.current?.setSelectionRange(0, link.url.length);
      ok = document.execCommand("copy");
    }
    setCopied(ok ? "yes" : "blocked");
  }

  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title="Customer link" description={`Order ${order.ref}`} size="sm" mobileSheet={false}>
      <div className="flex flex-col gap-4 p-5 text-sm">
        {error ? (
          <div role="alert" className="flex flex-col items-start gap-2 text-danger">
            {error}
            <Button size="sm" variant="secondary" onClick={() => void load()}>Try again</Button>
          </div>
        ) : !link ? (
          <p role="status" className="text-ink-muted">Loading the link…</p>
        ) : (
          <>
            <p className="flex items-start gap-2 rounded-xl border border-warn/20 bg-warn-soft p-3">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warn" aria-hidden="true" />
              <span>
                Send it only to <strong className="num whitespace-nowrap">{link.mobile}</strong>, the number on this order. Anyone with this link can open the customer&apos;s private order page.
              </span>
            </p>
            <input ref={field} readOnly value={link.url} aria-label="Customer link" onFocus={(e) => e.target.select()} className="h-10 w-full rounded-xl border border-line bg-bg px-3 text-xs text-ink-muted" data-testid="customer-link" />
            <div className="grid gap-2 sm:grid-cols-2">
              <Button onClick={() => void copy()}>
                {copied === "yes" ? <Check className="h-4 w-4" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />} {copied === "yes" ? "Copied" : "Copy link"}
              </Button>
              <a href={link.whatsapp} target="_blank" rel="noopener noreferrer" className="inline-flex h-11 items-center justify-center gap-2 rounded-xl border border-line px-4 text-sm font-medium hover:border-ink/30">
                <MessageCircle className="h-4 w-4 text-success" aria-hidden="true" /> Send on WhatsApp
              </a>
            </div>
            <p aria-live="polite" className={copied === "blocked" ? "text-danger" : "text-success"}>
              {copied === "yes" && "Link copied. Paste it into a message to the customer."}
              {copied === "blocked" && "This browser does not allow copying here. The link above is selected: copy it by hand, or use WhatsApp."}
            </p>
          </>
        )}
      </div>
    </Modal>
  );
}
