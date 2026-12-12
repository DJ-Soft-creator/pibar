// Tests for barResolve.ts: where a message from the bar goes (day session, new session, remembered session) and
// which settings a day target needs.
import { describe, expect, it } from "vitest";
import type { BarCfg, DailyCfg, Project, QuickTarget, SessionInfo, SessionMeta } from "./api";
import { cleanBar } from "./barTarget";
import { journalDate, planBarTarget, projectNeedingDaily, type PlanInput, type PlanTab } from "./barResolve";
import { defaultDaily } from "./daily";

/** Local time, month 1-12 */
const at = (y: number, mo: number, d: number, h = 0, mi = 0) => new Date(y, mo - 1, d, h, mi, 0);

const main: Project = { id: "m", name: "Notes", hostId: "h", dir: "~/notes", collapsed: false, daily: defaultDaily() };
const sub: Project = { id: "s", name: "Sub", hostId: "h", dir: "~/notes", collapsed: false, parentId: "m" };
const nested: Project = { id: "n", name: "Nested", hostId: "h", dir: "~/notes/deep", collapsed: false };
const other: Project = { id: "o", name: "Other", hostId: "g", dir: "~/other", collapsed: false };
const NAME = "2026-12-11_Journal";

const bar = (over: Partial<BarCfg> = {}): BarCfg => cleanBar({ standard: { mode: "day", projectId: "m" }, ...over });
const bartarget = (extra: Partial<QuickTarget> = {}): QuickTarget => ({
  kind: "bar",
  slot: "standard",
  date: "2026-12-11",
  ...extra,
});
const tab = (over: Partial<PlanTab> = {}): PlanTab => ({
  key: "h|/a.jsonl",
  hostId: "h",
  cwd: "~/notes",
  sessionPath: "/a.jsonl",
  newId: "new-a",
  title: "",
  pendingName: "",
  ...over,
});
const file = (path: string, over: Partial<SessionInfo> = {}): SessionInfo => ({
  path,
  id: path,
  cwd: "~/notes",
  timestamp: "2026-12-11T08:00:00.000Z",
  title: "",
  name: null,
  ...over,
});
const input = (over: Partial<PlanInput> = {}): PlanInput => ({
  target: bartarget(),
  bar: bar(),
  projects: [main, sub, nested, other],
  hosts: [
    { id: "h", defaultDir: "~/work" },
    { id: "g", defaultDir: "" },
  ],
  presetIds: ["fast", "deep"],
  tabs: [],
  metas: {},
  now: at(2026, 12, 11, 14, 0),
  naming: "timestamp",
  ...over,
});
const plan = (over: Partial<PlanInput> = {}) => planBarTarget(input(over));

describe("day target: where the day session is looked for", () => {
  it("asks for the session list only when no tab or placeholder has it", () => {
    expect(plan()).toEqual({ act: "need-sessions", hostId: "h" });
  });

  it("uses an open tab by its title, its waiting name or its PiBar name", () => {
    for (const t of [tab({ title: NAME }), tab({ pendingName: NAME }), tab({ title: "New session" })]) {
      const metas: Record<string, SessionMeta> = t.title === "New session" ? { [t.key]: { name: NAME } } : {};
      expect(plan({ tabs: [t], metas })).toEqual({ act: "use-tab", key: t.key });
    }
  });

  it("an open tab without a file yet is found too, and the most recently opened one wins", () => {
    const pending = tab({ key: "h|new-x", sessionPath: null, newId: "new-x", title: NAME });
    expect(plan({ tabs: [pending] })).toEqual({ act: "use-tab", key: "h|new-x" });
    const older = tab({ key: "h|/old.jsonl", title: NAME });
    expect(plan({ tabs: [older, pending] })).toEqual({ act: "use-tab", key: "h|new-x" });
  });

  it("ignores tabs of other hosts and folders, also the folder of a nested project", () => {
    const tabs = [
      tab({ key: "g|/a", hostId: "g", title: NAME }),
      tab({ key: "h|/b", cwd: "~/elsewhere", title: NAME }),
      tab({ key: "h|/c", cwd: "~/notes/deep", title: NAME }),
      tab({ key: "h|/d", title: "another name" }),
    ];
    expect(plan({ tabs })).toEqual({ act: "need-sessions", hostId: "h" });
    // a folder below the project's folder still belongs to it
    expect(plan({ tabs: [tab({ cwd: "~/notes/sub/dir", title: NAME })] })).toMatchObject({ act: "use-tab" });
  });

  it("opens a placeholder whose tab was closed: no second session for a session without a file", () => {
    const metas: Record<string, SessionMeta> = {
      "h|new-one": { name: NAME, cwd: "~/notes", createdAt: 1000 },
      "h|new-two": { name: NAME, cwd: "~/notes", createdAt: 2000 },
      "h|new-other": { name: "another", cwd: "~/notes", createdAt: 3000 },
      "g|new-gone": { name: NAME, cwd: "~/notes", createdAt: 4000 },
      "h|new-nested": { name: NAME, cwd: "~/notes/deep", createdAt: 5000 },
    };
    expect(plan({ metas })).toEqual({
      act: "open-placeholder",
      hostId: "h",
      pendingId: "new-two",
      cwd: "~/notes",
      title: NAME,
    });
  });

  it("a placeholder with an open tab is the tab's business, an entry without a folder is no placeholder", () => {
    const metas: Record<string, SessionMeta> = {
      "h|new-one": { name: NAME, cwd: "~/notes" },
      "h|new-two": { name: NAME },
    };
    const open = tab({ key: "h|new-one", sessionPath: null, newId: "new-one", title: "New session" });
    expect(plan({ metas, tabs: [open] })).toEqual({ act: "use-tab", key: "h|new-one" });
    expect(plan({ metas: { "h|new-two": metas["h|new-two"]! } })).toEqual({ act: "need-sessions", hostId: "h" });
  });

  it("finds the file session in the host's list: the newest one, by Pi name or PiBar name", () => {
    const sessions = [
      file("/old", { name: NAME, timestamp: "2026-12-11T06:00:00.000Z" }),
      file("/young", { timestamp: "2026-12-11T09:00:00.000Z" }),
      file("/other", { name: "something else" }),
    ];
    const metas = { "h|/young": { name: NAME } };
    expect(plan({ sessions, metas })).toEqual({
      act: "open-file",
      hostId: "h",
      path: "/young",
      cwd: "~/notes",
      title: "",
    });
    expect(plan({ sessions: [sessions[0]!] })).toMatchObject({ act: "open-file", path: "/old", title: NAME });
  });

  it("a file session that is open under another title uses its tab", () => {
    const sessions = [file("/a.jsonl", { name: NAME })];
    expect(plan({ sessions, tabs: [tab({ title: "something" })] })).toEqual({ act: "use-tab", key: "h|/a.jsonl" });
  });

  it("first send of the day: nothing found creates the session in the project folder, named", () => {
    expect(plan({ sessions: [] })).toEqual({ act: "create", hostId: "h", cwd: "~/notes", name: NAME });
  });

  it("the second send finds what the first one created (placeholder, then its tab, then the file)", () => {
    // right after creating: open tab with the name, placeholder entry in the meta
    const created = tab({ key: "h|new-1", sessionPath: null, newId: "new-1", title: NAME });
    const metas: Record<string, SessionMeta> = { "h|new-1": { name: NAME, cwd: "~/notes", createdAt: 5 } };
    expect(plan({ sessions: [], tabs: [created], metas })).toEqual({ act: "use-tab", key: "h|new-1" });
    // tab closed: the placeholder remains
    expect(plan({ sessions: [], metas })).toMatchObject({ act: "open-placeholder", pendingId: "new-1" });
    // saved: the file brings the name, the placeholder entry is gone
    expect(plan({ sessions: [file("/saved", { name: NAME })] })).toMatchObject({ act: "open-file", path: "/saved" });
  });
});

describe("day target: the journal day", () => {
  it("the date of the bar decides the name, also across the night", () => {
    const night = at(2026, 12, 12, 1, 0);
    const p = plan({ now: night, target: bartarget({ date: "2026-12-11" }), sessions: [] });
    expect(p).toMatchObject({ act: "create", name: "2026-12-11_Journal" });
    expect(plan({ now: night, target: bartarget({ date: "2026-12-12" }), sessions: [] })).toMatchObject({
      name: "2026-12-12_Journal",
    });
  });

  it("without a date the main window works it out from the clock and the night answer", () => {
    const d: DailyCfg = defaultDaily();
    expect(journalDate({ kind: "bar" }, d, at(2026, 12, 11, 14, 0))).toBe("2026-12-11");
    expect(journalDate({ kind: "bar" }, d, at(2026, 12, 12, 5, 59))).toBe("2026-12-12"); // ask, unanswered: today
    expect(journalDate({ kind: "bar", night: "keep" }, d, at(2026, 12, 12, 5, 59))).toBe("2026-12-11");
    expect(journalDate({ kind: "bar", night: "new" }, d, at(2026, 12, 12, 5, 59))).toBe("2026-12-12");
    expect(journalDate({ kind: "bar" }, { ...d, night: "keep" }, at(2026, 12, 12, 5, 59))).toBe("2026-12-11");
    expect(journalDate({ kind: "bar" }, d, at(2026, 12, 12, 6, 0))).toBe("2026-12-12");
  });

  it("a date that is no real day is ignored", () => {
    const d = defaultDaily();
    for (const date of ["", "11.12.2026", "2026-13-45", "2026-02-30", "x"]) {
      expect(journalDate({ kind: "bar", date }, d, at(2026, 12, 11, 14, 0))).toBe("2026-12-11");
    }
    expect(journalDate({ kind: "bar", date: "2028-02-29" }, d, at(2026, 12, 11))).toBe("2028-02-29");
  });

  it("the pattern and the night rule come from the main project; a missing daily means the standard", () => {
    const own = { ...main, daily: { pattern: "DD.MM.YYYY Tagebuch", switchAt: "04:00", night: "keep" as const } };
    expect(plan({ projects: [own], sessions: [] })).toMatchObject({ name: "11.12.2026 Tagebuch" });
    const none = { ...main, daily: undefined };
    expect(plan({ projects: [none], sessions: [] })).toMatchObject({ name: NAME });
    expect(plan({ projects: [none], target: bartarget({ date: undefined }), sessions: [] })).toMatchObject({
      name: NAME,
    });
  });
});

describe("day target: projects, subprojects and presets", () => {
  it("a subproject target uses the main project's folder and names, and the new session goes into the subproject", () => {
    const p = plan({ bar: bar({ standard: { mode: "day", projectId: "s" } }), sessions: [] });
    expect(p).toEqual({ act: "create", hostId: "h", cwd: "~/notes", name: NAME, subproject: "s" });
    // the day session of the main project is found for a subproject target too
    const found = plan({
      bar: bar({ standard: { mode: "day", projectId: "s" } }),
      sessions: [file("/a", { name: NAME })],
    });
    expect(found).toMatchObject({ act: "open-file", path: "/a" });
  });

  it("the preset of the target is used for the new session when it still exists", () => {
    const withPreset = (preset: string) => bar({ standard: { mode: "day", projectId: "m", preset } });
    expect(plan({ bar: withPreset("fast"), sessions: [] })).toMatchObject({ act: "create", preset: "fast" });
    const deleted = plan({ bar: withPreset("gone"), sessions: [] });
    expect(deleted).toEqual({ act: "create", hostId: "h", cwd: "~/notes", name: NAME });
  });

  it("a project that is gone gives a reason instead of a crash", () => {
    const gone = bar({ standard: { mode: "day", projectId: "zzz" } });
    expect(plan({ bar: gone })).toEqual({ act: "error", reason: "project-gone" });
    const orphan: Project = { ...sub, id: "x", parentId: "removed" };
    const o = bar({ standard: { mode: "day", projectId: "x" } });
    expect(plan({ bar: o, projects: [main, orphan] })).toEqual({ act: "error", reason: "project-gone" });
  });

  it("a project whose host was removed, or a day target without a project, gives a reason", () => {
    expect(plan({ hosts: [{ id: "g", defaultDir: "" }] })).toEqual({ act: "error", reason: "host-gone" });
    // cleanBar turns "day" without a project into "last"; an unrepaired config still must not crash
    const raw = { ...bar(), standard: { mode: "day" as const } };
    expect(plan({ bar: raw })).toEqual({ act: "error", reason: "day-no-project" });
  });
});

describe("the other modes", () => {
  it("new: a new session in the project folder, named like the new-session dialog names it", () => {
    const b = bar({ standard: { mode: "new", projectId: "m", preset: "deep" } });
    const p = plan({ bar: b, now: new Date(2026, 11, 11, 9, 8, 7) });
    expect(p).toEqual({ act: "create", hostId: "h", cwd: "~/notes", name: "2026-12-11_09-08-07", preset: "deep" });
  });

  it("new in a subproject goes into it; new without a project uses the first host's default folder", () => {
    const sp = plan({ bar: bar({ standard: { mode: "new", projectId: "s" } }) });
    expect(sp).toMatchObject({ act: "create", cwd: "~/notes", subproject: "s" });
    const none = plan({ bar: bar({ standard: { mode: "new" } }) });
    expect(none).toMatchObject({ act: "create", hostId: "h", cwd: "~/work" });
    expect(plan({ bar: bar({ standard: { mode: "new" } }), hosts: [{ id: "g", defaultDir: "" }] })).toMatchObject({
      cwd: "~",
    });
  });

  it("new: a project that is gone or no host at all gives a reason", () => {
    expect(plan({ bar: bar({ standard: { mode: "new", projectId: "zzz" } }) })).toEqual({
      act: "error",
      reason: "project-gone",
    });
    expect(plan({ bar: bar({ standard: { mode: "new" } }), hosts: [] })).toEqual({ act: "error", reason: "no-host" });
  });

  it("last without a known session starts an unnamed new session on the first host; pick must name a session", () => {
    expect(plan({ bar: bar({ standard: { mode: "last" } }) })).toEqual({
      act: "create",
      hostId: "h",
      cwd: "~/work",
      name: "",
    });
    expect(plan({ bar: bar({ standard: { mode: "pick" } }) })).toEqual({ act: "error", reason: "pick" });
  });

  it("the alternative target: used when set, an error when it was switched off meanwhile", () => {
    const b = bar({ alternative: { mode: "new", projectId: "m" } });
    expect(plan({ bar: b, target: bartarget({ slot: "alternative" }) })).toMatchObject({
      act: "create",
      cwd: "~/notes",
    });
    expect(plan({ target: bartarget({ slot: "alternative" }) })).toEqual({ act: "error", reason: "no-alternative" });
  });

  it("kinds the plan does not handle are reported, not guessed", () => {
    expect(plan({ target: { kind: "session", hostId: "h", path: "/a" } })).toEqual({
      act: "error",
      reason: "bad-target",
    });
    expect(plan({ target: { kind: "tab" } })).toEqual({ act: "error", reason: "bad-target" });
  });
});

describe("tab target (the session last used from the bar, maybe without a file yet)", () => {
  const key = "h|new-abc";
  const t = (over: Partial<QuickTarget> = {}): QuickTarget => ({
    kind: "tab",
    key,
    hostId: "h",
    cwd: "~/notes",
    ...over,
  });

  it("uses the open tab", () => {
    const open = tab({ key, sessionPath: null, newId: "new-abc" });
    expect(plan({ target: t(), tabs: [open] })).toEqual({ act: "use-tab", key });
  });

  it("finds the tab after it got its file (the key changed, the stable id did not)", () => {
    const saved = tab({ key: "h|/saved.jsonl", sessionPath: "/saved.jsonl", newId: "new-abc" });
    expect(plan({ target: t(), tabs: [saved] })).toEqual({ act: "use-tab", key: "h|/saved.jsonl" });
    // the same id on another host is another session
    expect(plan({ target: t(), tabs: [{ ...saved, hostId: "g" }] })).toMatchObject({ act: "create" });
  });

  it("reopens the placeholder of a closed tab under its stable id", () => {
    const metas = { [key]: { name: "Ideas", cwd: "~/notes/x", createdAt: 1 } };
    expect(plan({ target: t(), metas })).toEqual({
      act: "open-placeholder",
      hostId: "h",
      pendingId: "new-abc",
      cwd: "~/notes/x",
      title: "Ideas",
    });
  });

  it("a session that is gone starts a new one in its place (with a notice) instead of losing the message", () => {
    expect(plan({ target: t() })).toEqual({
      act: "create",
      hostId: "h",
      cwd: "~/notes",
      name: "",
      notice: "tab-gone",
    });
    // host unknown: the first host
    expect(plan({ target: t({ hostId: "zzz", key: "zzz|new-abc" }) })).toMatchObject({ hostId: "h", cwd: "~/work" });
    expect(plan({ target: t(), hosts: [] })).toEqual({ act: "error", reason: "no-host" });
    expect(plan({ target: { kind: "tab" } })).toEqual({ act: "error", reason: "bad-target" });
  });
});

describe("projectNeedingDaily", () => {
  const bare: Project = { ...main, daily: undefined };
  const projects = [bare, sub, other];

  it("a day target on a project without daily needs it on the main project", () => {
    expect(projectNeedingDaily(projects, { mode: "day", projectId: "m" })).toBe(bare);
    expect(projectNeedingDaily(projects, { mode: "day", projectId: "s" })).toBe(bare);
  });

  it("nothing to do for other modes, unknown or no project, or when daily exists", () => {
    expect(projectNeedingDaily(projects, { mode: "new", projectId: "m" })).toBeUndefined();
    expect(projectNeedingDaily(projects, { mode: "day", projectId: "zzz" })).toBeUndefined();
    expect(projectNeedingDaily(projects, { mode: "day" })).toBeUndefined();
    expect(projectNeedingDaily(projects, null)).toBeUndefined();
    expect(projectNeedingDaily(projects, undefined)).toBeUndefined();
    expect(projectNeedingDaily([main, sub], { mode: "day", projectId: "s" })).toBeUndefined();
  });
});
