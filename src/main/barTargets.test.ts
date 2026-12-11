// Tests for barTargets.ts: the bar target resolution of the main window (spec 2.3) – the day session is found
// (placeholders and files) or planned with name and folder, "new" always plans a new session, a "tab" key must be
// a known placeholder, and the preset chain runs target → project → host → settings.

import { describe, expect, it } from "vitest";
import type { HostCfg, ModelPreset, Project, SessionInfo, SessionMeta } from "../shared/api";
import { barDayPlan, barNewPlan, barTabPlan, type BarPlanBase } from "./barTargets";

const proj = (id: string, dir: string, over: Partial<Project> = {}): Project => ({
  id,
  name: id,
  hostId: "h",
  dir,
  collapsed: false,
  ...over,
});
const host = (over: Partial<HostCfg> = {}): HostCfg =>
  ({ id: "h", defaultDir: "~/def", ...over }) as unknown as HostCfg;
const preset = (id: string): ModelPreset => ({ id, name: id, model: "p/m", thinking: "" });
const file = (path: string, over: Partial<SessionInfo> = {}): SessionInfo => ({
  id: path,
  path,
  cwd: "~/proj",
  timestamp: "2026-12-11T10:00:00Z",
  title: "",
  name: null,
  ...over,
});

const base = (over: Partial<BarPlanBase> = {}): BarPlanBase => ({
  target: { mode: "day", projectId: "p" },
  projects: [proj("p", "~/proj")],
  hosts: [host()],
  presets: [],
  ...over,
});

const noSessions = async () => [] as SessionInfo[];

describe("barDayPlan", () => {
  it("creates the day session in the project folder on the first send", async () => {
    const r = await barDayPlan({
      ...base(),
      metas: {},
      loadSessions: noSessions,
      now: new Date("2026-12-11T10:00:00"),
      date: "2026-12-11",
    });
    expect(r.ok && r.plan).toMatchObject({ hostId: "h", cwd: "~/proj", name: "2026-12-11_Journal", created: true });
  });

  it("reuses a placeholder day session that has no file yet", async () => {
    const metas: Record<string, SessionMeta> = {
      "h|new-abc": { cwd: "~/proj", name: "2026-12-11_Journal", createdAt: 100 },
    };
    const r = await barDayPlan({
      ...base(),
      metas,
      loadSessions: noSessions,
      now: new Date("2026-12-11T10:00:00"),
      date: "2026-12-11",
    });
    expect(r.ok && r.plan).toMatchObject({ key: "h|new-abc", created: false });
  });

  it("reuses the newest session file with the day name", async () => {
    const sessions = [
      file("~/proj/a.jsonl", { name: "2026-12-11_Journal", modified: 10 }),
      file("~/proj/b.jsonl", { name: "2026-12-11_Journal", modified: 20 }),
    ];
    const r = await barDayPlan({
      ...base(),
      metas: {},
      loadSessions: async () => sessions,
      now: new Date("2026-12-11T10:00:00"),
      date: "2026-12-11",
    });
    expect(r.ok && r.plan).toMatchObject({ key: "h|~/proj/b.jsonl", created: false });
  });

  it("computes the journal day from the night answer when the bar sends none", async () => {
    const now = new Date("2026-12-12T01:00:00"); // before the switch time 06:00
    const keep = await barDayPlan({ ...base(), metas: {}, loadSessions: noSessions, now, night: "keep" });
    const fresh = await barDayPlan({ ...base(), metas: {}, loadSessions: noSessions, now, night: "new" });
    expect(keep.ok && keep.plan.name).toBe("2026-12-11_Journal");
    expect(fresh.ok && fresh.plan.name).toBe("2026-12-12_Journal");
    // a broken date from the bar falls back to the computation
    const broken = await barDayPlan({
      ...base(),
      metas: {},
      loadSessions: noSessions,
      now,
      date: "nope",
      night: "new",
    });
    expect(broken.ok && broken.plan.name).toBe("2026-12-12_Journal");
  });

  it("uses a subproject's main folder and starts the session in the subproject", async () => {
    const projects = [proj("p", "~/proj"), proj("sub", "~/proj", { parentId: "p" })];
    const r = await barDayPlan({
      ...base({ target: { mode: "day", projectId: "sub" }, projects }),
      metas: {},
      loadSessions: noSessions,
      now: new Date("2026-12-11T10:00:00"),
      date: "2026-12-11",
    });
    expect(r.ok && r.plan).toMatchObject({ cwd: "~/proj", subproject: "sub", created: true });
  });

  it("fails without a project or with an unknown one", async () => {
    const none = await barDayPlan({
      ...base({ target: { mode: "day" } }),
      metas: {},
      loadSessions: noSessions,
      now: new Date(),
    });
    expect(none).toEqual({ ok: false, fail: "noProject" });
    const gone = await barDayPlan({
      ...base({ target: { mode: "day", projectId: "x" } }),
      metas: {},
      loadSessions: noSessions,
      now: new Date(),
    });
    expect(gone).toEqual({ ok: false, fail: "projectMissing" });
  });

  it("takes the preset from target, project, host or settings in that order", async () => {
    const projects = [proj("p", "~/proj", { preset: "projectPreset" })];
    const hosts = [{ id: "h", defaultDir: "~/def", defaultPreset: "hostPreset" }] as unknown as HostCfg[];
    const presets = [preset("targetPreset"), preset("projectPreset"), preset("hostPreset"), preset("uiPreset")];
    const run = (over: Partial<BarPlanBase>) =>
      barDayPlan({
        ...base({ projects, hosts, presets }),
        ...over,
        metas: {},
        loadSessions: noSessions,
        now: new Date("2026-12-11T10:00:00"),
        date: "2026-12-11",
      });
    const all = await run({ target: { mode: "day", projectId: "p", preset: "targetPreset" }, uiPreset: "uiPreset" });
    expect(all.ok && all.plan.preset).toBe("targetPreset");
    const noTarget = await run({ target: { mode: "day", projectId: "p" }, uiPreset: "uiPreset" });
    expect(noTarget.ok && noTarget.plan.preset).toBe("projectPreset");
    const noProject = await run({
      target: { mode: "day", projectId: "p" },
      projects: [proj("p", "~/proj")],
      hosts,
      uiPreset: "uiPreset",
    });
    expect(noProject.ok && noProject.plan.preset).toBe("hostPreset");
    const noHost = await run({
      target: { mode: "day", projectId: "p" },
      projects: [proj("p", "~/proj")],
      hosts: [],
      presets,
      uiPreset: "uiPreset",
    });
    expect(noHost.ok && noHost.plan.preset).toBe("uiPreset");
  });
});

describe("barNewPlan", () => {
  it("plans a new session in the project folder, named by ui.sessionNaming", () => {
    const r = barNewPlan({ ...base({ target: { mode: "new", projectId: "p" } }), naming: "manual" });
    expect(r.ok && r.plan).toMatchObject({ hostId: "h", cwd: "~/proj", created: true });
    expect(r.ok && r.plan.name).toMatch(/^\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}$/);
  });

  it("uses the first host's default folder without a project", () => {
    const r = barNewPlan(base({ target: { mode: "new" } }));
    expect(r.ok && r.plan).toMatchObject({ hostId: "h", cwd: "~/def", created: true });
  });

  it("fails with an unknown project or without any host", () => {
    expect(barNewPlan(base({ target: { mode: "new", projectId: "x" } }))).toEqual({
      ok: false,
      fail: "projectMissing",
    });
    expect(barNewPlan(base({ target: { mode: "new" }, hosts: [] }))).toEqual({ ok: false, fail: "noHost" });
  });
});

describe("barTabPlan", () => {
  const metas: Record<string, SessionMeta> = {
    "h|new-abc": { cwd: "~/proj", name: "My session", subproject: "sub", createdAt: 1 },
    "h|new-empty": { cwd: "~/proj", createdAt: 2 },
  };

  it("plans the session a placeholder key names", () => {
    const r = barTabPlan("h|new-abc", metas);
    expect(r.ok && r.plan).toMatchObject({
      hostId: "h",
      cwd: "~/proj",
      name: "My session",
      subproject: "sub",
      created: false,
    });
    const bare = barTabPlan("h|new-empty", metas);
    expect(bare.ok && bare.plan.name).toBeUndefined();
  });

  it("refuses keys that are no known placeholder", () => {
    expect(barTabPlan(undefined, metas)).toEqual({ ok: false, fail: "tabUnknown" });
    expect(barTabPlan("h|~/proj/a.jsonl", metas)).toEqual({ ok: false, fail: "tabUnknown" });
    expect(barTabPlan("h|new-unknown", metas)).toEqual({ ok: false, fail: "tabUnknown" });
  });
});
