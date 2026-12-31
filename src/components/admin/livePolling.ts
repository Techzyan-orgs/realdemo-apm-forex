/** When and what the live dashboard asks for, and how an answer changes the list. Pure. */

/* ---------- store hours ---------- */

const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
type Opening = { days: number[]; from: number; to: number };

const minutes = (t: string) => {
  const [h, m] = t.split(":").map(Number);
  return h <= 24 && m < 60 && h * 60 + m <= 1440 ? h * 60 + m : NaN;
};

/**
 * "Mon-Sun 09:00-23:00", also "Mon-Fri 09:00-18:00, Sat 10:00-14:00" and hours past midnight.
 * null if any part of it cannot be read, so a typing mistake never silences the dashboard.
 */
export function parseStoreHours(text: string): Opening[] | null {
  const out: Opening[] = [];
  for (const part of text.split(/[,;]/)) {
    const m = part.trim().toLowerCase().match(/^([a-z]{3})[a-z]*(?:\s*[-–]\s*([a-z]{3})[a-z]*)?\s+(\d{1,2}:\d{2})\s*[-–]\s*(\d{1,2}:\d{2})$/);
    if (!m) return null;
    const [first, last] = [DAYS.indexOf(m[1]), DAYS.indexOf(m[2] ?? m[1])];
    const [from, to] = [minutes(m[3]), minutes(m[4])];
    if (first < 0 || last < 0 || Number.isNaN(from) || Number.isNaN(to) || from === to) return null;
    out.push({ days: Array.from({ length: ((last - first + 7) % 7) + 1 }, (_, i) => (first + i) % 7), from, to });
  }
  return out;
}

/** In India time, whatever the computer's own time zone is. Unreadable hours (null) count as open. */
export function isStoreOpen(hours: Opening[] | null, now: number): boolean {
  if (!hours) return true;
  const ist = new Date(now + 330 * 60_000);
  const day = ist.getUTCDay();
  const t = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  return hours.some(({ days, from, to }) =>
    from < to
      ? days.includes(day) && t >= from && t < to
      : (days.includes(day) && t >= from) || (days.includes((day + 6) % 7) && t < to),
  );
}

/* ---------- what to ask for ---------- */

export const FULL_REFRESH_MS = 10 * 60_000;
export type CheckKind = "full" | "changes";

/** A hidden tab pauses outside store hours, so that a tab left open overnight lets the database sleep. */
export function planCheck(s: { visible: boolean; storeOpen: boolean; lastFullAt: number; now: number }): CheckKind | "pause" {
  if (!s.visible && !s.storeOpen) return "pause";
  return s.now - s.lastFullAt >= FULL_REFRESH_MS ? "full" : "changes";
}

/* ---------- applying an answer ---------- */

/** `closed`: ids of rows to drop; only in an answer with changes. A full answer lists every open row. */
export type Changes<T> = { rows: T[]; closed: string[]; full: boolean };

/**
 * `known`: rows on screen. `added`: rows that were not there. `removed`: ids to take away.
 * A row whose version did not move keeps its object, except in a full answer: notes that depend on the
 * date ("Departure date passed") change without a write.
 */
export function applyChanges<T extends { id: string; version: string }>(known: T[], c: Changes<T>) {
  const got = new Map(c.rows.map((r) => [r.id, r]));
  const have = new Set(known.map((r) => r.id));
  const closed = new Set(c.closed);
  return {
    kept: known.map((r) => {
      const next = got.get(r.id);
      return next && (c.full || next.version !== r.version) ? { ...r, ...next } : r;
    }),
    added: c.rows.filter((r) => !have.has(r.id)),
    removed: known.filter((r) => (c.full ? !got.has(r.id) : closed.has(r.id))).map((r) => r.id),
  };
}

/* ---------- the schedule ---------- */

export type PollStatus = "connecting" | "live" | "offline" | "paused";
type Deps = { poll: (kind: CheckKind) => Promise<boolean | void>; onStatus: (s: PollStatus) => void; visible: () => boolean; hours: Opening[] | null; now?: () => number };

/**
 * One check at a time, so an older answer can never overwrite a newer one; one asked for meanwhile runs
 * right after it. The caller starts with a full list on screen, so the first check asks for changes.
 */
export function createPoller({ poll, onStatus, visible, hours, now = Date.now }: Deps) {
  /** 0 = the next check must be a full one */
  let lastFullAt = now();
  let running = false;
  let queued: CheckKind | null = null;

  async function check(kind: CheckKind) {
    if (running) {
      queued = kind === "full" ? "full" : (queued ?? kind);
      return;
    }
    running = true;
    for (let todo: CheckKind | null = kind; todo; ) {
      const startedAt = now();
      const full = todo === "full" || lastFullAt === 0;
      let ok = false;
      try {
        ok = (await poll(full ? "full" : "changes")) !== false;
      } catch {
        /* no connection */
      }
      if (!ok) lastFullAt = 0;
      else if (full) lastFullAt = startedAt;
      onStatus(ok ? "live" : "offline");
      todo = queued;
      queued = null;
    }
    running = false;
  }

  return {
    check,
    /** the timer; a check still under way covers it */
    async tick() {
      const plan = planCheck({ visible: visible(), storeOpen: isStoreOpen(hours, now()), lastFullAt, now: now() });
      if (plan === "pause") onStatus("paused");
      else if (!running) await check(plan);
    },
    /** back to the tab, or back online */
    async returned() {
      if (visible()) await check("full");
    },
  };
}
