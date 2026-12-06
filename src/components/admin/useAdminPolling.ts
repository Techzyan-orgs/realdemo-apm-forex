"use client";
import { useEffect, useRef, useState } from "react";

export type PollStatus = "connecting" | "live" | "offline";
/** 12 s by default; NEXT_PUBLIC_ADMIN_POLL_MS overrides it (e2e tests use 1 s). */
export const POLL_INTERVAL_MS = Math.max(1000, Number(process.env.NEXT_PUBLIC_ADMIN_POLL_MS) || 12_000);

/**
 * Calls `poll` every POLL_INTERVAL_MS (and straight away when the tab regains focus or the
 * network comes back). Polling works on serverless hosting (Vercel), where an in-memory event
 * bus is not shared between instances. `poll` should throw (or return false) when the request failed.
 */
export function useAdminPolling(poll: () => Promise<boolean | void>) {
  const [status, setStatus] = useState<PollStatus>("connecting");
  const ref = useRef(poll);
  useEffect(() => {
    ref.current = poll;
  });

  useEffect(() => {
    let stopped = false;
    let running = false;
    const tick = async () => {
      if (stopped || running) return;
      running = true;
      try {
        const ok = await ref.current();
        if (!stopped) setStatus(ok === false ? "offline" : "live");
      } catch {
        if (!stopped) setStatus("offline");
      } finally {
        running = false;
      }
    };
    void tick();
    const timer = setInterval(() => void tick(), POLL_INTERVAL_MS);
    const now = () => document.visibilityState === "visible" && void tick();
    document.addEventListener("visibilitychange", now);
    window.addEventListener("online", now);
    return () => {
      stopped = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", now);
      window.removeEventListener("online", now);
    };
  }, []);

  return status;
}
