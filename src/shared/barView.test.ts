// Tests for barView.ts: dropdown values, the active slot with its return at the switch time, the target of a send.
import { describe, expect, it } from "vitest";
import type { Project } from "./api";
import {
  activeSlot,
  barQuickTarget,
  barSwitchAt,
  choiceValue,
  isExistingChoice,
  lastSwitch,
  parseChoice,
  parseSlotSaved,
  sendBlock,
  shortDate,
  setsLast,
  slotTarget,
  type Choice,
} from "./barView";
import { cleanBar } from "./barTarget";

/** Local time, month 1-12 */
const at = (y: number, mo: number, d: number, h = 0, mi = 0, s = 0) => new Date(y, mo - 1, d, h, mi, s);

describe("choices", () => {
  it("values and choices round-trip", () => {
    const all: Choice[] = [
      { kind: "active" },
      { kind: "new", hostId: "h1" },
      { kind: "sess", hostId: "h1", path: "/a|b/c.jsonl" },
      { kind: "tab", key: "h1|new-x-000001", hostId: "h1" },
      { kind: "bar", slot: "standard" },
      { kind: "bar", slot: "alternative" },
      { kind: "pick" },
    ];
    for (const c of all) expect(parseChoice(choiceValue(c))).toEqual(c);
  });

  it("an empty or unknown value is nothing chosen", () => {
    expect(parseChoice("")).toEqual({ kind: "pick" });
    expect(parseChoice("what|ever")).toEqual({ kind: "pick" });
  });

  it("knows existing sessions and what sets the last session", () => {
    expect(["active", "sess|h|/a", "tab|h|new-x"].map((v) => isExistingChoice(parseChoice(v)))).toEqual([
      true,
      true,
      true,
    ]);
    expect(["new|h", "bar|standard", "pick"].map((v) => isExistingChoice(parseChoice(v)))).toEqual([
      false,
      false,
      false,
    ]);
    expect(["active", "new|h", "sess|h|/a", "tab|h|new-x"].map((v) => setsLast(parseChoice(v)))).toEqual([
      true,
      true,
      true,
      true,
    ]);
    expect(["bar|standard", "bar|alternative", "pick"].map((v) => setsLast(parseChoice(v)))).toEqual([
      false,
      false,
      false,
    ]);
  });
});

describe("shortDate", () => {
  it("writes day and month for the language", () => {
    expect(shortDate("2026-12-11", "de")).toBe("11.12.");
    expect(shortDate("2026-12-11", "en")).toBe("11/12");
    expect(shortDate("nope", "en")).toBe("");
  });
});

describe("lastSwitch", () => {
  it("is today's switch moment after it, yesterday's before it", () => {
    expect(lastSwitch(at(2026, 12, 12, 14), "06:00")).toEqual(at(2026, 12, 12, 6));
    expect(lastSwitch(at(2026, 12, 12, 6), "06:00")).toEqual(at(2026, 12, 12, 6));
    expect(lastSwitch(at(2026, 12, 12, 5, 59), "06:00")).toEqual(at(2026, 12, 11, 6));
    expect(lastSwitch(at(2027, 1, 1, 0, 10), "06:00")).toEqual(at(2026, 12, 31, 6));
  });
});

describe("activeSlot", () => {
  const withAlt = cleanBar({ alternative: { mode: "new" } });
  const alone = cleanBar({});
  const saved = (at: Date) => ({ slot: "alternative" as const, at: at.getTime() });

  it("the standard without a saved choice, without an alternative, or when the standard was saved", () => {
    expect(activeSlot(null, withAlt, at(2026, 12, 12, 10), "06:00")).toBe("standard");
    expect(activeSlot(saved(at(2026, 12, 12, 9)), alone, at(2026, 12, 12, 10), "06:00")).toBe("standard");
    expect(activeSlot({ slot: "standard", at: 1 }, withAlt, at(2026, 12, 12, 10), "06:00")).toBe("standard");
  });

  it("the alternative stays until the day changes", () => {
    expect(activeSlot(saved(at(2026, 12, 12, 9)), withAlt, at(2026, 12, 12, 23, 59), "06:00")).toBe("alternative");
    expect(activeSlot(saved(at(2026, 12, 12, 23)), withAlt, at(2026, 12, 13, 5, 59), "06:00")).toBe("alternative");
  });

  it("goes back to the standard at the switch time", () => {
    expect(activeSlot(saved(at(2026, 12, 12, 23)), withAlt, at(2026, 12, 13, 6, 0, 1), "06:00")).toBe("standard");
    expect(activeSlot(saved(at(2026, 12, 12, 5, 0)), withAlt, at(2026, 12, 12, 6, 1), "06:00")).toBe("standard");
    // chosen after the switch time: stays
    expect(activeSlot(saved(at(2026, 12, 12, 6, 30)), withAlt, at(2026, 12, 12, 20), "06:00")).toBe("alternative");
  });
});

describe("saved slot", () => {
  it("parses the stored text and distrusts anything else", () => {
    expect(parseSlotSaved('{"slot":"alternative","at":5}')).toEqual({ slot: "alternative", at: 5 });
    expect(parseSlotSaved('{"slot":"x","at":5}')).toBeNull();
    expect(parseSlotSaved('{"slot":"standard"}')).toBeNull();
    expect(parseSlotSaved("{nope")).toBeNull();
    expect(parseSlotSaved(null)).toBeNull();
  });
});

describe("targets and switch time", () => {
  const main: Project = {
    id: "m",
    name: "Notes",
    hostId: "h",
    dir: "~/n",
    collapsed: false,
    daily: { pattern: "YYYY-MM-DD_Journal", switchAt: "04:30", night: "ask" },
  };
  const sub: Project = { id: "s", name: "Sub", hostId: "h", dir: "~/n", collapsed: false, parentId: "m" };

  it("slotTarget gives null for an alternative that is off", () => {
    expect(slotTarget(cleanBar({}), "alternative")).toBeNull();
    expect(slotTarget(cleanBar({ alternative: { mode: "new" } }), "alternative")).toEqual({ mode: "new" });
    expect(slotTarget(cleanBar({}), "standard")).toEqual({ mode: "last" });
  });

  it("the switch time is the one of the day target's project (also via a subproject), else 06:00", () => {
    const day = cleanBar({ standard: { mode: "day", projectId: "s" } });
    expect(barSwitchAt(day, [main, sub])).toBe("04:30");
    const alt = cleanBar({ alternative: { mode: "day", projectId: "m" } });
    expect(barSwitchAt(alt, [main, sub])).toBe("04:30");
    expect(barSwitchAt(cleanBar({}), [main, sub])).toBe("06:00");
    expect(barSwitchAt(day, [])).toBe("06:00");
  });
});

describe("barQuickTarget and sendBlock", () => {
  it("a day target carries the date and the night answer", () => {
    expect(barQuickTarget("standard", { date: "2026-12-11" }, "keep")).toEqual({
      kind: "bar",
      slot: "standard",
      date: "2026-12-11",
      night: "keep",
    });
    expect(barQuickTarget("alternative", { date: "2026-12-12" })).toEqual({
      kind: "bar",
      slot: "alternative",
      date: "2026-12-12",
    });
  });

  it("a new-session target carries only its slot (no date, no answer)", () => {
    expect(barQuickTarget("alternative", null, "keep")).toEqual({ kind: "bar", slot: "alternative" });
  });

  it("blocks the send for pick, the open question and a list that is still loading", () => {
    const day = { ask: false, pending: false };
    expect(sendBlock({ kind: "pick" }, null)).toBe("pick");
    expect(sendBlock({ kind: "bar", slot: "standard" }, { ask: true, pending: false })).toBe("night");
    expect(sendBlock({ kind: "bar", slot: "standard" }, { ask: false, pending: true })).toBe("loading");
    expect(sendBlock({ kind: "bar", slot: "standard" }, day)).toBeNull();
    expect(sendBlock({ kind: "active" }, null)).toBeNull();
  });
});
