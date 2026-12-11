// Tests for collector.ts: adding and removing entries, due groups (per target, X minutes after the last entry)
// and the collected message.
import { describe, expect, it } from "vitest";
import {
  addEntry,
  composeCollected,
  type CollectorEntry,
  dueGroups,
  groupOfTarget,
  newEntryId,
  nextDueAt,
  removeEntry,
} from "./collector";

const entry = (o: Partial<CollectorEntry> & { id: string }): CollectorEntry => ({
  at: 0,
  text: "text",
  target: "t",
  ...o,
});
const MIN = 60_000;

describe("addEntry / removeEntry", () => {
  it("adds an entry with time and target and keeps the input untouched", () => {
    const base = [entry({ id: "a", at: 100, text: "one", target: "x" })];
    const next = addEntry(base, { text: "two", target: "y", at: 200, id: "b" }, 300);
    expect(next).toHaveLength(2);
    expect(next[1]).toEqual({ id: "b", at: 200, text: "two", target: "y" });
    expect(base).toHaveLength(1);
  });
  it("empty texts are dropped, the default time comes from now", () => {
    expect(addEntry([], { text: "  ", target: "x" }, 500)).toEqual([]);
    const [e] = addEntry([], { text: "hi", target: "x" }, 500);
    expect(e.at).toBe(500);
    expect(e.id).toMatch(/^c-/);
  });
  it("removes only the entry with the id", () => {
    const list = [entry({ id: "a" }), entry({ id: "b" })];
    expect(removeEntry(list, "a")).toEqual([entry({ id: "b" })]);
    expect(removeEntry(list, "zz")).toHaveLength(2);
  });
  it("newEntryId is stable in shape and differs", () => {
    expect(newEntryId(1234, 0.56789012)).toMatch(/^c-[0-9a-z]+-[0-9a-z]{6}$/);
    expect(newEntryId()).not.toBe(newEntryId());
  });
});

describe("dueGroups", () => {
  const entries = [
    entry({ id: "1", at: 0, text: "a", target: "x" }),
    entry({ id: "2", at: 5 * MIN, text: "b", target: "x" }),
    entry({ id: "3", at: 2 * MIN, text: "c", target: "y" }),
  ];

  it("due X minutes after the LAST entry of the target, not after the first", () => {
    // x: last 05 → due 15; y: last 02 → due 12. At 14 only y is due.
    const g = dueGroups(entries, 14 * MIN, 10);
    expect(g.map((x) => x.target)).toEqual(["y"]);
  });
  it("groups become due on their own clock and are ordered by due time", () => {
    const g = dueGroups(entries, 16 * MIN, 10);
    expect(g.map((x) => x.target)).toEqual(["y", "x"]);
    expect(g[0].due).toBe(12 * MIN);
    expect(g[1].due).toBe(15 * MIN);
    expect(g[0].entries.map((e) => e.id)).toEqual(["3"]);
    expect(g[1].entries.map((e) => e.id)).toEqual(["1", "2"]);
  });
  it("exactly at the due time counts as due", () => {
    const g = dueGroups([entry({ id: "1", at: 0, target: "x" })], 10 * MIN, 10);
    expect(g).toHaveLength(1);
  });
  it("a new entry of a target resets its clock", () => {
    const g = dueGroups([entry({ id: "1", at: 0 }), entry({ id: "2", at: 8 * MIN })], 11 * MIN, 10);
    expect(g).toHaveLength(0); // last at 08 → due at 18
  });
  it("broken minutes fall back into 1…120", () => {
    expect(dueGroups([entry({ id: "1", at: 0 })], MIN, NaN)).toHaveLength(0); // default 10
    expect(dueGroups([entry({ id: "1", at: 0 })], MIN, 0)).toHaveLength(1); // clamped to 1
    expect(dueGroups([entry({ id: "1", at: 0 })], 200 * MIN, 500)).toHaveLength(1); // clamped to 120
  });
});

describe("composeCollected", () => {
  it("heading with the count, one paragraph per entry with its local time", () => {
    const d = (h: number, m: number) => new Date(2026, 11, 11, h, m).getTime();
    const text = composeCollected(
      [entry({ id: "1", at: d(14, 3), text: "first" }), entry({ id: "2", at: d(14, 10), text: "second" })],
      "Collected notes",
    );
    expect(text).toBe("Collected notes (2):\n\n[14:03] first\n\n[14:10] second");
  });
  it("a single entry still gets the count", () => {
    expect(
      composeCollected([entry({ id: "1", at: new Date(2026, 0, 2, 9, 5).getTime(), text: "solo" })], "Notes"),
    ).toBe("Notes (1):\n\n[09:05] solo");
  });
  it("repeated entries of the same target stay separate and keep their times", () => {
    const at = (h: number, m: number) => new Date(2026, 11, 11, h, m).getTime();
    const list = addEntry(
      addEntry([], { text: "same", target: "x" }, at(14, 1)),
      { text: "same", target: "x" },
      at(14, 2),
    );
    expect(list).toHaveLength(2);
    expect(composeCollected(list, "Notes")).toContain("[14:01] same\n\n[14:02] same");
  });
});

describe("groupOfTarget", () => {
  it("the ⇄ slot separates the groups, a day target also its journal day", () => {
    expect(groupOfTarget({ kind: "bar" })).toBe("bar:std");
    expect(groupOfTarget({ kind: "bar", slot: "alternative" })).toBe("bar:alt");
    expect(groupOfTarget({ kind: "bar", slot: "alternative", date: "2026-12-11" })).toBe("bar:alt:2026-12-11");
    expect(groupOfTarget({ kind: "bar", date: "2026-12-10" })).not.toBe(
      groupOfTarget({ kind: "bar", date: "2026-12-11" }),
    );
  });
  it("the plain targets get their own stable keys", () => {
    expect(groupOfTarget({ kind: "active" })).toBe("active");
    expect(groupOfTarget({ kind: "session", hostId: "h", path: "/p" })).toBe("session:h|/p");
    expect(groupOfTarget({ kind: "tab", key: "h|new-x" })).toBe("tab:h|new-x");
    expect(groupOfTarget({ kind: "new", hostId: "h" })).toBe("new:h");
  });
});

describe("nextDueAt", () => {
  it("null without entries, otherwise the earliest target's clock", () => {
    expect(nextDueAt([], 10)).toBeNull();
    const list = [entry({ id: "1", at: 0, target: "x" }), entry({ id: "2", at: 2 * MIN, target: "y" })];
    expect(nextDueAt(list, 10)).toBe(10 * MIN); // x due at 10, y due at 12 → the earliest one
  });
  it("a new entry moves its target's clock", () => {
    expect(nextDueAt([entry({ id: "1", at: 5 * MIN })], 10)).toBe(15 * MIN);
  });
  it("broken minutes fall back into 1…120 like dueGroups", () => {
    expect(nextDueAt([entry({ id: "1", at: 0 })], 0)).toBe(MIN);
    expect(nextDueAt([entry({ id: "1", at: 0 })], 500)).toBe(120 * MIN);
  });
});
