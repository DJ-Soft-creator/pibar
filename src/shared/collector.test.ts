// Tests of the collector of the quick bar (spec 2.6 of JOURNAL_BAR_TASKS.md): entries and their target key, adding
// and removing without touching what is stored, the groups that are due (X minutes after the last entry of their
// target) and the message they become.
import { describe, expect, it } from "vitest";
import type { QuickTarget } from "./api";
import type { CollectorEntry } from "./collector";
import {
  addEntry,
  clockTime,
  countdownText,
  notesOf,
  cleanEntries,
  composeCollected,
  dueGroups,
  groupOfTarget,
  newEntryId,
  nextDueAt,
  removeEntry,
} from "./collector";

const at = (h: number, mi: number) => new Date(2026, 11, 11, h, mi, 0, 0).getTime();

const note = (id: string, when: number, text: string, target = "bar:standard:2026-12-11"): CollectorEntry => ({
  id,
  at: when,
  text,
  target,
});

describe("newEntryId", () => {
  it("gives every note its own id", () => {
    const ids = new Set(Array.from({ length: 50 }, (_, i) => newEntryId(1790000000000 + i, Math.random())));
    expect(ids.size).toBe(50);
    expect(newEntryId(1, 0)).toMatch(/^c/);
  });
});

describe("groupOfTarget", () => {
  it("keeps the slot and the journal day of a bar target apart", () => {
    expect(groupOfTarget({ kind: "bar", slot: "standard", date: "2026-12-11" })).toBe("bar:standard:2026-12-11");
    expect(groupOfTarget({ kind: "bar", slot: "alternative", date: "2026-12-11" })).toBe("bar:alternative:2026-12-11");
    expect(groupOfTarget({ kind: "bar" }, "2026-12-11")).toBe("bar:standard:2026-12-11");
    expect(groupOfTarget({ kind: "bar" })).toBe("bar:standard");
    const odd: QuickTarget = { kind: "bar", slot: "nope" as "standard", date: "2026-12-11" };
    expect(groupOfTarget(odd)).toBe("bar:standard:2026-12-11"); // anything else is the standard slot
  });
  it("names a session or a session without a file", () => {
    expect(groupOfTarget({ kind: "session", hostId: "h", path: "/s/a.jsonl" })).toBe("session:h|/s/a.jsonl");
    expect(groupOfTarget({ kind: "tab", key: "h|new-abc" })).toBe("tab:h|new-abc");
    expect(groupOfTarget({ kind: "new", hostId: "h" })).toBe("new:h");
  });
});

describe("cleanEntries", () => {
  it("repairs what is stored instead of dropping the notes", () => {
    const clean = cleanEntries([
      { id: "a", at: 5, text: "kept", target: "t" },
      { text: "no id", at: 6, target: "t" },
      { id: "c", at: "7", text: "broken time", target: "t" },
      { id: "d", at: 8, text: "no target" },
    ]);
    expect(clean).toHaveLength(4);
    expect(clean[0]).toEqual({ id: "a", at: 5, text: "kept", target: "t" });
    expect(clean[1].id).toBe("c-1");
    expect(clean[2]).toEqual({ id: "c", at: 0, text: "broken time", target: "t" });
    expect(clean[3].target).toBe("");
  });
  it("drops what has no text to send and keeps an id only once", () => {
    expect(cleanEntries([null, 5, "text", { id: "a", at: 1, text: "  " }, { id: "a", at: 2, text: "once" }])).toEqual([
      { id: "a", at: 2, text: "once", target: "" },
    ]);
    expect(cleanEntries(undefined)).toEqual([]);
    expect(cleanEntries({})).toEqual([]);
  });
  it("never rewrites the text of a note", () => {
    expect(cleanEntries([{ id: "a", at: 1, text: "  zwei  Zeilen \n", target: "t" }])[0].text).toBe(
      "  zwei  Zeilen \n",
    );
  });
});

describe("addEntry", () => {
  it("appends a copy and leaves the array it was given alone", () => {
    const before = [note("a", at(14, 3), "erste")];
    const entry = note("b", at(14, 4), "zweite");
    const after = addEntry(before, entry);
    expect(after.map((e) => e.id)).toEqual(["a", "b"]);
    expect(before).toHaveLength(1);
    expect(after[1]).toEqual(entry);
    expect(after[1]).not.toBe(entry); // the caller keeps its own object until the save worked
  });
  it("replaces a note with the same id in its place", () => {
    const before = [note("a", at(14, 3), "erste"), note("b", at(14, 4), "zweite")];
    const after = addEntry(before, { ...before[1], text: "zweite, verbessert" });
    expect(after.map((e) => e.text)).toEqual(["erste", "zweite, verbessert"]);
    expect(before[1].text).toBe("zweite");
  });
});

describe("removeEntry", () => {
  it("removes the note and leaves an unknown id alone", () => {
    const list = [note("a", at(14, 3), "erste"), note("b", at(14, 4), "zweite")];
    expect(removeEntry(list, "a").map((e) => e.id)).toEqual(["b"]);
    expect(removeEntry(list, "unknown")).toHaveLength(2); // removing twice is not an error
    expect(list).toHaveLength(2);
  });
});

describe("dueGroups", () => {
  const now = at(15, 0);

  it("waits for the minutes after the last entry of a target", () => {
    const list = [note("a", at(14, 3), "erste"), note("b", at(14, 20), "zweite")];
    expect(dueGroups(list, at(14, 29), 10)).toEqual([]); // 9 minutes after "zweite"
    const due = dueGroups(list, at(14, 30), 10);
    expect(due).toHaveLength(1);
    expect(due[0].target).toBe("bar:standard:2026-12-11");
    expect(due[0].at).toBe(at(14, 20));
    expect(due[0].dueAt).toBe(at(14, 30));
    expect(due[0].entries.map((e) => e.id)).toEqual(["a", "b"]); // oldest first
  });
  it("keeps the targets apart and orders them by their due time", () => {
    const list = [
      note("a", at(14, 0), "heute", "bar:standard:2026-12-11"),
      note("b", at(14, 25), "gestern", "bar:standard:2026-12-10"),
      note("c", at(14, 40), "alternative", "bar:alternative:2026-12-11"),
    ];
    const due = dueGroups(list, now, 10);
    expect(due.map((g) => g.target)).toEqual([
      "bar:standard:2026-12-11",
      "bar:standard:2026-12-10",
      "bar:alternative:2026-12-11",
    ]);
  });
  it("sends nothing when nothing is collected, and repairs what is stored", () => {
    expect(dueGroups([], now, 10)).toEqual([]);
    const due = dueGroups([{ id: "a", at: at(14, 0), text: "kaputt", target: "" }], now, 10);
    expect(due).toHaveLength(1);
    expect(due[0].entries[0].target).toBe("");
  });
  it("leaves the entries it was given alone", () => {
    const list = [note("a", at(14, 0), "erste")];
    dueGroups(list, now, 10);
    expect(list).toHaveLength(1);
  });
});

describe("nextDueAt", () => {
  it("names the target whose note is the newest and when it goes", () => {
    const list = [note("a", at(14, 0), "erste"), note("b", at(14, 20), "zweite", "bar:alternative:2026-12-11")];
    expect(nextDueAt(list, 10)).toEqual({ target: "bar:alternative:2026-12-11", at: at(14, 30) });
    expect(nextDueAt([], 10)).toBeNull();
  });
});

describe("composeCollected", () => {
  it("builds one message with the number of notes and their times", () => {
    const list = [note("b", at(14, 10), "zweite"), note("a", at(14, 3), "erste")];
    expect(composeCollected(list, "Collected notes")).toBe("Collected notes (2):\n\n[14:03] erste\n\n[14:10] zweite");
  });
  it("keeps a note of several lines as it is", () => {
    const list = [note("a", at(9, 5), "zeile eins\nzeile zwei")];
    expect(composeCollected(list, "Notizen")).toBe("Notizen (1):\n\n[09:05] zeile eins\nzeile zwei");
  });
  it("says nothing when nothing is collected and copes with an empty heading", () => {
    expect(composeCollected([], "Collected notes")).toBe("");
    expect(composeCollected([note("a", at(9, 5), "erste")], "  ")).toBe("1 (1):\n\n[09:05] erste");
  });
});

describe("clockTime and countdownText", () => {
  it("shows the time of a note as 14:03 and nothing for a broken time", () => {
    expect(clockTime(at(14, 3))).toBe("14:03");
    expect(clockTime(at(9, 5))).toBe("09:05");
    expect(clockTime(Number.NaN)).toBe("");
    expect(clockTime(-1)).toBe("");
  });
  it("counts down as minutes and seconds, and keeps an hour above it", () => {
    expect(countdownText(7 * 60_000 + 12_000)).toBe("7:12");
    expect(countdownText(0)).toBe("0:00");
    expect(countdownText(-5000)).toBe("0:00"); // already due: the main window is sending it
    expect(countdownText(65 * 60_000)).toBe("1:05");
  });
});

describe("notesOf", () => {
  it("lists the notes of one target, oldest first, and leaves the others out", () => {
    const list = [
      note("b", at(14, 10), "zweite"),
      note("a", at(14, 3), "erste"),
      note("c", at(14, 5), "anders", "bar:alternative:2026-12-11"),
    ];
    expect(notesOf(list, "bar:standard:2026-12-11").map((e) => e.id)).toEqual(["a", "b"]);
    expect(notesOf(list, "bar:alternative:2026-12-11").map((e) => e.id)).toEqual(["c"]);
    expect(notesOf(list, "tab:sonstige")).toHaveLength(0);
    expect(list).toHaveLength(3); // the list it was given is left alone
  });
});
