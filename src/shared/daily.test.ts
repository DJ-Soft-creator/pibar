// Tests for daily.ts: the journal day (switch time, night rule, month/year changes), name patterns, the night
// answer key and finding the day session by Pi name or SessionMeta.name.
import { describe, expect, it } from "vitest";
import type { DailyCfg, Project, SessionInfo, SessionMeta } from "./api";
import { cleanDaily, dailyDate, dailyName, findDailySession, nightKey, ymd } from "./daily";

const cfg = (over: Partial<DailyCfg> = {}): DailyCfg => ({
  pattern: "YYYY-MM-DD_Journal",
  switchAt: "06:00",
  night: "ask",
  ...over,
});
const at = (s: string) => new Date(s);
const proj = (id: string, dir: string, over: Partial<Project> = {}): Project => ({
  id,
  name: id,
  hostId: "h",
  dir,
  collapsed: false,
  ...over,
});
const info = (o: Partial<SessionInfo> & { path: string }): SessionInfo => ({
  id: o.path,
  cwd: "~/p",
  timestamp: "2026-12-10T10:00:00Z",
  title: "",
  name: null,
  ...o,
});

describe("cleanDaily", () => {
  it("fills missing and broken values with the defaults", () => {
    expect(cleanDaily(undefined)).toEqual({ pattern: "YYYY-MM-DD_Journal", switchAt: "06:00", night: "ask" });
    expect(cleanDaily({ pattern: "", switchAt: "abc", night: "nope" as DailyCfg["night"] })).toEqual({
      pattern: "YYYY-MM-DD_Journal",
      switchAt: "06:00",
      night: "ask",
    });
    expect(cleanDaily({ pattern: "  ", switchAt: "25:00", night: "new" })).toEqual({
      pattern: "YYYY-MM-DD_Journal",
      switchAt: "06:00",
      night: "new",
    });
  });
  it("keeps usable values", () => {
    expect(cleanDaily(cfg({ pattern: "TT.YYYY", switchAt: "04:30", night: "keep" }))).toEqual({
      pattern: "TT.YYYY",
      switchAt: "04:30",
      night: "keep",
    });
  });
});

describe("dailyName", () => {
  it("replaces the tokens YYYY, MM, DD", () => {
    expect(dailyName("YYYY-MM-DD_Journal", "2026-12-11")).toBe("2026-12-11_Journal");
    expect(dailyName("Journal DD.MM.YYYY", "2026-01-05")).toBe("Journal 05.01.2026");
  });
  it("empty or broken pattern falls back to the default pattern", () => {
    expect(dailyName("", "2026-12-11")).toBe("2026-12-11_Journal");
    expect(dailyName("   ", "2026-12-11")).toBe("2026-12-11_Journal");
  });
  it("works across month and year changes", () => {
    expect(dailyName("YYYY-MM-DD_Journal", "2026-12-31")).toBe("2026-12-31_Journal");
    expect(dailyName("YYYY-MM-DD_Journal", "2027-01-01")).toBe("2027-01-01_Journal");
  });
});

describe("dailyDate", () => {
  it("from switchAt on: today, no question", () => {
    expect(dailyDate(at("2026-12-11T06:00:00"), cfg())).toEqual({ date: "2026-12-11", ask: false });
    expect(dailyDate(at("2026-12-11T23:59:00"), cfg())).toEqual({ date: "2026-12-11", ask: false });
  });
  it("the boundary: 05:59 is still night, 06:00 is the new day", () => {
    expect(dailyDate(at("2026-12-11T05:59:00"), cfg({ night: "new" }))).toEqual({ date: "2026-12-11", ask: false });
    expect(dailyDate(at("2026-12-11T05:59:00"), cfg({ night: "keep" }))).toEqual({ date: "2026-12-10", ask: false });
    expect(dailyDate(at("2026-12-11T06:00:00"), cfg({ night: "keep" }))).toEqual({ date: "2026-12-11", ask: false });
  });
  it("exactly midnight follows the night rule", () => {
    expect(dailyDate(at("2026-12-11T00:00:00"), cfg({ night: "new" }))).toEqual({ date: "2026-12-11", ask: false });
    expect(dailyDate(at("2026-12-11T00:00:00"), cfg({ night: "keep" }))).toEqual({ date: "2026-12-10", ask: false });
  });
  it("night ask without an answer: ask true, yesterday as the suggestion", () => {
    expect(dailyDate(at("2026-12-11T01:00:00"), cfg())).toEqual({ date: "2026-12-10", ask: true });
  });
  it("night ask with an answer decides like keep/new", () => {
    expect(dailyDate(at("2026-12-11T01:00:00"), cfg(), "new")).toEqual({ date: "2026-12-11", ask: false });
    expect(dailyDate(at("2026-12-11T01:00:00"), cfg(), "keep")).toEqual({ date: "2026-12-10", ask: false });
  });
  it("month and year changes subtract one day", () => {
    expect(dailyDate(at("2026-03-01T02:00:00"), cfg({ night: "keep" }))).toEqual({ date: "2026-02-28", ask: false });
    expect(dailyDate(at("2027-01-01T02:00:00"), cfg({ night: "keep" }))).toEqual({ date: "2026-12-31", ask: false });
  });
  it("a custom switchAt moves the boundary", () => {
    expect(dailyDate(at("2026-12-11T04:30:00"), cfg({ switchAt: "04:30", night: "keep" }))).toEqual({
      date: "2026-12-11",
      ask: false,
    });
    expect(dailyDate(at("2026-12-11T04:29:00"), cfg({ switchAt: "04:30", night: "keep" }))).toEqual({
      date: "2026-12-10",
      ask: false,
    });
  });
});

describe("nightKey", () => {
  it("the answer is stored under the night's date and gone after the switch time", () => {
    const night1 = "2026-12-11";
    const stored: Record<string, "keep" | "new"> = { [nightKey(night1)]: "new" };
    // 01:00 on 2026-12-11: the stored answer is used
    expect(dailyDate(at("2026-12-11T01:00:00"), cfg(), stored[nightKey(night1)])).toEqual({ date: night1, ask: false });
    // the next night (2026-12-12) has its own key: the old answer does not carry over
    expect(stored[nightKey("2026-12-12")]).toBeUndefined();
    expect(dailyDate(at("2026-12-12T01:00:00"), cfg(), stored[nightKey("2026-12-12")])).toEqual({
      date: "2026-12-11",
      ask: true,
    });
  });
});

describe("ask without yesterday's day session", () => {
  const projects = [proj("m", "~/p")];
  const project = projects[0];
  const name = "2026-12-10_Journal";
  it("no session yesterday: the day today applies silently", () => {
    const r = dailyDate(at("2026-12-11T01:00:00"), cfg());
    expect(r).toEqual({ date: "2026-12-10", ask: true });
    // ask only makes sense when yesterday's day session exists; without one, today takes over
    const found = findDailySession([], {}, project, projects, name);
    expect(found).toBeUndefined();
    expect(r.ask && !found ? ymd(at("2026-12-11T01:00:00")) : r.date).toBe("2026-12-11");
  });
  it("yesterday's session exists: keeping it is the choice", () => {
    const sessions = [info({ path: "/y.jsonl", name: name, modified: 1_797_000_000 })];
    const found = findDailySession(sessions, {}, project, projects, name);
    expect(found?.key).toBe("h|/y.jsonl");
  });
});

describe("findDailySession", () => {
  const main = proj("m", "~/p");
  const projects = [main, proj("sub", "~/p", { parentId: "m" })];

  it("finds by the PiBar name (SessionMeta.name), even when the Pi name differs", () => {
    const metas: Record<string, SessionMeta> = { "h|/a.jsonl": { name: "2026-12-11_Journal" } };
    const r = findDailySession(
      [info({ path: "/a.jsonl", name: "Something else" })],
      metas,
      main,
      projects,
      "2026-12-11_Journal",
    );
    expect(r?.key).toBe("h|/a.jsonl");
  });
  it("finds by the Pi name and falls back to the title", () => {
    expect(
      findDailySession(
        [info({ path: "/a.jsonl", name: "2026-12-11_Journal" })],
        {},
        main,
        projects,
        "2026-12-11_Journal",
      )?.key,
    ).toBe("h|/a.jsonl");
    expect(
      findDailySession(
        [info({ path: "/a.jsonl", name: null, title: "2026-12-11_Journal" })],
        {},
        main,
        projects,
        "2026-12-11_Journal",
      )?.key,
    ).toBe("h|/a.jsonl");
  });
  it("a subproject looks in its main project's folder", () => {
    const sub = projects[1];
    const r = findDailySession(
      [info({ path: "/a.jsonl", name: "2026-12-11_Journal" })],
      {},
      sub,
      projects,
      "2026-12-11_Journal",
    );
    expect(r?.key).toBe("h|/a.jsonl");
  });
  it("ignores other folders, other hosts and other names", () => {
    const other = proj("o", "~/other");
    expect(
      findDailySession(
        [info({ path: "/a.jsonl", cwd: "~/other", name: "2026-12-11_Journal" })],
        {},
        main,
        projects,
        "2026-12-11_Journal",
      ),
    ).toBeUndefined();
    expect(
      findDailySession(
        [info({ path: "/a.jsonl", cwd: "~/p", name: "Other" })],
        {},
        main,
        projects,
        "2026-12-11_Journal",
      ),
    ).toBeUndefined();
    const foreign: Record<string, SessionMeta> = { "x|/a.jsonl": { name: "2026-12-11_Journal" } };
    expect(
      findDailySession(
        [info({ path: "/a.jsonl", name: null, title: "" })],
        foreign,
        main,
        projects,
        "2026-12-11_Journal",
      ),
    ).toBeUndefined();
    expect(findDailySession([], {}, other, [other, main], "2026-12-11_Journal")).toBeUndefined();
  });
  it("the newest session wins", () => {
    const sessions = [
      info({ path: "/old.jsonl", name: "2026-12-11_Journal", modified: 100 }),
      info({ path: "/new.jsonl", name: "2026-12-11_Journal", modified: 200 }),
    ];
    expect(findDailySession(sessions, {}, main, projects, "2026-12-11_Journal")?.key).toBe("h|/new.jsonl");
  });
  it("sessions without a file (open tab or placeholder) come first", () => {
    const metas: Record<string, SessionMeta> = {
      "h|new-abc": { cwd: "~/p", createdAt: 50, name: "2026-12-11_Journal" },
      "h|/file.jsonl": { name: "2026-12-11_Journal" },
    };
    const sessions = [info({ path: "/file.jsonl", name: "2026-12-11_Journal", modified: 999 })];
    expect(findDailySession(sessions, metas, main, projects, "2026-12-11_Journal")?.key).toBe("h|new-abc");
  });
  it("undefined when nothing matches", () => {
    expect(
      findDailySession([info({ path: "/a.jsonl", name: "X" })], {}, main, projects, "2026-12-11_Journal"),
    ).toBeUndefined();
  });
});
