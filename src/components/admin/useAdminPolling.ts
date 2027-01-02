"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPoller, parseStoreHours, type CheckKind, type PollStatus } from "@/components/admin/livePolling";
import { SITE } from "@/lib/site";

/** 12 s by default; NEXT_PUBLIC_ADMIN_POLL_MS overrides it (e2e tests use 1 s). */
export const POLL_INTERVAL_MS = Math.max(1000, Number(process.env.NEXT_PUBLIC_ADMIN_POLL_MS) || 12_000);
/** Not shown to anyone. While no hours are set, a hidden tab still pauses at night, so that the database can sleep. */
const PAUSE_OUTSIDE = "Mon-Sun 09:00-23:00";
const STORE_HOURS = parseStoreHours(SITE.hours || PAUSE_OUTSIDE);

/**
 * Calls `poll` every POLL_INTERVAL_MS. Polling works on serverless hosting (Vercel), where an in-memory
 * event bus is not shared between instances. Usually it asks for changes only; for everything ("full")
 * every 10 minutes, on returning to the tab or the network, after a failed check, and when `check("full")`
 * is called. A hidden tab pauses outside store hours. `poll` should throw (or return false) when it failed.
 */
export function useAdminPolling(poll: (kind: CheckKind) => Promise<boolean | void>) {
  const [status, setStatus] = useState<PollStatus>("connecting");
  const ref = useRef(poll);
  useEffect(() => {
    ref.current = poll;
  });
  const poller = useRef<ReturnType<typeof createPoller> | null>(null);

  useEffect(() => {
    const p = createPoller({ poll: (kind) => ref.current(kind), onStatus: setStatus, visible: () => document.visibilityState === "visible", hours: STORE_HOURS });
    poller.current = p;
    const tick = () => void p.tick();
    const returned = () => void p.returned();
    tick();
    const timer = setInterval(tick, POLL_INTERVAL_MS);
    document.addEventListener("visibilitychange", returned);
    window.addEventListener("online", returned);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", returned);
      window.removeEventListener("online", returned);
    };
  }, []);

  const check = useCallback((kind: CheckKind) => void poller.current?.check(kind), []);
  return { status, check };
}
