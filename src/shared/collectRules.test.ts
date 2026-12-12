// Tests for collectRules.ts: what Enter/⌘Enter do, the target a note is stored for, the message that takes the
// collection along, which groups go out now (due, busy, retry), and what the bar's line says.
import { describe, expect, it } from "vitest";
import type { QuickTarget } from "./api";
import {
  clock,
  countdown,
  describeTarget,
  groupStatus,
  groupViews,
  groupsToSend,
  mergeCollected,
  RETRY_MS,
  snippet,
  submitAction,
  collectTarget,
} from "./collectRules";
import { targetKey, type CollectEntry } from "./collector";

const MIN = 60_000;
const day = (date: string): QuickTarget => ({ kind: "bar", slot: "standard", date });
const alt: QuickTarget = { kind: "bar", slot: "alternative" };
const local = (h: number, mi: number) => new Date(2026, 11, 11, h, mi, 0).getTime();
const entry = (id: string, at: number, text: string, target: QuickTarget): CollectEntry => ({ id, at, text, target });

describe("submitAction (Enter / ⌘Enter / attachment rule)", () => {
  const base = { enabled: true, now: false, hasText: true, hasAttachments: false, hasGroup: false };

  it("with collecting off everything sends as before", () => {
    expect(submitAction({ ...base, enabled: false })).toBe("send");
    expect(submitAction({ ...base, enabled: false, now: true })).toBe("send");
    expect(submitAction({ ...base, enabled: false, hasText: false })).toBe("none");
    expect(submitAction({ ...base, enabled: false, now: true, hasText: false, hasGroup: true })).toBe("none");
  });

  it("Enter collects a text", () => {
    expect(submitAction(base)).toBe("collect");
    expect(submitAction({ ...base, hasGroup: true })).toBe("collect");
  });

  it("⌘Enter and the send button send now (the collection goes along, decided by the main window)", () => {
    expect(submitAction({ ...base, now: true })).toBe("send");
    expect(submitAction({ ...base, now: true, hasGroup: true })).toBe("send");
  });

  it("an attachment or screenshot always goes now, also on Enter", () => {
    expect(submitAction({ ...base, hasAttachments: true })).toBe("send");
    expect(submitAction({ ...base, hasAttachments: true, hasText: false })).toBe("send");
    expect(submitAction({ ...base, hasAttachments: true, hasGroup: true })).toBe("send");
  });

  it("⌘Enter on an empty field sends the collection; Enter on an empty field does nothing", () => {
    expect(submitAction({ ...base, hasText: false, now: true, hasGroup: true })).toBe("flush");
    expect(submitAction({ ...base, hasText: false, now: true })).toBe("none");
    expect(submitAction({ ...base, hasText: false, hasGroup: true })).toBe("none");
  });
});

describe("collectTarget", () => {
  const active = { hostId: "h", path: "/s/a.jsonl", title: "Work" };

  it("keeps every target but 'current session'", () => {
    for (const t of [day("2026-12-11"), alt, { kind: "new", hostId: "h", cwd: "~" }] as QuickTarget[]) {
      expect(collectTarget(t, active, "/p")).toBe(t);
    }
  });

  it("pins 'current session' to the session open now", () => {
    expect(collectTarget({ kind: "active" }, active, "/p")).toEqual({
      kind: "session",
      hostId: "h",
      path: "/s/a.jsonl",
      cwd: "/p",
      title: "Work",
    });
  });

  it("cannot pin a session without a file or none at all", () => {
    expect(collectTarget({ kind: "active" }, { ...active, path: null }, "/p")).toBeNull();
    expect(collectTarget({ kind: "active" }, null, "/p")).toBeNull();
  });
});

describe("mergeCollected", () => {
  const t = day("2026-12-11");
  const notes = [entry("a", local(14, 3), "first", t), entry("b", local(14, 10), "second", t)];

  it("without notes the text stays", () => {
    expect(mergeCollected([], "hello", false, "Notes")).toEqual({ text: "hello", ids: [] });
  });

  it("a text without attachment becomes the newest note", () => {
    const m = mergeCollected(notes, "  third  ", false, "Notes", local(14, 20));
    expect(m.text).toBe("Notes (3):\n\n[14:03] first\n\n[14:10] second\n\n[14:20] third");
    expect(m.ids).toEqual(["a", "b"]);
  });

  it("with an attachment the collection stands in front of the message", () => {
    const m = mergeCollected(notes, "Have a look.", true, "Notes", local(14, 20));
    expect(m.text).toBe("Notes (2):\n\n[14:03] first\n\n[14:10] second\n\nHave a look.");
    expect(m.ids).toEqual(["a", "b"]);
  });

  it("an empty text sends just the collection", () => {
    expect(mergeCollected(notes, "  ", false, "Notes").text).toBe("Notes (2):\n\n[14:03] first\n\n[14:10] second");
  });

  it("does not change the given notes", () => {
    mergeCollected(notes, "x", false, "Notes");
    expect(notes).toHaveLength(2);
  });
});

describe("groupsToSend (due time and retry)", () => {
  const a = day("2026-12-11");
  const entries = [entry("1", 0, "x", a), entry("2", 5 * MIN, "y", a), entry("3", 1 * MIN, "z", alt)];
  const none = new Map<string, number>();
  const idle = new Set<string>();

  it("sends a group X minutes after its LAST note, separately per target", () => {
    expect(groupsToSend(entries, 10, 10 * MIN, none, idle)).toEqual([]);
    expect(groupsToSend(entries, 10, 11 * MIN, none, idle).map((g) => g.key)).toEqual([targetKey(alt)]);
    expect(groupsToSend(entries, 10, 14 * MIN, none, idle).map((g) => g.key)).toEqual([targetKey(alt)]);
    expect(groupsToSend(entries, 10, 15 * MIN, none, idle).map((g) => g.key)).toEqual([targetKey(a), targetKey(alt)]);
  });

  it("a group that is being sent is left alone", () => {
    expect(groupsToSend(entries, 10, 20 * MIN, none, new Set([targetKey(a)])).map((g) => g.key)).toEqual([
      targetKey(alt),
    ]);
  });

  it("a failed group is tried again after a minute, not before", () => {
    const failed = new Map([[targetKey(a), 20 * MIN]]);
    expect(groupsToSend(entries, 10, 20 * MIN + RETRY_MS - 1, failed, idle).map((g) => g.key)).toEqual([
      targetKey(alt),
    ]);
    expect(groupsToSend(entries, 10, 20 * MIN + RETRY_MS, failed, idle).map((g) => g.key)).toEqual([
      targetKey(a),
      targetKey(alt),
    ]);
  });

  it("after a restart, whatever is due goes out", () => {
    expect(groupsToSend(entries, 10, 3600 * 1000, none, idle)).toHaveLength(2);
  });
});

describe("groupViews / groupStatus", () => {
  const a = day("2026-12-11");
  const entries = [entry("1", 0, "x", a), entry("2", 2 * MIN, "y", a)];
  const view = (failed?: number, sending = false) =>
    groupViews(
      entries,
      10,
      new Map(failed === undefined ? [] : [[targetKey(a), failed]]),
      new Set(sending ? [targetKey(a)] : []),
      () => "L",
    )[0]!;

  it("describes the group with its due time and notes", () => {
    const g = view();
    expect(g).toMatchObject({ key: targetKey(a), label: "L", dueAt: 12 * MIN, sending: false });
    expect(g.retryAt).toBeUndefined();
    expect(g.entries.map((e) => e.id)).toEqual(["1", "2"]);
  });

  it("waits, with the seconds left", () => {
    expect(groupStatus(view(), 5 * MIN)).toEqual({ kind: "wait", seconds: 420 });
    expect(groupStatus(view(), 12 * MIN - 500)).toEqual({ kind: "wait", seconds: 1 });
  });

  it("is sending when due or when a send runs", () => {
    expect(groupStatus(view(), 12 * MIN).kind).toBe("sending");
    expect(groupStatus(view(undefined, true), 1 * MIN).kind).toBe("sending");
  });

  it("after a failure it counts down to the next try", () => {
    const g = view(13 * MIN);
    expect(g.retryAt).toBe(13 * MIN + RETRY_MS);
    expect(groupStatus(g, 13 * MIN + 20_000)).toEqual({ kind: "retry", seconds: 40 });
    expect(groupStatus(g, 14 * MIN).kind).toBe("sending");
  });
});

describe("texts", () => {
  it("countdown", () => {
    expect(countdown(432)).toBe("7:12");
    expect(countdown(5)).toBe("0:05");
    expect(countdown(3725)).toBe("1:02:05");
    expect(countdown(-3)).toBe("0:00");
  });

  it("clock is the local time", () => {
    expect(clock(local(9, 5))).toBe("09:05");
  });

  it("snippet is one short line", () => {
    expect(snippet("a\n\n  b   c")).toBe("a b c");
    expect(snippet("x".repeat(100), 10)).toBe("xxxxxxxxx…");
  });

  it("describeTarget names a target for the line", () => {
    const words = { standard: "Standard", alternative: "Alt", fresh: "New", session: "Session" };
    expect(describeTarget(day("2026-12-11"), words)).toBe("📓 2026-12-11");
    expect(describeTarget(alt, words)).toBe("Alt");
    expect(describeTarget({ kind: "bar", slot: "standard" }, words)).toBe("Standard");
    expect(describeTarget({ kind: "new" }, words)).toBe("New");
    expect(describeTarget({ kind: "session", title: "Work" }, words)).toBe("Work");
    expect(describeTarget({ kind: "session" }, words)).toBe("Session");
  });
});
