// Tests for collector.ts: entries, groups per target, the time a group is due and the message text.
import { describe, expect, it } from "vitest";
import type { QuickTarget } from "./api";
import {
  addEntry,
  composeCollected,
  dueGroups,
  groupEntries,
  groupFields,
  newEntryId,
  parseEntries,
  removeEntry,
  targetKey,
  type CollectEntry,
} from "./collector";

const MIN = 60_000;
const day = (date: string): QuickTarget => ({ kind: "bar", slot: "standard", date });
const alt: QuickTarget = { kind: "bar", slot: "alternative" };
/** Local time of today-ish, ms */
const local = (h: number, mi: number) => new Date(2026, 11, 11, h, mi, 0).getTime();
const entry = (id: string, at: number, text: string, target: QuickTarget): CollectEntry => ({ id, at, text, target });

describe("addEntry / removeEntry", () => {
  it("appends a trimmed note and returns a new list", () => {
    const a = addEntry([], "  first  ", day("2026-12-11"), 1000, "a");
    expect(a).toEqual([{ id: "a", at: 1000, text: "first", target: day("2026-12-11") }]);
    const b = addEntry(a, "second", alt, 2000, "b");
    expect(b.map((e) => e.id)).toEqual(["a", "b"]);
    expect(a).toHaveLength(1);
  });

  it("an empty note changes nothing", () => {
    const a = addEntry([], "x", alt, 1, "a");
    expect(addEntry(a, "   \n ", alt, 2, "b")).toBe(a);
  });

  it("generates an id when none is given", () => {
    const [e] = addEntry([], "x", alt, 5000);
    expect(e!.id).toMatch(/^c[0-9a-z]+-[0-9a-z]{6}$/);
    expect(newEntryId(1, 0.5)).not.toBe(newEntryId(2, 0.5));
  });

  it("removes by id and keeps the rest; an unknown id changes nothing", () => {
    const l = [entry("a", 1, "x", alt), entry("b", 2, "y", alt)];
    expect(removeEntry(l, "a").map((e) => e.id)).toEqual(["b"]);
    expect(removeEntry(l, "zz")).toEqual(l);
    expect(l).toHaveLength(2);
  });
});

describe("targetKey", () => {
  it("is the same for the same target whatever the field order, different for different ones", () => {
    expect(targetKey({ kind: "bar", slot: "standard", date: "2026-12-11" })).toBe(
      targetKey({ date: "2026-12-11", slot: "standard", kind: "bar" }),
    );
    expect(targetKey(day("2026-12-11"))).not.toBe(targetKey(day("2026-12-12")));
    expect(targetKey({ kind: "bar", slot: "standard" })).not.toBe(targetKey(alt));
    expect(targetKey({ kind: "bar", date: undefined })).toBe(targetKey({ kind: "bar" }));
  });
});

describe("dueGroups", () => {
  it("is due `minutes` after the LAST entry of the target, not the first", () => {
    const l = [entry("a", 0, "x", alt), entry("b", 8 * MIN, "y", alt)];
    expect(dueGroups(l, 10 * MIN, 10)).toEqual([]); // 10 min after the first, only 2 after the last
    expect(dueGroups(l, 18 * MIN - 1, 10)).toEqual([]);
    const due = dueGroups(l, 18 * MIN, 10);
    expect(due).toHaveLength(1);
    expect(due[0]!.entries.map((e) => e.id)).toEqual(["a", "b"]);
    expect(due[0]!.dueAt).toBe(18 * MIN);
  });

  it("targets are separate: one can be due while the other still waits", () => {
    const l = [
      entry("a", 0, "x", day("2026-12-11")),
      entry("b", 5 * MIN, "y", alt),
      entry("c", 6 * MIN, "z", day("2026-12-11")),
    ];
    expect(dueGroups(l, 10 * MIN, 10)).toEqual([]);
    const at15 = dueGroups(l, 15 * MIN, 10); // alt: 10 min after "b"; the day target waits for 16
    expect(at15.map((g) => g.entries.map((e) => e.id))).toEqual([["b"]]);
    const all = dueGroups(l, 16 * MIN, 10);
    expect(all.map((g) => g.entries.map((e) => e.id))).toEqual([["a", "c"], ["b"]]);
  });

  it("the same slot on another journal date is another target", () => {
    const l = [entry("a", 0, "x", day("2026-12-10")), entry("b", 0, "y", day("2026-12-11"))];
    expect(dueGroups(l, 10 * MIN, 10)).toHaveLength(2);
  });

  it("nothing collected, nothing due", () => {
    expect(dueGroups([], 1e12, 10)).toEqual([]);
  });

  it("sorts the entries of a group by time and clamps the minutes to 1 … 120", () => {
    const l = [entry("late", 2 * MIN, "b", alt), entry("early", MIN, "a", alt)];
    expect(groupEntries(l, 10)[0]!.entries.map((e) => e.id)).toEqual(["early", "late"]);
    expect(dueGroups(l, 3 * MIN, 0)).toHaveLength(1); // 0 counts as 1 minute
    expect(dueGroups(l, 2 * MIN + 119 * MIN, 500)).toEqual([]); // 500 counts as 120
    expect(dueGroups(l, 2 * MIN + 120 * MIN, 500)).toHaveLength(1);
  });

  it("works across a restart: old entries are due at once", () => {
    const l = [entry("a", 0, "x", alt)];
    expect(dueGroups(l, 5 * 24 * 60 * MIN, 10)).toHaveLength(1);
  });
});

describe("composeCollected", () => {
  it("heading with the count, then each note with its time, separated by blank lines", () => {
    const l = [
      entry("a", local(14, 3), "Call the dentist", alt),
      entry("b", local(14, 10), "Idea for the\nsecond line", alt),
      entry("c", local(9, 5), "Morning thought", alt),
    ];
    expect(composeCollected(l, "Collected notes")).toBe(
      "Collected notes (3):\n\n[09:05] Morning thought\n\n[14:03] Call the dentist\n\n[14:10] Idea for the\nsecond line",
    );
  });

  it("one note and a heading in another language", () => {
    expect(composeCollected([entry("a", local(0, 7), "x", alt)], "Gesammelte Notizen")).toBe(
      "Gesammelte Notizen (1):\n\n[00:07] x",
    );
  });

  it("does not change the list it is given", () => {
    const l = [entry("a", 2, "x", alt), entry("b", 1, "y", alt)];
    composeCollected(l, "H");
    expect(l.map((e) => e.id)).toEqual(["a", "b"]);
  });
});

describe("model choice of a note", () => {
  it("addEntry keeps it and groupFields takes the newest one", () => {
    const first = addEntry([], "a", alt, 1000, "a", { model: null, thinking: null, preset: "p1" });
    const both = addEntry(first, "b", alt, 2000, "b", { model: null, thinking: "high", preset: null });
    const plain = addEntry(both, "c", alt, 3000, "c");
    expect(plain[2]).not.toHaveProperty("send");
    expect(groupFields(plain)).toEqual({ model: null, thinking: "high", preset: null });
    expect(groupFields(first)).toEqual({ model: null, thinking: null, preset: "p1" });
  });

  it("is empty when no note has one", () => {
    expect(groupFields(addEntry([], "a", alt, 1, "a"))).toEqual({ model: null, thinking: null, preset: null });
  });
});

describe("parseEntries (what survives a restart)", () => {
  it("gives back what was stored", () => {
    const l = addEntry(addEntry([], "a", day("2026-12-11"), 1000, "a"), "b", alt, 2000, "b");
    expect(parseEntries(JSON.stringify(l))).toEqual(l);
  });

  it("a missing or broken store gives no notes", () => {
    expect(parseEntries(null)).toEqual([]);
    expect(parseEntries(undefined)).toEqual([]);
    expect(parseEntries("{not json")).toEqual([]);
    expect(parseEntries('{"a":1}')).toEqual([]);
  });

  it("drops what is no note and keeps the rest", () => {
    const good = entry("a", 1, "x", alt);
    const raw = JSON.stringify([
      good,
      null,
      3,
      { id: "b" },
      { ...good, id: "c", text: "  " },
      { ...good, id: "d", target: 5 },
    ]);
    expect(parseEntries(raw)).toEqual([good]);
  });
});
