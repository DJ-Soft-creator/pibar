// Tests for daily.ts: names, the journal day with its switch time and night rule, and finding the day's session.
import { describe, expect, it } from "vitest";
import type { DailyCfg, Project, SessionInfo, SessionMeta } from "./api";
import {
  cleanDaily,
  dailyDate,
  dailyName,
  dateKey,
  dayBefore,
  defaultDaily,
  findDailySession,
  inNight,
  nightKey,
} from "./daily";

/** Local time, month 1-12 */
const at = (y: number, mo: number, d: number, h = 0, mi = 0) => new Date(y, mo - 1, d, h, mi, 0);
const cfg = (over: Partial<DailyCfg> = {}): DailyCfg => ({ ...defaultDaily(), ...over });

describe("cleanDaily", () => {
  it("fills in the standard for anything missing or broken", () => {
    const std = { pattern: "YYYY-MM-DD_Journal", switchAt: "06:00", night: "ask" };
    expect(cleanDaily(undefined)).toEqual(std);
    expect(cleanDaily(null)).toEqual(std);
    expect(cleanDaily("x")).toEqual(std);
    expect(cleanDaily({})).toEqual(std);
    expect(cleanDaily({ pattern: 5, switchAt: 6, night: "maybe" })).toEqual(std);
    expect(defaultDaily()).toEqual(std);
  });

  it("keeps valid values and repairs the time format", () => {
    expect(cleanDaily({ pattern: "DD.MM.YYYY Tagebuch", switchAt: "7:30", night: "keep" })).toEqual({
      pattern: "DD.MM.YYYY Tagebuch",
      switchAt: "07:30",
      night: "keep",
    });
    expect(cleanDaily({ switchAt: "00:00", night: "new" })).toMatchObject({ switchAt: "00:00", night: "new" });
    expect(cleanDaily({ switchAt: "23:59" }).switchAt).toBe("23:59");
  });

  it("rejects impossible times and patterns that cannot name a day", () => {
    for (const switchAt of ["24:00", "06:60", "6", "", "ab:cd", "06:0"]) {
      expect(cleanDaily({ switchAt }).switchAt).toBe("06:00");
    }
    for (const pattern of [
      "",
      "   ",
      "Journal",
      "YYYY-MM_Journal",
      "MM-DD",
      "a/YYYY-MM-DD",
      "YYYY-MM\nDD",
      "Y".repeat(90),
    ]) {
      expect(cleanDaily({ pattern }).pattern).toBe("YYYY-MM-DD_Journal");
    }
  });
});

describe("dailyName", () => {
  it("fills in the date", () => {
    expect(dailyName("YYYY-MM-DD_Journal", "2026-12-11")).toBe("2026-12-11_Journal");
    expect(dailyName("Tagebuch DD.MM.YYYY", "2026-01-05")).toBe("Tagebuch 05.01.2026");
    expect(dailyName("YYYYMMDD", "2027-02-03")).toBe("20270203");
  });

  it("an empty or broken pattern means the standard one", () => {
    expect(dailyName("", "2026-12-11")).toBe("2026-12-11_Journal");
    expect(dailyName("   ", "2026-12-11")).toBe("2026-12-11_Journal");
    expect(dailyName("Journal", "2026-12-11")).toBe("2026-12-11_Journal");
    expect(dailyName(undefined as unknown as string, "2026-12-11")).toBe("2026-12-11_Journal");
  });

  it("a broken date gives no name", () => {
    expect(dailyName("YYYY-MM-DD", "11.12.2026")).toBe("");
    expect(dailyName("YYYY-MM-DD", "")).toBe("");
  });
});

describe("dateKey and dayBefore", () => {
  it("formats local dates with leading zeros", () => {
    expect(dateKey(at(2026, 1, 5, 23, 59))).toBe("2026-01-05");
  });

  it("crosses month, year and leap day borders", () => {
    expect(dayBefore("2026-12-12")).toBe("2026-12-11");
    expect(dayBefore("2026-03-01")).toBe("2026-02-28");
    expect(dayBefore("2028-03-01")).toBe("2028-02-29");
    expect(dayBefore("2026-05-01")).toBe("2026-04-30");
    expect(dayBefore("2027-01-01")).toBe("2026-12-31");
    expect(dayBefore("nonsense")).toBe("");
  });
});

describe("dailyDate: from the switch time on it is today", () => {
  for (const night of ["ask", "keep", "new"] as const) {
    it(`night "${night}": 06:00, midday and 23:59`, () => {
      for (const [h, mi] of [
        [6, 0],
        [12, 30],
        [23, 59],
      ] as const) {
        expect(dailyDate(at(2026, 12, 11, h, mi), cfg({ night }))).toEqual({ date: "2026-12-11", ask: false });
      }
    });
  }
});

describe("dailyDate: the switch time border 05:59 / 06:00", () => {
  it("night keep: 05:59 is yesterday, 06:00 is today", () => {
    expect(dailyDate(at(2026, 12, 12, 5, 59), cfg({ night: "keep" }))).toEqual({ date: "2026-12-11", ask: false });
    expect(dailyDate(at(2026, 12, 12, 6, 0), cfg({ night: "keep" }))).toEqual({ date: "2026-12-12", ask: false });
  });

  it("night new: both sides are today", () => {
    expect(dailyDate(at(2026, 12, 12, 5, 59), cfg({ night: "new" }))).toEqual({ date: "2026-12-12", ask: false });
    expect(dailyDate(at(2026, 12, 12, 6, 0), cfg({ night: "new" }))).toEqual({ date: "2026-12-12", ask: false });
  });

  it("night ask: 05:59 asks (yesterday proposed), 06:00 does not", () => {
    expect(dailyDate(at(2026, 12, 12, 5, 59), cfg())).toEqual({ date: "2026-12-11", ask: true });
    expect(dailyDate(at(2026, 12, 12, 6, 0), cfg())).toEqual({ date: "2026-12-12", ask: false });
  });

  it("a different switch time moves the border", () => {
    const c = cfg({ switchAt: "07:30", night: "keep" });
    expect(dailyDate(at(2026, 12, 12, 7, 29), c).date).toBe("2026-12-11");
    expect(dailyDate(at(2026, 12, 12, 7, 30), c).date).toBe("2026-12-12");
    // a broken time falls back to 06:00
    const broken = { ...c, switchAt: "xx" };
    expect(dailyDate(at(2026, 12, 12, 5, 59), broken).date).toBe("2026-12-11");
    expect(dailyDate(at(2026, 12, 12, 6, 0), broken).date).toBe("2026-12-12");
  });

  it("switch time 00:00 means there is no night", () => {
    const c = cfg({ switchAt: "00:00", night: "keep" });
    expect(inNight(at(2026, 12, 12, 0, 0), c)).toBe(false);
    expect(dailyDate(at(2026, 12, 12, 0, 0), c)).toEqual({ date: "2026-12-12", ask: false });
  });
});

describe("dailyDate: midnight", () => {
  it("23:59 belongs to the day, 00:00 starts the night", () => {
    expect(dailyDate(at(2026, 12, 11, 23, 59), cfg({ night: "keep" })).date).toBe("2026-12-11");
    expect(dailyDate(at(2026, 12, 12, 0, 0), cfg({ night: "keep" })).date).toBe("2026-12-11");
    expect(dailyDate(at(2026, 12, 12, 0, 0), cfg({ night: "new" })).date).toBe("2026-12-12");
    expect(dailyDate(at(2026, 12, 12, 0, 0), cfg())).toEqual({ date: "2026-12-11", ask: true });
    expect(inNight(at(2026, 12, 12, 0, 0), cfg())).toBe(true);
    expect(inNight(at(2026, 12, 12, 5, 59), cfg())).toBe(true);
    expect(inNight(at(2026, 12, 12, 6, 0), cfg())).toBe(false);
  });
});

describe("dailyDate: month and year borders", () => {
  it("new year: 01:00 on 1 January keeps 31 December", () => {
    expect(dailyDate(at(2027, 1, 1, 1, 0), cfg({ night: "keep" })).date).toBe("2026-12-31");
    expect(dailyDate(at(2027, 1, 1, 1, 0), cfg({ night: "new" })).date).toBe("2027-01-01");
    expect(dailyDate(at(2027, 1, 1, 1, 0), cfg())).toEqual({ date: "2026-12-31", ask: true });
    expect(dailyDate(at(2027, 1, 1, 6, 0), cfg({ night: "keep" })).date).toBe("2027-01-01");
  });

  it("end of month, 28/29 February", () => {
    expect(dailyDate(at(2026, 5, 1, 2, 0), cfg({ night: "keep" })).date).toBe("2026-04-30");
    expect(dailyDate(at(2026, 3, 1, 2, 0), cfg({ night: "keep" })).date).toBe("2026-02-28");
    expect(dailyDate(at(2028, 3, 1, 2, 0), cfg({ night: "keep" })).date).toBe("2028-02-29");
  });

  it("names follow the date", () => {
    const d = dailyDate(at(2027, 1, 1, 1, 0), cfg({ night: "keep" })).date;
    expect(dailyName(defaultDaily().pattern, d)).toBe("2026-12-31_Journal");
  });
});

describe("dailyDate: the night question", () => {
  it("an answer decides, the question is gone", () => {
    const now = at(2026, 12, 12, 1, 0);
    expect(dailyDate(now, cfg(), "keep")).toEqual({ date: "2026-12-11", ask: false });
    expect(dailyDate(now, cfg(), "new")).toEqual({ date: "2026-12-12", ask: false });
  });

  it("asks only when yesterday's session exists; else today counts silently", () => {
    const now = at(2026, 12, 12, 1, 0);
    expect(dailyDate(now, cfg(), undefined, true)).toEqual({ date: "2026-12-11", ask: true });
    expect(dailyDate(now, cfg(), undefined, false)).toEqual({ date: "2026-12-12", ask: false });
    // an answer already given is followed either way
    expect(dailyDate(now, cfg(), "keep", false)).toEqual({ date: "2026-12-11", ask: false });
  });

  it("the answer does not matter outside the night or with another night rule", () => {
    expect(dailyDate(at(2026, 12, 12, 9, 0), cfg(), "keep").date).toBe("2026-12-12");
    expect(dailyDate(at(2026, 12, 12, 1, 0), cfg({ night: "keep" }), "new").date).toBe("2026-12-11");
    expect(dailyDate(at(2026, 12, 12, 1, 0), cfg({ night: "new" }), "keep").date).toBe("2026-12-12");
    expect(dailyDate(at(2026, 12, 12, 1, 0), cfg({ night: "keep" }), undefined, false).date).toBe("2026-12-11");
  });

  it("spec example: 01:00 answer new → the 12th; at 06:00 it is the same day, so the same session", () => {
    const pattern = defaultDaily().pattern;
    const night = dailyDate(at(2026, 12, 12, 1, 0), cfg(), "new");
    const morning = dailyDate(at(2026, 12, 12, 6, 0), cfg());
    expect(dailyName(pattern, night.date)).toBe("2026-12-12_Journal");
    expect(dailyName(pattern, morning.date)).toBe("2026-12-12_Journal");
  });

  it("a broken config counts as the standard", () => {
    expect(dailyDate(at(2026, 12, 12, 1, 0), {} as DailyCfg)).toEqual({ date: "2026-12-11", ask: true });
  });
});

describe("nightKey", () => {
  it("is one key per night, so an old answer never matches a new night", () => {
    expect(nightKey("2026-12-12")).toBe(nightKey(at(2026, 12, 12, 3, 0)));
    expect(nightKey("2026-12-12")).not.toBe(nightKey("2026-12-13"));
    expect(nightKey("2026-12-12")).toContain("2026-12-12");
  });
});

describe("findDailySession", () => {
  const main: Project = { id: "m", name: "Journal", hostId: "h", dir: "~/notes", collapsed: false };
  const sub: Project = { id: "s", name: "Sub", hostId: "h", dir: "~/notes", collapsed: false, parentId: "m" };
  const other: Project = { id: "o", name: "Other", hostId: "h", dir: "~/other", collapsed: false };
  const nested: Project = { id: "n", name: "Nested", hostId: "h", dir: "~/notes/deep", collapsed: false };
  const projects = [main, sub, other, nested];
  const name = "2026-12-11_Journal";
  const session = (path: string, over: Partial<SessionInfo> = {}): SessionInfo => ({
    path,
    id: path,
    cwd: "~/notes",
    timestamp: "2026-12-11T08:00:00.000Z",
    title: "",
    name: null,
    ...over,
  });

  it("finds it by its Pi name", () => {
    const list = [session("/a", { name: "something" }), session("/b", { name })];
    expect(findDailySession(list, {}, main, projects, name)?.path).toBe("/b");
  });

  it("finds it by the PiBar name in the meta", () => {
    const list = [session("/a"), session("/b")];
    const metas: Record<string, SessionMeta> = { "h|/b": { name } };
    expect(findDailySession(list, metas, main, projects, name)?.path).toBe("/b");
    expect(findDailySession(list, { "x|/b": { name } }, main, projects, name)).toBeUndefined();
  });

  it("a subproject looks in the folder of its main project", () => {
    expect(findDailySession([session("/a", { name })], {}, sub, projects, name)?.path).toBe("/a");
  });

  it("ignores sessions of other folders and of nested projects", () => {
    const list = [session("/a", { name, cwd: "~/other" }), session("/b", { name, cwd: "~/notes/deep" })];
    expect(findDailySession(list, {}, main, projects, name)).toBeUndefined();
    expect(findDailySession([session("/c", { name, cwd: "~/notes/sub/dir" })], {}, main, projects, name)?.path).toBe(
      "/c",
    );
  });

  it("the newest wins; the order of the list does not matter", () => {
    const old = session("/old", { name, timestamp: "2026-12-11T06:00:00.000Z", modified: 900 });
    const young = session("/young", { name, timestamp: "2026-12-11T09:00:00.000Z", modified: 100 });
    expect(findDailySession([old, young], {}, main, projects, name)?.path).toBe("/young");
    expect(findDailySession([young, old], {}, main, projects, name)?.path).toBe("/young");
    // same creation time: the more recently used one
    const a = session("/a", { name, modified: 5 });
    const b = session("/b", { name, modified: 9 });
    expect(findDailySession([a, b], {}, main, projects, name)?.path).toBe("/b");
    // a Pi name and a PiBar name together
    const c = session("/c", { timestamp: "2026-12-11T10:00:00.000Z" });
    expect(findDailySession([old, c], { "h|/c": { name } }, main, projects, name)?.path).toBe("/c");
  });

  it("nothing found: no session, a different day, an empty name, a project that is gone", () => {
    expect(findDailySession([], {}, main, projects, name)).toBeUndefined();
    expect(findDailySession([session("/a", { name })], {}, main, projects, "2026-12-12_Journal")).toBeUndefined();
    expect(findDailySession([session("/a", { name })], {}, main, projects, "  ")).toBeUndefined();
    const orphan: Project = { ...sub, id: "x", parentId: "gone" };
    expect(findDailySession([session("/a", { name })], {}, orphan, [...projects, orphan], name)).toBeUndefined();
  });

  it("compares the trimmed name exactly (case counts)", () => {
    expect(findDailySession([session("/a", { name: ` ${name} ` })], {}, main, projects, name)?.path).toBe("/a");
    expect(findDailySession([session("/a", { name: name.toLowerCase() })], {}, main, projects, name)).toBeUndefined();
  });
});
