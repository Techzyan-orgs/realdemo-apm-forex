import { describe, expect, it, vi } from "vitest";
import { applyChanges, createPoller, FULL_REFRESH_MS, isStoreOpen, parseStoreHours, type CheckKind, type PollStatus } from "@/components/admin/livePolling";
import { changedFrom, CURSOR_OVERLAP_MS, newCursor } from "@/lib/adminCursor";

const at = (iso: string) => Date.parse(`${iso}+05:30`); // India time; 2026-12-31 is a Thursday

describe("store hours", () => {
  const open = (text: string, iso: string) => isStoreOpen(parseStoreHours(text), at(iso));

  it("reads the configured hours in India time", () => {
    const h = "Mon-Sun 09:00-23:00";
    expect(["08:59", "09:00", "22:59", "23:00", "02:00"].map((t) => open(h, `2026-12-31T${t}`))).toEqual([false, true, true, false, false]);
  });
  it("reads different days, single days and hours past midnight", () => {
    const h = "Mon-Fri 09:00-18:00, Sat 10:00 - 14:00";
    expect([open(h, "2027-01-01T17:00"), open(h, "2027-01-02T17:00"), open(h, "2027-01-02T11:00"), open(h, "2027-01-03T11:00")]).toEqual([true, false, true, false]);
    expect([open("Sat-Mon 10:00-12:00", "2027-01-03T11:00"), open("Sat-Mon 10:00-12:00", "2026-12-31T11:00")]).toEqual([true, false]); // over the week end
    const late = "Friday 18:00-02:00";
    expect([open(late, "2027-01-01T23:00"), open(late, "2027-01-02T01:59"), open(late, "2027-01-02T02:00"), open(late, "2027-01-01T01:00")]).toEqual([true, true, false, false]);
  });
  it("never closes when any part cannot be read", () => {
    for (const bad of ["", "Open daily", "Mon-Sun 9am-11pm", "Mon-Sun 09:00-23:00, Sun closed", "Mon-Sun 09:00-25:00", "Mon-Sun 09:00-09:00", "Foo-Sun 09:00-23:00"]) {
      expect(parseStoreHours(bad), bad).toBeNull();
      expect(open(bad, "2026-12-31T03:00")).toBe(true);
    }
  });
});

describe("poller", () => {
  const setup = (start = "2026-12-31T12:00", hours = "Mon-Sun 09:00-23:00") => {
    const s = { now: at(start), visible: true, asked: [] as CheckKind[], status: [] as PollStatus[], answer: async (): Promise<boolean | void> => {} };
    const p = createPoller({ poll: (k) => (s.asked.push(k), s.answer()), onStatus: (x) => void s.status.push(x), visible: () => s.visible, hours: parseStoreHours(hours), now: () => s.now });
    const after = async (ms: number) => {
      s.now += ms;
      s.asked = [];
      await p.tick();
      return s.asked;
    };
    return { s, p, after };
  };

  it("asks for changes, and for everything every 10 minutes", async () => {
    const { after } = setup();
    expect(await after(0)).toEqual(["changes"]);
    expect(await after(FULL_REFRESH_MS - 1)).toEqual(["changes"]);
    expect(await after(1)).toEqual(["full"]);
    expect(await after(12_000)).toEqual(["changes"]);
  });

  it("asks for everything after a failed check, until one succeeds", async () => {
    const { s, after } = setup();
    s.answer = async () => false;
    expect(await after(12_000)).toEqual(["changes"]);
    s.answer = () => Promise.reject(new Error("offline"));
    expect(await after(12_000)).toEqual(["full"]);
    s.answer = async () => {};
    expect(await after(12_000)).toEqual(["full"]);
    expect(await after(12_000)).toEqual(["changes"]);
    expect(s.status).toEqual(["offline", "offline", "live", "live"]);
  });

  it("asks for everything on returning to the tab", async () => {
    const { s, p } = setup();
    s.visible = false;
    await p.returned();
    expect(s.asked).toEqual([]);
    s.visible = true;
    await p.returned();
    expect(s.asked).toEqual(["full"]);
  });

  it("pauses a hidden tab outside store hours only, and catches up at once when the store opens", async () => {
    const { s, after } = setup("2026-12-31T22:59");
    s.visible = false;
    expect(await after(0)).toEqual(["changes"]);
    expect(await after(60_000)).toEqual([]); // 23:00
    expect(await after(9 * 3600_000)).toEqual([]); // 08:00
    expect(s.status.slice(-2)).toEqual(["paused", "paused"]);
    expect(await after(3600_000)).toEqual(["full"]); // 09:00, still hidden
    expect(s.status.at(-1)).toBe("live");
  });

  it("always checks in a visible tab, and with hours it cannot read", async () => {
    expect(await setup("2026-12-31T03:00").after(0)).toEqual(["changes"]);
    const { s, after } = setup("2026-12-31T03:00", "by appointment");
    s.visible = false;
    expect(await after(0)).toEqual(["changes"]);
  });

  it("runs one check at a time; what was asked for meanwhile runs once, right after", async () => {
    const { s, p } = setup();
    let finish = () => {};
    s.answer = () => new Promise<void>((r) => (finish = r));
    const first = p.check("changes");
    void p.check("changes");
    void p.check("full");
    void p.check("changes");
    void p.tick(); // covered by the running check
    expect(s.asked).toEqual(["changes"]);
    s.answer = async () => {};
    finish();
    await first;
    expect(s.asked).toEqual(["changes", "full"]);
  });
});

describe("applying an answer", () => {
  const row = (id: string, version = "1", note = "") => ({ id, version, note });
  const known = [row("a"), row("b")];

  it("adds, updates and drops rows, and ignores repeats", () => {
    const r = applyChanges(known, { rows: [row("a", "1", "repeat"), row("c")], closed: ["b", "never-seen"], full: false });
    expect(r.kept[0]).toBe(known[0]); // same object: nothing to redraw
    expect(r.added.map((x) => x.id)).toEqual(["c"]);
    expect(r.removed).toEqual(["b"]);
    expect(applyChanges(known, { rows: [row("b", "2", "new")], closed: [], full: false }).kept[1]).toEqual(row("b", "2", "new"));
  });
  it("a full answer drops what it does not list, and refreshes notes that depend on the date", () => {
    const r = applyChanges(known, { rows: [row("a", "1", "Departure date passed")], closed: [], full: true });
    expect(r.kept[0].note).toBe("Departure date passed");
    expect(r.removed).toEqual(["b"]);
  });
  it("an answer without changes changes nothing", () => {
    expect(applyChanges(known, { rows: [], closed: [], full: false })).toEqual({ kept: known, added: [], removed: [] });
  });
});

describe("cursor", () => {
  const now = new Date("2026-12-31T06:00:00Z");
  it("looks back far enough for a transaction that commits late", () => {
    const from = changedFrom(newCursor(now), now)!;
    expect(now.getTime() - from.getTime()).toBe(CURSOR_OVERLAP_MS);
    expect(CURSOR_OVERLAP_MS).toBeGreaterThan(20_000 + 10_000); // transaction limits in src/lib/db.ts
  });
  it("means everything when it is missing, unreadable or from the future", () => {
    vi.setSystemTime(now);
    for (const bad of [null, "", "yesterday", "2026-12-31", "2026-12-31T06:05:00Z", "1' OR 1=1"]) expect(changedFrom(bad), String(bad)).toBeNull();
    vi.useRealTimers();
  });
});
