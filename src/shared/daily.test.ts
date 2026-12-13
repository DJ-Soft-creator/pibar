// Tests of the journal day (spec 2.2 of JOURNAL_BAR_TASKS.md): the switch time and its borders, midnight, month and
// year changes, the night rule with and without an answer, the stored night answer, the name of a day session and
// finding it (Pi's name or SessionMeta.name, the folder of the main project, newest first, conflicts reported).
import { describe, expect, it } from "vitest";
import type { DailyCfg, Project, SessionInfo, SessionMeta } from "./api";
import {
  DEFAULT_DAILY_PATTERN,
  cleanDaily,
  dailyDate,
  dailyMatches,
  dailyName,
  dateKey,
  findDailySession,
  nightKey,
  switchMinutes,
} from "./daily";

/** Local moment: month 1 = January */
const at = (year: number, month: number, day: number, hour = 0, minute = 0) =>
  new Date(year, month - 1, day, hour, minute, 0, 0);

const cfg = (over: Partial<DailyCfg> = {}): DailyCfg => ({
  pattern: "YYYY-MM-DD_Journal",
  switchAt: "06:00",
  night: "ask",
  ...over,
});

describe("cleanDaily", () => {
  it("fills in the defaults of spec 2.1", () => {
    expect(cleanDaily(undefined)).toEqual({ pattern: DEFAULT_DAILY_PATTERN, switchAt: "06:00", night: "ask" });
    expect(cleanDaily({} as DailyCfg)).toEqual(cleanDaily(undefined));
  });
  it("repairs broken values instead of throwing them away", () => {
    expect(cleanDaily({ pattern: "  ", switchAt: "25:00", night: "sometimes" } as unknown as DailyCfg)).toEqual({
      pattern: DEFAULT_DAILY_PATTERN,
      switchAt: "06:00",
      night: "ask",
    });
    expect(cleanDaily("nonsense" as unknown as DailyCfg)).toEqual(cleanDaily(undefined));
  });
  it("keeps what it does not know and never changes the object it was given", () => {
    const given = { ...cfg(), later: 7 } as DailyCfg & { later: number };
    const clean = cleanDaily(given) as DailyCfg & { later: number };
    expect(clean.later).toBe(7);
    expect(given.switchAt).toBe("06:00");
    expect(clean).not.toBe(given);
  });
  it("reads a switch time into minutes", () => {
    expect(switchMinutes("06:00")).toBe(360);
    expect(switchMinutes("00:00")).toBe(0);
    expect(switchMinutes("6:05")).toBe(365);
    expect(Number.isNaN(switchMinutes("6"))).toBe(true);
    expect(Number.isNaN(switchMinutes("24:00"))).toBe(true);
    expect(Number.isNaN(switchMinutes("06:75"))).toBe(true);
    expect(Number.isNaN(switchMinutes(undefined))).toBe(true);
  });
});

describe("dailyName", () => {
  it("fills the tokens with the local date", () => {
    expect(dailyName("YYYY-MM-DD_Journal", at(2026, 12, 11, 14, 3))).toBe("2026-12-11_Journal");
    expect(dailyName("Journal DD.MM.YYYY", at(2026, 1, 5, 8, 0))).toBe("Journal 05.01.2026");
  });
  it("rolls over month and year", () => {
    expect(dailyName(undefined, at(2026, 12, 31, 23, 59))).toBe("2026-12-31_Journal");
    expect(dailyName(undefined, at(2027, 1, 1, 0, 0))).toBe("2027-01-01_Journal");
    expect(dailyName(undefined, at(2028, 2, 29, 12, 0))).toBe("2028-02-29_Journal");
  });
  it("takes the default for an empty or broken pattern", () => {
    expect(dailyName("", at(2026, 12, 11))).toBe("2026-12-11_Journal");
    expect(dailyName("   ", at(2026, 12, 11))).toBe("2026-12-11_Journal");
    expect(dailyName(42 as unknown as string, at(2026, 12, 11))).toBe("2026-12-11_Journal");
  });
  it("refuses a moment that does not exist", () => {
    expect(() => dailyName("X", new Date("nonsense"))).toThrow(/valid date/);
  });
});

describe("dailyDate: from the switch time on it is today", () => {
  it("takes 06:00 as the change and 05:59 as the night", () => {
    expect(dailyDate(at(2026, 12, 12, 6, 0), cfg())).toEqual({ date: at(2026, 12, 12), ask: false });
    const before = dailyDate(at(2026, 12, 12, 5, 59), cfg());
    expect(before.ask).toBe(true);
    expect(before.date).toEqual(at(2026, 12, 11));
    expect(dailyDate(at(2026, 12, 12, 23, 59), cfg())).toEqual({ date: at(2026, 12, 12), ask: false });
  });
  it("follows a switch time of its own", () => {
    const four = cfg({ switchAt: "04:30", night: "keep" });
    expect(dailyDate(at(2026, 12, 12, 4, 29), four).date).toEqual(at(2026, 12, 11));
    expect(dailyDate(at(2026, 12, 12, 4, 30), four).date).toEqual(at(2026, 12, 12));
  });
  it("never asks after the switch time", () => {
    expect(dailyDate(at(2026, 12, 12, 7, 0), cfg({ night: "ask" }), undefined, false)).toEqual({
      date: at(2026, 12, 12),
      ask: false,
    });
  });
});

describe("dailyDate: the night rule between midnight and the switch time", () => {
  it("midnight still belongs to the previous day while the rule says so", () => {
    expect(dailyDate(at(2026, 12, 12, 0, 0), cfg({ night: "keep" })).date).toEqual(at(2026, 12, 11));
    expect(dailyDate(at(2026, 12, 12, 0, 0), cfg({ night: "new" })).date).toEqual(at(2026, 12, 12));
  });
  it("rolls the previous day back across a month and a year", () => {
    expect(dailyDate(at(2026, 3, 1, 1, 0), cfg({ night: "keep" })).date).toEqual(at(2026, 2, 28));
    expect(dailyDate(at(2028, 3, 1, 1, 0), cfg({ night: "keep" })).date).toEqual(at(2028, 2, 29));
    expect(dailyDate(at(2027, 1, 1, 1, 0), cfg({ night: "keep" })).date).toEqual(at(2026, 12, 31));
    expect(dailyName(undefined, dailyDate(at(2027, 1, 1, 1, 0), cfg({ night: "keep" })).date)).toBe(
      "2026-12-31_Journal",
    );
  });
  it("asks once and suggests yesterday", () => {
    expect(dailyDate(at(2026, 12, 12, 1, 0), cfg())).toEqual({ date: at(2026, 12, 11), ask: true });
  });
  it("takes a stored answer and then stops asking", () => {
    expect(dailyDate(at(2026, 12, 12, 1, 0), cfg(), "keep")).toEqual({ date: at(2026, 12, 11), ask: false });
    expect(dailyDate(at(2026, 12, 12, 1, 0), cfg(), "new")).toEqual({ date: at(2026, 12, 12), ask: false });
  });
  it("asks again on an answer that is not one of the two", () => {
    expect(dailyDate(at(2026, 12, 12, 1, 0), cfg(), "maybe")).toEqual({ date: at(2026, 12, 11), ask: true });
    expect(dailyDate(at(2026, 12, 12, 1, 0), cfg(), "")).toEqual({ date: at(2026, 12, 11), ask: true });
  });
  it("does not ask when there is no session of yesterday to continue", () => {
    expect(dailyDate(at(2026, 12, 12, 1, 0), cfg(), undefined, false)).toEqual({
      date: at(2026, 12, 12),
      ask: false,
    });
    // the spec's example: "new" at 01:00 and the day at 06:00 are the same session
    expect(dailyDate(at(2026, 12, 12, 1, 0), cfg(), "new").date).toEqual(dailyDate(at(2026, 12, 12, 6, 0), cfg()).date);
  });
  it("repairs a broken configuration instead of failing", () => {
    expect(dailyDate(at(2026, 12, 12, 1, 0), { night: "keep" } as unknown as DailyCfg)).toEqual({
      date: at(2026, 12, 11),
      ask: false,
    });
  });
});

describe("nightKey", () => {
  it("names the night by the day it continues", () => {
    expect(nightKey(at(2026, 12, 12, 1, 0))).toBe("2026-12-11");
    expect(nightKey(at(2026, 12, 12, 0, 0))).toBe("2026-12-11");
    expect(nightKey(at(2026, 12, 12, 5, 59))).toBe("2026-12-11");
  });
  it("changes with the switch time, so an answer holds until then", () => {
    expect(nightKey(at(2026, 12, 12, 6, 0))).toBe("2026-12-12");
    expect(nightKey(at(2026, 12, 12, 23, 59))).toBe("2026-12-12");
    expect(nightKey(at(2026, 12, 12, 1, 0), "02:00")).toBe("2026-12-11"); // later switch: still the same night
    expect(nightKey(at(2026, 12, 12, 2, 0), "02:00")).toBe("2026-12-12");
  });
  it("gives every night a key of its own, across month and year", () => {
    expect(nightKey(at(2027, 1, 1, 1, 0))).toBe("2026-12-31");
    expect(nightKey(at(2026, 3, 1, 1, 0))).toBe("2026-02-28");
    expect(new Set([nightKey(at(2026, 12, 12, 1, 0)), nightKey(at(2026, 12, 13, 1, 0))]).size).toBe(2);
  });
  it("takes the default for a switch time that is no time", () => {
    expect(nightKey(at(2026, 12, 12, 5, 59), "noon")).toBe("2026-12-11");
  });
  it("refuses a moment that does not exist", () => {
    expect(() => nightKey(new Date("nonsense"))).toThrow(/valid date/);
    expect(dateKey(at(2026, 1, 5))).toBe("2026-01-05");
  });
});

const main: Project = { id: "p1", name: "PiBar", hostId: "h", dir: "~/work/pibar", collapsed: false };
const sub: Project = { id: "p2", name: "Webapp", hostId: "h", dir: "~/work/pibar", collapsed: false, parentId: "p1" };

const file = (path: string, name: string | null, over: Partial<SessionInfo> = {}): SessionInfo => ({
  path,
  id: path,
  cwd: "~/work/pibar",
  timestamp: "2026-12-11T10:00:00.000Z",
  title: name ?? "",
  name,
  ...over,
});

const metas = (over: Record<string, SessionMeta>): Record<string, SessionMeta> => over;

describe("findDailySession", () => {
  const name = "2026-12-11_Journal";

  it("finds the session by Pi's name", () => {
    const found = findDailySession([file("/s/a.jsonl", name)], undefined, main, [main], name);
    expect(found?.session.key).toBe("h|/s/a.jsonl");
    expect(found?.session.path).toBe("/s/a.jsonl");
    expect(found?.ambiguous).toBe(false);
  });
  it("finds it by the name PiBar saved, when Pi has none", () => {
    const m = metas({ "h|/s/a.jsonl": { name } });
    const found = findDailySession([file("/s/a.jsonl", null)], m, main, [main], name);
    expect(found?.session.key).toBe("h|/s/a.jsonl");
    expect(found?.session.name).toBe(name);
  });
  it("stays in the folder of the main project", () => {
    const other = file("/s/b.jsonl", name, { cwd: "~/work/other" });
    expect(findDailySession([other], undefined, main, [main], name)).toBeNull();
    // a subproject shares that folder, so its sessions count too
    const inside = findDailySession([file("~/work/pibar/deep/a.jsonl", name)], undefined, main, [main, sub], name);
    expect(inside?.session.path).toBe("~/work/pibar/deep/a.jsonl");
  });
  it("takes the folder and host of the main project of a subproject", () => {
    const sessions = [file("/s/a.jsonl", name)];
    expect(findDailySession(sessions, undefined, sub, [main, sub], name)?.session.key).toBe("h|/s/a.jsonl");
  });
  it("takes the newest when several sessions answer to the name, and says so", () => {
    const older = file("/s/old.jsonl", name, { timestamp: "2026-12-11T08:00:00.000Z" });
    const newer = file("/s/new.jsonl", name, { timestamp: "2026-12-11T18:00:00.000Z" });
    const found = findDailySession([older, newer], undefined, main, [main], name);
    expect(found?.session.path).toBe("/s/new.jsonl");
    expect(found?.all.map((m) => m.path)).toEqual(["/s/new.jsonl", "/s/old.jsonl"]);
    expect(found?.ambiguous).toBe(true);
  });
  it("puts a session with a file before a placeholder of the same day", () => {
    const m = metas({ "h|new-abc": { name, cwd: "~/work/pibar", createdAt: 1790000000000 } });
    const found = findDailySession([file("/s/a.jsonl", name)], m, main, [main], name);
    expect(found?.session.pending).toBe(false);
    expect(found?.all.map((x) => x.pending)).toEqual([false, true]);
    expect(found?.ambiguous).toBe(true);
  });
  it("finds a placeholder on its own (a session without a file yet)", () => {
    const m = metas({ "h|new-abc": { name, cwd: "~/work/pibar/sub", createdAt: 1790000000000 } });
    const found = findDailySession([], m, main, [main], name);
    expect(found?.session).toMatchObject({ key: "h|new-abc", path: "", pending: true });
    expect(found?.ambiguous).toBe(false);
  });
  it("ignores placeholders of another host and without a folder", () => {
    const m = metas({
      "other|new-abc": { name, cwd: "~/work/pibar", createdAt: 1 },
      "h|new-def": { name, createdAt: 2 },
    });
    expect(findDailySession([], m, main, [main], name)).toBeNull();
  });
  it("compares the name as it is typed", () => {
    expect(findDailySession([file("/s/a.jsonl", ` ${name} `)], undefined, main, [main], name)?.session.path).toBe(
      "/s/a.jsonl",
    );
    expect(findDailySession([file("/s/a.jsonl", "2026-12-11_journal")], undefined, main, [main], name)).toBeNull();
  });
  it("reports what it cannot work with instead of an empty result", () => {
    expect(() => findDailySession([], undefined, main, [main], "  ")).toThrow(/no name/);
    expect(() => findDailySession([], undefined, undefined, [main], name)).toThrow(/no folder/);
    expect(() => findDailySession([], undefined, { ...main, dir: " " }, [main], name)).toThrow(/no folder/);
    // a broken chain (parent gone) still works with the project itself
    const orphan: Project = { ...sub, parentId: "gone" };
    expect(findDailySession([file("/s/a.jsonl", name)], undefined, orphan, [orphan], name)?.session.path).toBe(
      "/s/a.jsonl",
    );
  });
  it("lists every match for the caller (dailyMatches)", () => {
    const m = metas({ "h|new-abc": { name, cwd: "~/work/pibar", createdAt: 5 } });
    expect(dailyMatches([file("/s/a.jsonl", name)], m, main, name).map((x) => x.key)).toEqual([
      "h|/s/a.jsonl",
      "h|new-abc",
    ]);
    expect(dailyMatches(undefined, undefined, main, name)).toEqual([]);
    expect(() => dailyMatches([], undefined, { ...main, dir: " " }, name)).toThrow(/no folder/);
  });
  it("falls back to the last change when the start time is unusable", () => {
    const broken = file("/s/a.jsonl", name, { timestamp: "nope", modified: 1700 });
    const fine = file("/s/b.jsonl", name, { timestamp: "2026-12-11T10:00:00.000Z" });
    expect(findDailySession([broken, fine], undefined, main, [main], name)?.session.path).toBe("/s/b.jsonl");
  });
});
