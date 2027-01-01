"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowDown, ArrowRight, FileSearch, IndianRupee, PackageCheck, Truck } from "lucide-react";
import { AdminHeader } from "@/components/admin/AdminHeader";
import { CallbacksPanel } from "@/components/admin/CallbacksPanel";
import { DoorCheckLink } from "@/components/admin/DoorCheck";
import { DispatchDialog, HandOverDialog } from "@/components/admin/OrderActionDialogs";
import { DrawerToggle, OrderRow } from "@/components/admin/OrderRow";
import { OrderMoneyActions } from "@/components/admin/OrderMoneyActions";
import { ReportedPaymentActions } from "@/components/admin/PaymentCheck";
import { newReports, openReports } from "@/components/admin/paymentRules";
import { DepartureBadge, formatMoney, KycPill, MoneyBadges, PaymentPill, ReturningBadge, StatusPill } from "@/components/admin/pills";
import { SettingsStrip } from "@/components/admin/SettingsStrip";
import { SoundToggle } from "@/components/admin/SoundToggle";
import { applyChanges, type CheckKind, type PollStatus } from "@/components/admin/livePolling";
import { POLL_INTERVAL_MS, useAdminPolling } from "@/components/admin/useAdminPolling";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import { cn, formatInr, formatNumber, formatTime } from "@/lib/format";
import type { AdminLiveOrder, LiveAnswer } from "@/lib/adminOrders";
import type { SettingsDTO } from "@/lib/settings";
import { sound } from "@/lib/sound";

type Row = AdminLiveOrder & { _fresh?: boolean; _leaving?: boolean };

export function LiveDashboard({
  initial,
  initialSettings,
}: {
  initial: LiveAnswer;
  initialSettings: SettingsDTO;
}) {
  const [rows, setRows] = useState<Row[]>(initial.orders);
  const rowsRef = useRef(rows);
  useEffect(() => {
    rowsRef.current = rows;
  }, [rows]);
  const [settings, setSettings] = useState(initialSettings);
  const [dialog, setDialog] = useState<{
    kind: "dispatch" | "handover";
    order: AdminLiveOrder;
  } | null>(null);
  /** counts the successful checks; the callbacks panel follows them */
  const [checked, setChecked] = useState({ n: 0, full: true });
  /** from the last answer; the server says what changed since */
  const cursor = useRef(initial.cursor);
  const [newBelow, setNewBelow] = useState(0);
  const tableEnd = useRef<HTMLDivElement>(null);
  const thresholdRef = useRef(settings.highValueThresholdInr);
  /** ids already announced (so a sound plays exactly once per new order) */
  const seen = useRef(new Set(initial.orders.map((o) => o.id)));
  /** reported payments on closed orders: not in the list, but staff must see them too */
  const [closedReports, setClosedReports] = useState(initial.closedReports ?? []);
  /** reports already announced, in the same way */
  const [announced] = useState(() => {
    const keys = new Set<string>();
    newReports(keys, [...openReports(initial.orders), ...(initial.closedReports ?? [])]);
    return keys;
  });
  const toast = useToast();
  useEffect(() => {
    thresholdRef.current = settings.highValueThresholdInr;
  }, [settings.highValueThresholdInr]);

  const removeLater = useCallback((id: string) => {
    setRows((rs) => rs.map((r) => (r.id === id ? { ...r, _leaving: true } : r)));
    setTimeout(() => setRows((rs) => rs.filter((r) => r.id !== id)), 650);
  }, []);

  /** Runs every POLL_INTERVAL_MS (12 s) and reads what changed, or everything (see useAdminPolling): new orders ding once, changed orders update in place, closed ones slide out. A newly reported payment dings like a new order. */
  const poll = useCallback(async (kind: CheckKind) => {
    const since = kind === "full" ? "" : `&since=${encodeURIComponent(cursor.current)}`;
    const r = await fetch(`/api/admin/orders?scope=live${since}`, { cache: "no-store" });
    if (!r.ok) return false;
    const { orders, closed, full, cursor: next, closedReports: late } = (await r.json()) as LiveAnswer;
    cursor.current = next;
    let arrived = 0;
    const dinged = new Set<string>();
    for (const o of orders)
      if (!seen.current.has(o.id)) {
        seen.current.add(o.id);
        dinged.add(o.id);
        arrived++;
        sound.notifyOrder(o, thresholdRef.current);
      }
    if (late) setClosedReports(late);
    const reports = newReports(announced, [...openReports(orders), ...(late ?? [])]);
    for (const r of reports) {
      if (!dinged.has(r.id)) sound.notifyOrder(r, thresholdRef.current);
      toast({ title: `${r.extra ? "Another payment" : "Payment"} reported - ${r.ref}`, description: `${r.amountInr === null ? `Customer says they paid by UPI, amount not stated${r.extra ? "" : ` (order total ${formatMoney(r.totalInr)})`}` : `${formatMoney(r.amountInr)} by UPI`}${r.extra ? ", though the order is already paid" : ""}. Look for it in the shop's UPI app.` });
    }
    const answer = { rows: orders, closed, full };
    for (const id of applyChanges<Row>(rowsRef.current.filter((x) => !x._leaving), answer).removed) removeLater(id);
    if (orders.length)
      setRows((rs) => {
        const { kept, added } = applyChanges<Row>(rs, answer);
        const reported = new Set(reports.map((r) => r.id));
        return [...kept.map((o) => (reported.has(o.id) ? { ...o, _fresh: true } : o)), ...added.map((o) => ({ ...o, _fresh: true }))];
      });
    if (arrived) {
      const end = tableEnd.current;
      if (end && end.getBoundingClientRect().top > window.innerHeight) setNewBelow((n) => n + arrived);
    }
    setChecked((c) => ({ n: c.n + 1, full }));
    return true;
  }, [removeLater, announced, toast]);

  const { status, check } = useAdminPolling(poll);

  useEffect(() => {
    if (!newBelow) return;
    const end = tableEnd.current;
    if (!end) return;
    const io = new IntersectionObserver(([e]) => e.isIntersecting && setNewBelow(0));
    io.observe(end);
    return () => io.disconnect();
  }, [newBelow]);

  const done = () => {
    setDialog(null);
    check("changes"); // show the result now instead of on the next tick
  };
  const toCheck = openReports(rows.filter((r) => !r._leaving)).length + closedReports.length;
  const highCount = rows.filter((r) => r.totalInr > settings.highValueThresholdInr).length;

  return (
    <>
      <AdminHeader
        active="live"
        title="Live Orders"
        right={
          <div className="flex items-center gap-3">
            <StreamBadge status={status} />
            <SoundToggle />
          </div>
        }
      >
        <SettingsStrip
          initial={settings}
          onChange={(s) => {
            setSettings(s);
            check("full");
          }}
        />
      </AdminHeader>

      <main className="mx-auto flex max-w-[1600px] flex-col gap-4 px-6 py-5 xl:flex-row xl:items-start">
        <section
          aria-label="Live orders"
          className="min-w-0 flex-1 rounded-xl border border-line bg-surface"
        >
          <div className="flex items-center gap-3 border-b border-line px-4 py-2.5">
            <h2 className="text-sm font-semibold">
              Open orders{" "}
              <span className="text-ink-muted num">({rows.filter((r) => !r._leaving).length})</span>
            </h2>
            {highCount > 0 && <Badge tone="warn">{highCount} high value</Badge>}
            <span className="ml-auto text-xs text-ink-muted">
              Oldest first · new orders appear at the bottom
            </span>
          </div>
          {toCheck > 0 && (
            <Link
              href="/admin/history?chip=payment_check"
              data-testid="payments-to-check"
              className="flex flex-wrap items-center gap-x-2 gap-y-0.5 border-b border-danger/20 bg-danger/5 px-4 py-2 text-sm hover:bg-danger/10"
            >
              <IndianRupee className="h-4 w-4 text-danger" aria-hidden="true" />
              <strong className="text-danger">{toCheck} payment{toCheck === 1 ? "" : "s"} to check</strong>
              {closedReports.length > 0 && <span>{closedReports.length === toCheck ? "" : "including "}{closedReports.length} on {closedReports.length === 1 ? "a closed order" : "closed orders"}</span>}
              <span className="inline-flex items-center gap-1 font-medium text-accent">Show in Order History <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" /></span>
            </Link>
          )}
          <div className="@container overflow-x-auto">
            {/* six stacked columns: fits the dashboard width without horizontal scrolling */}
            <table className="w-full text-[13px]" data-testid="live-orders">
              <thead>
                <tr className="border-b border-line text-left text-[11px] uppercase tracking-wide text-ink-muted">
                  {["Order", "Currency", "Total INR", "Delivery", "KYC / Payment", "Actions"].map(
                    (h) => (
                      <th
                        key={h}
                        scope="col"
                        className={cn("px-3 py-2 font-medium", h === "Total INR" && "text-right")}
                      >
                        {h}
                      </th>
                    ),
                  )}
                </tr>
              </thead>
              <tbody>
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={6} className="px-4 py-12 text-center text-ink-muted">
                      No open orders. New orders will appear here in real time.
                    </td>
                  </tr>
                )}
                {rows.map((o) => {
                  const high = o.totalInr > settings.highValueThresholdInr;
                  const { release } = o.actions; // decided by the server's own rules
                  return (
                    <OrderRow
                      key={o.id}
                      orderId={o.id}
                      orderRef={o.ref}
                      colSpan={6}
                      // a passed departure date shows in the drawer too, and comes without a write
                      refreshKey={`${o.version}/${o.actions.departurePassed ?? ""}`}
                      retryKey={checked.n}
                      leaving={o._leaving}
                      onChanged={() => check("changes")}
                      data-order-ref={o.ref}
                      data-high-value={high ? "true" : undefined}
                      className={cn(
                        "border-b border-line align-top transition-all duration-500 last:border-0",
                        high ? "border-l-4 border-l-warn bg-warn-soft/70" : "hover:bg-accent-soft/40",
                        o._fresh && !high && "animate-[row-highlight_2.5s_ease-out]",
                        o._fresh && high && "outline outline-2 -outline-offset-2 outline-warn/40",
                        o._leaving && "pointer-events-none translate-x-4 opacity-0",
                      )}
                    >
                      <td className="px-3 py-2.5">
                        <div className="flex items-start gap-2.5">
                          <DrawerToggle />
                          <div>
                            <CopyRef value={o.ref} />
                            <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-ink-muted">
                              <span className="num">{formatTime(o.createdAt)}</span>
                              <StatusPill status={o.status} unverified={o.unverifiedPayment} />
                              {high && <Badge tone="warn">High value</Badge>}
                              <DepartureBadge passed={o.actions.departurePassed} />
                              <ReturningBadge fromRef={o.savedFromRef} />
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="flex items-center gap-1.5">
                          <Badge tone={o.side === "BUY" ? "accent" : "neutral"}>
                            {o.side === "BUY" ? "Buy" : "Sell"}
                          </Badge>
                          <span className="num">
                            {o.lines
                              .map((l) => `${l.currency} ${formatNumber(l.forexAmount)}`)
                              .join(" + ")}
                          </span>
                        </div>
                        {o.customerName && (
                          <div className="mt-1 text-[11px] text-ink-muted">{o.customerName}</div>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right font-semibold num whitespace-nowrap">
                        {formatInr(o.totalInr, 0)}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <div>{o.fulfilment === "COURIER" ? "Courier" : "Store Pickup"}</div>
                        <a
                          href={`tel:${o.mobile}`}
                          className="mt-0.5 inline-block text-[12px] text-accent num hover:underline"
                        >
                          {o.mobile}
                        </a>
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="flex flex-col items-start gap-1">
                          <KycPill status={o.kycStatus} />
                          <PaymentPill status={o.paymentStatus} mode={o.paymentMode} unverified={o.unverifiedPayment} />
                          <MoneyBadges money={o} />
                        </div>
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="flex flex-wrap gap-1.5">
                          <a
                            href={`/admin/orders/${o.id}/kyc`}
                            target="_blank"
                            rel="noopener"
                            className="inline-flex h-8 items-center gap-1 rounded-lg border border-line px-2.5 text-xs font-medium hover:border-ink/30"
                            aria-label={`Open KYC for ${o.ref} in a new tab`}
                          >
                            <FileSearch className="h-3.5 w-3.5" /> KYC
                          </a>
                          {o.actions.doorCheck && <DoorCheckLink orderId={o.id} orderRef={o.ref} step={o.actions.doorCheck} />}
                          <ReportedPaymentActions order={o} />
                          <OrderMoneyActions order={o} />
                          {release?.ready && release.action === "DISPATCH" && (
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() => setDialog({ kind: "dispatch", order: o })}
                            >
                              <Truck className="h-3.5 w-3.5" /> Mark Dispatched
                            </Button>
                          )}
                          {release?.ready && release.action === "HAND_OVER" && (
                            <Button
                              size="sm"
                              onClick={() => setDialog({ kind: "handover", order: o })}
                            >
                              <PackageCheck className="h-3.5 w-3.5" /> Handed Over
                            </Button>
                          )}
                          {release?.counterPayment && (
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() => setDialog({ kind: "handover", order: o })}
                            >
                              <PackageCheck className="h-3.5 w-3.5" /> Pay at store
                            </Button>
                          )}
                          {release && !release.ready && (
                            <p className="basis-full text-[11px] text-ink-muted">{release.note}</p>
                          )}
                        </div>
                      </td>
                    </OrderRow>
                  );
                })}
              </tbody>
            </table>
            <div ref={tableEnd} />
          </div>
        </section>
        <CallbacksPanel check={checked} />
      </main>

      {newBelow > 0 && (
        <button
          type="button"
          onClick={() => {
            tableEnd.current?.scrollIntoView({ behavior: "smooth", block: "end" });
            setNewBelow(0);
          }}
          className="fixed bottom-6 left-1/2 z-30 inline-flex -translate-x-1/2 items-center gap-1.5 rounded-full bg-accent px-4 py-2 text-sm font-medium text-white shadow-lg"
        >
          <ArrowDown className="h-4 w-4" /> {newBelow} new order{newBelow > 1 ? "s" : ""} below
        </button>
      )}

      {dialog?.kind === "dispatch" && (
        <DispatchDialog order={dialog.order} onClose={done} onDone={done} />
      )}
      {dialog?.kind === "handover" && (
        <HandOverDialog order={dialog.order} onClose={done} onDone={done} />
      )}
    </>
  );
}

function StreamBadge({ status }: { status: PollStatus }) {
  const map = {
    live: { label: `Live · checks every ${POLL_INTERVAL_MS / 1000}s`, cls: "bg-success" },
    connecting: { label: "Connecting…", cls: "bg-ink-muted" },
    offline: { label: "Offline - retrying", cls: "bg-warn" },
    paused: { label: "Paused until the store opens", cls: "bg-ink-muted" },
  } as const;
  const s = map[status];
  return (
    <span
      className="inline-flex items-center gap-1.5 text-xs text-ink-muted"
      data-stream-status={status}
      aria-live="polite"
    >
      <span className={cn("h-2 w-2 rounded-full", s.cls, status === "live" && "animate-pulse")} />
      {s.label}
    </span>
  );
}

/** Order ID that copies itself to the clipboard when clicked (no separate copy button). */
function CopyRef({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      // fallback for non-secure contexts
      const t = document.createElement("textarea");
      t.value = value;
      document.body.appendChild(t);
      t.select();
      document.execCommand("copy");
      t.remove();
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return (
    <button
      type="button"
      onClick={copy}
      title="Click to copy"
      aria-label={`Copy order ID ${value}`}
      className="relative -mx-1 rounded px-1 text-left font-semibold whitespace-nowrap num underline decoration-dotted decoration-ink/25 underline-offset-4 transition-colors hover:bg-accent-soft hover:text-accent hover:decoration-accent/50"
    >
      {value}
      <span
        aria-live="polite"
        className={cn(
          "pointer-events-none absolute left-full top-1/2 ml-1.5 -translate-y-1/2 rounded bg-ink px-1.5 py-0.5 text-[10px] font-medium text-white transition-opacity",
          copied ? "opacity-100" : "opacity-0",
        )}
      >
        {copied ? "Copied" : ""}
      </span>
    </button>
  );
}
