// Tests of the bar's target choice (spec 2.3 of JOURNAL_BAR_TASKS.md) and of its journal day: which target a slot
// uses, when the ⇄ switch goes back to the standard target, the night question and its answer, the day session's
// name and date, the dropdown values and the payload of a send.
import { describe, expect, it } from "vitest";
import type { BarCfg, BarTarget, Project, SessionInfo } from "./api";
import {
  CONFIGURED,
  barSend,
  barSwitchAt,
  cleanNightAnswer,
  hasAlternative,
  hasYesterdaySession,
  hostOfKey,
  journalDay,
  nightOf,
  nightStoreKey,
  parseValue,
  placeOf,
  shortDay,
  slotOnOpen,
  slotTarget,
  targetLabel,
} from "./barPick";

const at = (year: number, month: number, day: number, hour = 0, minute = 0) =>
  new Date(year, month - 1, day, hour, minute, 0, 0);

const main: Project = { id: "p1", name: "PiBar", hostId: "h", dir: "~/work/pibar", collapsed: false };
const sub: Project = { id: "p2", name: "Webapp", hostId: "h", dir: "~/work/pibar", collapsed: false, parentId: "p1" };
const other: Project = { id: "p3", name: "Other", hostId: "h2", dir: "~/work/other", collapsed: false };

const dayTarget = (over: Partial<BarTarget> = {}): BarTarget => ({ mode: "day", projectId: "p1", ...over });

const bar = (over: Partial<BarCfg> = {}): BarCfg => ({
  standard: { mode: "last" },
  alternative: null,
  collect: { enabled: false, minutes: 10 },
  showMain: true,
  pinned: false,
  callTap: "off",
  ...over,
});

const file = (path: string, name: string | null, cwd = "~/work/pibar"): SessionInfo => ({
  path,
  id: path,
  cwd,
  timestamp: "2026-12-11T10:00:00.000Z",
  title: name ?? "",
  name,
});

describe("slotTarget and hasAlternative", () => {
  it("takes the standard target and the alternative from ui.bar", () => {
    const cfg = bar({ standard: dayTarget(), alternative: { mode: "new", projectId: "p2" } });
    expect(slotTarget(cfg, "standard")).toEqual(dayTarget());
    expect(slotTarget(cfg, "alternative")).toEqual({ mode: "new", projectId: "p2" });
    expect(hasAlternative(cfg)).toBe(true);
  });

  it("has no switch and no alternative target when none is set", () => {
    expect(hasAlternative(bar())).toBe(false);
    expect(slotTarget(bar(), "alternative")).toBeNull();
    // a broken setting is repaired by cleanBar, so the bar never sees a switch it cannot draw
    expect(hasAlternative({ standard: { mode: "day" }, alternative: "yes" } as unknown as BarCfg)).toBe(false);
    expect(slotTarget(undefined, "standard")).toEqual({ mode: "last" });
  });
});

describe("the switch time and the night answer", () => {
  it("takes the switch time from the standard target's project", () => {
    const projects: Project[] = [
      { ...main, daily: { pattern: "X", switchAt: "05:30", night: "ask" } },
      { ...other, daily: { pattern: "X", switchAt: "07:00", night: "new" } },
    ];
    expect(barSwitchAt(bar({ standard: dayTarget() }), projects)).toBe("05:30");
    // no project (or another mode): the default of daily.ts decides
    expect(barSwitchAt(bar({ standard: dayTarget({ projectId: "gone" }) }), projects)).toBe("06:00");
    expect(barSwitchAt(bar(), projects)).toBe("06:00");
  });

  it("keys the night answer of this device like the webapp does", () => {
    expect(nightStoreKey("2026-12-11")).toBe("pibar.night.2026-12-11");
    expect(nightOf(at(2026, 12, 12, 1), "06:00")).toBe("2026-12-11"); // still the previous night
    expect(nightOf(at(2026, 12, 12, 7), "06:00")).toBe("2026-12-12"); // the switch time has passed
    expect(cleanNightAnswer("keep")).toBe("keep");
    expect(cleanNightAnswer("new")).toBe("new");
    expect(cleanNightAnswer("later")).toBeNull();
    expect(cleanNightAnswer(null)).toBeNull();
  });

  it("keeps the alternative until its switch time has passed and then goes back to standard", () => {
    // chosen at 01:00 on the 12th (night 2026-12-11), opened at 05:00 the same night: the choice stays
    expect(slotOnOpen("alternative", "2026-12-11", at(2026, 12, 12, 5), "06:00")).toBe("alternative");
    // opened after the switch time: back to the standard target (spec 2.3)
    expect(slotOnOpen("alternative", "2026-12-11", at(2026, 12, 12, 6, 30), "06:00")).toBe("standard");
    // a later night has a key of its own, so an old choice does not carry over
    expect(slotOnOpen("alternative", "2026-12-11", at(2026, 12, 13, 1), "06:00")).toBe("standard");
    // nothing was chosen yet, and the standard target never changes on its own
    expect(slotOnOpen("alternative", "", at(2026, 12, 12, 1), "06:00")).toBe("standard");
    expect(slotOnOpen("standard", "2026-12-11", at(2026, 12, 12, 1), "06:00")).toBe("standard");
  });
});

describe("journalDay", () => {
  const cfg = { pattern: "YYYY-MM-DD_Journal", switchAt: "06:00", night: "ask" as const };

  it("names and dates the day session and says whether to ask", () => {
    const night = journalDay(at(2026, 12, 12, 1), cfg, null, true);
    expect(night).toMatchObject({
      date: "2026-12-11",
      name: "2026-12-11_Journal",
      ask: true,
      yesterday: "11.12.",
      today: "12.12.",
    });
    expect(journalDay(at(2026, 12, 12, 1), cfg, "new", true)).toMatchObject({
      date: "2026-12-12",
      name: "2026-12-12_Journal",
      ask: false,
      night: "new",
    });
    expect(journalDay(at(2026, 12, 12, 1), cfg, "keep", true)).toMatchObject({ date: "2026-12-11", ask: false });
  });

  it("asks only when yesterday's day session really exists (spec 2.2)", () => {
    expect(journalDay(at(2026, 12, 12, 1), cfg, null, false)).toMatchObject({ date: "2026-12-12", ask: false });
    // after the switch time the day is today and nothing is asked
    expect(journalDay(at(2026, 12, 12, 9), cfg, null, true)).toMatchObject({ date: "2026-12-12", ask: false });
  });

  it("writes a day as 11.12. and shifts across a month change", () => {
    expect(shortDay(at(2026, 12, 1))).toBe("01.12.");
    expect(shortDay(at(2027, 1, 1))).toBe("01.01.");
    expect(journalDay(at(2027, 1, 1, 1), cfg, null, true)).toMatchObject({ yesterday: "31.12.", today: "01.01." });
  });
});

describe("hasYesterdaySession", () => {
  const projects = [main, sub];

  it("finds yesterday's day session in the project's folder", () => {
    const lists = [[file("/s/a.jsonl", "2026-12-11_Journal")]];
    expect(hasYesterdaySession(lists, undefined, main, projects, "YYYY-MM-DD_Journal", at(2026, 12, 12, 1))).toBe(true);
    expect(hasYesterdaySession([[]], undefined, main, projects, "YYYY-MM-DD_Journal", at(2026, 12, 12, 1))).toBe(false);
  });

  it("counts a session of a subproject, which shares the folder", () => {
    const lists = [[file("~/work/pibar/deep/a.jsonl", "2026-12-11_Journal")]];
    expect(hasYesterdaySession(lists, undefined, main, projects, "YYYY-MM-DD_Journal", at(2026, 12, 12, 1))).toBe(true);
  });

  it('throws instead of answering "no" when the project has no folder', () => {
    const broken: Project = { ...main, dir: "  " };
    expect(() =>
      hasYesterdaySession([[]], undefined, broken, projects, "YYYY-MM-DD_Journal", at(2026, 12, 12, 1)),
    ).toThrow(/no folder/);
  });
});

describe("labels", () => {
  it("names the day session with its project", () => {
    const label = targetLabel(dayTarget(), [main], { dayName: "2026-12-11_Journal" });
    expect(label).toBe("📓 2026-12-11_Journal · PiBar");
    // without a project the name stands alone
    expect(targetLabel({ mode: "day" }, [], { dayName: "2026-12-11_Journal" })).toBe("📓 2026-12-11_Journal");
  });

  it('names the project (or the host) for a new session and the last session for "last"', () => {
    expect(targetLabel({ mode: "new", projectId: "p2" }, [main, sub])).toBe("New · PiBar"); // the main project's name
    expect(targetLabel({ mode: "new" }, [], { hostName: "agent" })).toBe("New · agent");
    expect(targetLabel({ mode: "last" }, [], { lastLabel: "2026-12-11_Journal" })).toBe("🕘 2026-12-11_Journal");
    expect(targetLabel({ mode: "last" }, [])).toBe("Last session");
    expect(targetLabel({ mode: "pick" }, [])).toBe("Choose in the bar");
  });

  it("puts a subproject's day session into the folder of its main project", () => {
    expect(placeOf({ mode: "day", projectId: "p2" }, [main, sub])).toMatchObject({ hostId: "h", dir: "~/work/pibar" });
    expect(placeOf({ mode: "last" }, [main, sub])).toMatchObject({ project: null, hostId: "", dir: "" });
  });
});

describe("parseValue", () => {
  it("reads the configured target and the manual ones of 2.0.0", () => {
    expect(parseValue(CONFIGURED)).toMatchObject({ kind: "configured", hostId: "" });
    expect(parseValue("active")).toMatchObject({ kind: "active" });
    expect(parseValue("new|agent")).toMatchObject({ kind: "new", hostId: "agent" });
    expect(parseValue("sess|agent|/s/a.jsonl")).toMatchObject({ kind: "session", hostId: "agent", path: "/s/a.jsonl" });
    // a path may contain "|" itself: everything after the host belongs to the path
    expect(parseValue("sess|agent|~/a|b.jsonl").path).toBe("~/a|b.jsonl");
    expect(parseValue("last|agent|new-42")).toMatchObject({ kind: "last", key: "agent|new-42" });
    expect(parseValue("")).toMatchObject({ kind: "session", hostId: "" });
  });

  it("takes the host out of a session key, also of a placeholder", () => {
    expect(hostOfKey("agent|/s/a.jsonl")).toBe("agent");
    expect(hostOfKey("agent|new-42")).toBe("agent");
    expect(hostOfKey("nopath")).toBe("");
  });
});

describe("barSend", () => {
  const day = journalDay(
    at(2026, 12, 12, 1),
    { pattern: "YYYY-MM-DD_Journal", switchAt: "06:00", night: "ask" },
    "keep",
    true,
  );

  it('sends the configured target as kind "bar" with its journal day and night answer', () => {
    expect(
      barSend({
        slot: "alternative",
        mode: "day",
        day,
        from: { hostId: "", cwd: "", key: "", path: "", title: "" },
        fallback: { hostId: "h", dir: "~" },
      }),
    ).toEqual({ kind: "bar", slot: "alternative", hostId: "h", cwd: "~", date: "2026-12-11", night: "keep" });
  });

  it("leaves the night out when none is stored", () => {
    const open = journalDay(at(2026, 12, 12, 1), { pattern: "X", switchAt: "06:00", night: "ask" }, null, true);
    const sent = barSend({
      slot: "standard",
      mode: "day",
      day: open,
      from: { hostId: "", cwd: "", key: "", path: "", title: "" },
      fallback: { hostId: "h", dir: "~" },
    });
    expect(sent).not.toHaveProperty("night");
    expect(sent.date).toBe("2026-12-11");
  });

  it('lets "last" carry the session it resolved – a key when the session has no file yet', () => {
    const empty = { hostId: "", cwd: "", key: "", path: "", title: "" };
    const fallback = { hostId: "h", dir: "~" };
    expect(
      barSend({ slot: "standard", mode: "last", day: null, from: { ...empty, key: "h|new-42" }, fallback }),
    ).toEqual({
      kind: "bar",
      slot: "standard",
      hostId: "h",
      cwd: "~",
      key: "h|new-42",
    });
    expect(
      barSend({
        slot: "standard",
        mode: "last",
        day: null,
        from: { ...empty, hostId: "h", path: "/s/a.jsonl", title: "Note" },
        fallback,
      }),
    ).toEqual({ kind: "bar", slot: "standard", hostId: "h", cwd: "~", path: "/s/a.jsonl", title: "Note" });
  });
});
