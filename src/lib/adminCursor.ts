/**
 * "What changed since my last check?" for the admin polling routes. The cursor is this server's time
 * just before it read the database; the browser only hands it back.
 */

/**
 * Each check looks this far behind the cursor. A row gets its `updatedAt` before its transaction
 * commits, so it can become visible with a time that has already been passed. Longer than the longest
 * transaction (20 s, src/lib/db.ts) plus the clock difference between server instances. The browser
 * drops the repeats by `version`.
 */
export const CURSOR_OVERLAP_MS = 60_000;

export const newCursor = (now = new Date()) => now.toISOString();

/** Rows with updatedAt from here on may be new to this browser. null = no usable cursor: send everything. */
export function changedFrom(cursor: string | null, now = new Date()): Date | null {
  const t = cursor && /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(cursor) ? Date.parse(cursor) : NaN;
  // a cursor from the future would hide changes until its time comes
  if (Number.isNaN(t) || t > now.getTime() + CURSOR_OVERLAP_MS) return null;
  return new Date(t - CURSOR_OVERLAP_MS);
}
