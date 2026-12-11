// Pure logic of the quick bar's target picking (spec 2.3), tested here without a browser: the preselection text
// per mode, the target of a "last" send (quick-sent), the night rule with its "only ask when yesterday's day
// session exists" restriction, and the ⇄ switch falling back to the standard target at the switch time.
import { describe, expect, it } from "vitest";
import type { Project } from "./api";
import {
  cleanNightAnswer,
  dayMonth,
  lastSwitchAt,
  nightPlan,
  nightStoreKey,
  pickLabel,
  sentTarget,
  slotAfterSwitch,
  switchAtOf,
  type QuickSentLike,
} from "./barPick";
import { DEFAULT_PATTERN } from "./daily";

const words = { newWord: "New", pickWord: "Choose a session …" };
const daily = { pattern: DEFAULT_PATTERN, switchAt: "06:00", night: "ask" as const };

describe("preselection text of the bar (spec 2.3)", () => {
  it("day mode names the day session and the project", () => {
    expect(pickLabel("day", { ...words, dayName: "2026-12-11_Journal", project: "PiBar.Webapp" })).toBe(
      "📓 2026-12-11_Journal · PiBar.Webapp",
    );
    // no project: the host stands in, and without a day name only the project stays
    expect(pickLabel("day", { ...words, dayName: "2026-12-11_Journal", host: "agent" })).toBe(
      "📓 2026-12-11_Journal · agent",
    );
    expect(pickLabel("day", { ...words, project: "PiBar" })).toBe("PiBar");
  });
  it("new mode says New plus project or host, last mode the session title, pick mode the hint", () => {
    expect(pickLabel("new", { ...words, project: "PiBar" })).toBe("New · PiBar");
    expect(pickLabel("new", { ...words, host: "agent" })).toBe("New · agent");
    expect(pickLabel("last", { ...words, last: "  Fix the bar  " })).toBe("Fix the bar");
    expect(pickLabel("pick", words)).toBe("Choose a session …");
    // nothing known: no separator hangs around
    expect(pickLabel("last", words)).toBe("");
  });
});

describe("the target of a last send (quick-sent)", () => {
  const sent = (extra: Partial<QuickSentLike>): QuickSentLike => ({
    key: "agent|/tmp/s.jsonl",
    hostId: "agent",
    path: "/tmp/s.jsonl",
    cwd: "/tmp",
    title: "Session",
    ...extra,
  });
  it("maps a session file, a session without a file and the nothing-yet case", () => {
    expect(sentTarget(sent({}))).toEqual({
      kind: "session",
      hostId: "agent",
      path: "/tmp/s.jsonl",
      cwd: "/tmp",
      title: "Session",
    });
    // created by the bar and still without a file: a tab the main window resolves
    expect(sentTarget(sent({ key: "agent|new-m3-abc123" }))).toEqual({ kind: "tab", key: "agent|new-m3-abc123" });
    expect(sentTarget(sent({ path: undefined, key: "agent|x" }))).toEqual({
      kind: "new",
      hostId: "agent",
      cwd: "/tmp",
    });
    expect(sentTarget(null)).toBeNull();
  });
});

describe("night rule of the bar (spec 2.2)", () => {
  const at = (s: string) => new Date(`${s}`);
  it("asks only when yesterday's day session exists, otherwise today counts silently", () => {
    const now = at("2026-12-12T01:00:00");
    // nothing stored and no yesterday session: no question, today's date
    expect(nightPlan(now, daily, { hasYesterday: false })).toEqual({ date: "2026-12-12", ask: false });
    // yesterday exists: the bar asks and suggests yesterday
    expect(nightPlan(now, daily, { hasYesterday: true })).toEqual({ date: "2026-12-11", ask: true });
    // the answer decides and ends the question
    expect(nightPlan(now, daily, { hasYesterday: true, answer: "keep" })).toEqual({
      date: "2026-12-11",
      ask: false,
    });
    expect(nightPlan(now, daily, { hasYesterday: false, answer: "new" })).toEqual({ date: "2026-12-12", ask: false });
  });
  it("after the switch time there is no question at all", () => {
    expect(nightPlan(at("2026-12-12T06:00:00"), daily, { hasYesterday: true })).toEqual({
      date: "2026-12-12",
      ask: false,
    });
    expect(nightPlan(at("2026-12-12T05:59:00"), daily, { hasYesterday: true, answer: null })).toEqual({
      date: "2026-12-11",
      ask: true,
    });
  });
  it("keeps the other night rules (new, keep) without asking", () => {
    const now = at("2026-12-12T01:00:00");
    expect(nightPlan(now, { ...daily, night: "new" }, { hasYesterday: true })).toEqual({
      date: "2026-12-12",
      ask: false,
    });
    expect(nightPlan(now, { ...daily, night: "keep" }, { hasYesterday: false })).toEqual({
      date: "2026-12-11",
      ask: false,
    });
  });
});

describe("night answer storage", () => {
  it("keys the answer by the date of the night and cleans the value", () => {
    expect(nightStoreKey("2026-12-12")).toBe("pibar.night.2026-12-12");
    expect(cleanNightAnswer("keep")).toBe("keep");
    expect(cleanNightAnswer("new")).toBe("new");
    expect(cleanNightAnswer("yes")).toBeNull();
    expect(cleanNightAnswer(null)).toBeNull();
    expect(dayMonth("2026-12-11")).toBe("11.12.");
    expect(dayMonth("broken")).toBe("broken");
  });
});

describe("the switch time and the ⇄ slot (spec 2.3)", () => {
  it("switchAtOf follows the project's daily, else the main project's, else the default", () => {
    const projects: Project[] = [
      {
        id: "a",
        name: "a",
        hostId: "h",
        dir: "/a",
        collapsed: false,
        daily: { pattern: DEFAULT_PATTERN, switchAt: "04:30", night: "ask" },
      },
      { id: "a.1", name: "a.a", hostId: "h", dir: "/a", collapsed: false, parentId: "a" },
    ];
    expect(switchAtOf(projects, { mode: "day", projectId: "a" })).toBe("04:30");
    expect(switchAtOf(projects, { mode: "day", projectId: "a.1" })).toBe("04:30");
    expect(switchAtOf(projects, { mode: "day" })).toBe("06:00");
    expect(switchAtOf(projects, { mode: "day", projectId: "a", preset: "x" })).toBe("04:30");
  });
  it("lastSwitchAt is today's switch time once it passed, else yesterday's", () => {
    const before = new Date(2026, 11, 12, 5, 0, 0);
    const after = new Date(2026, 11, 12, 7, 0, 0);
    expect(lastSwitchAt(after, "06:00")).toBe(new Date(2026, 11, 12, 6, 0, 0).getTime());
    expect(lastSwitchAt(before, "06:00")).toBe(new Date(2026, 11, 11, 6, 0, 0).getTime());
    expect(lastSwitchAt(after, "nonsense")).toBe(lastSwitchAt(after, "06:00"));
  });
  it("the alternative stays until the next switch time and is then the standard", () => {
    const mark = { slot: "alternative" as const, at: new Date(2026, 11, 12, 7, 0, 0).getTime() };
    // later the same day: the alternative is still there
    expect(slotAfterSwitch(mark, new Date(2026, 11, 12, 20, 0, 0), "06:00")).toBe("alternative");
    // the next morning (past 06:00): back to the standard
    expect(slotAfterSwitch(mark, new Date(2026, 11, 13, 8, 0, 0), "06:00")).toBe("standard");
    // before the switch time the day has not changed yet
    expect(slotAfterSwitch(mark, new Date(2026, 11, 13, 4, 0, 0), "06:00")).toBe("alternative");
    // the standard is never turned into an alternative by itself
    expect(slotAfterSwitch({ slot: "standard", at: mark.at }, new Date(2026, 11, 13, 8, 0, 0), "06:00")).toBe(
      "standard",
    );
    expect(slotAfterSwitch(null, new Date(2026, 11, 13, 8, 0, 0), "06:00")).toBe("standard");
  });
});
