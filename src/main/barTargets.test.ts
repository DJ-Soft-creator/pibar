// Tests of the quick bar's targets (spec 2.3): the planning of a `kind: "bar"` message (day, new, last, pick,
// alternative target, the journal day the bar sent, and the refusals that become a toast) and the async
// find-or-create of the day session – its three duty cases: concurrency (two sends make one session), rollback
// (a failing step leaves the previous sessions and settings intact) and error propagation (the caller sees the
// error instead of an empty result).
import { describe, expect, it } from "vitest";
import type { BarCfg, Project, SessionInfo, SessionMeta } from "../shared/api";
import { cleanBar } from "../shared/barTarget";
import { dateKey } from "../shared/daily";
import {
  ensureDailySession,
  planBar,
  runningExclusive,
  runExclusive,
  splitKey,
  type DailyDeps,
  type DailyRequest,
} from "./barTargets";

const HOST = "h1";
const DIR = "~/proj";

/** A main project with day sessions, and a subproject in its folder */
const project = (over: Partial<Project> = {}): Project => ({
  id: "p1",
  name: "PiBar",
  hostId: HOST,
  dir: DIR,
  collapsed: false,
  ...over,
});
const sub = project({ id: "p2", name: "Webapp", parentId: "p1" });
const projects = [project(), sub];

/** A session file of Pi */
const file = (path: string, name: string | null, cwd = DIR): SessionInfo => ({
  path,
  id: path,
  cwd,
  timestamp: "2026-12-11T10:00:00.000Z",
  title: "",
  name,
  modified: 1_800_000_000,
});

/** A promise whose resolution the test controls */
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

describe("planBar", () => {
  it("names the day session of the target's project and takes the journal day of the bar", () => {
    const bar: BarCfg = { ...cleanBar(null), standard: { mode: "day", projectId: "p1" } };
    const plan = planBar({ bar, projects, date: "2026-12-11", now: new Date(2026, 11, 11, 1, 0) });
    expect(plan).toMatchObject({
      action: "day",
      hostId: HOST,
      cwd: DIR,
      name: "2026-12-11_Journal",
      date: "2026-12-11",
    });
  });
  it("works the journal day out of the project's own settings when the bar sent none", () => {
    const day = project({ daily: { pattern: "Journal YYYY-MM-DD", switchAt: "06:00", night: "keep" } });
    const bar: BarCfg = { ...cleanBar(null), standard: { mode: "day", projectId: day.id } };
    // 01:00 with the rule "keep": the message belongs to yesterday
    const plan = planBar({ bar, projects: [day], now: new Date(2026, 11, 12, 1, 0) });
    expect(plan).toMatchObject({ action: "day", name: "Journal 2026-12-11" });
  });
  it("runs a subproject's day session in the folder of its main project", () => {
    const bar: BarCfg = { ...cleanBar(null), standard: { mode: "day", projectId: "p2" } };
    expect(planBar({ bar, projects, date: "2026-12-11" })).toMatchObject({
      action: "day",
      cwd: DIR,
      subproject: "p2",
    });
  });
  it("starts a new session in the project's folder and names it like the new-session dialog", () => {
    const bar: BarCfg = { ...cleanBar(null), standard: { mode: "new", projectId: "p2", preset: "pr1" } };
    const now = new Date(2026, 11, 11, 9, 5, 3);
    expect(planBar({ bar, projects, now, naming: "timestamp" })).toMatchObject({
      action: "new",
      hostId: HOST,
      cwd: DIR,
      title: "2026-12-11_09-05-03",
      preset: "pr1",
      projectId: "p2",
    });
  });
  it("falls back to the first host's folder when a new target has no project", () => {
    const bar: BarCfg = { ...cleanBar(null), standard: { mode: "new" } };
    expect(planBar({ bar, projects, fallback: { hostId: HOST, dir: "~" } })).toMatchObject({ action: "new", cwd: "~" });
  });
  it("uses the session the bar chose for the last and the pick mode", () => {
    const bar = cleanBar(null);
    expect(planBar({ bar, from: { hostId: HOST, path: "/s/1.jsonl", cwd: DIR, title: "Work" } })).toMatchObject({
      action: "session",
      path: "/s/1.jsonl",
    });
    expect(planBar({ bar, from: { key: `${HOST}|new-abc` } })).toMatchObject({ action: "tab", key: `${HOST}|new-abc` });
    // "pick" without a choice: the bar must ask first instead of sending somewhere
    expect(planBar({ bar: { ...bar, standard: { mode: "pick" } }, from: {} })).toMatchObject({
      action: "error",
      code: "noTarget",
    });
  });
  it("keeps the behaviour of 2.0.0 for a last target without a choice", () => {
    const plan = planBar({ bar: null, from: {}, fallback: { hostId: HOST, dir: "~" } });
    expect(plan).toMatchObject({ action: "new", hostId: HOST, cwd: "~" });
  });
  it("reports a target that cannot send instead of falling back to a session", () => {
    const bar = cleanBar(null);
    // the alternative is off → no switch in the bar and nothing to send
    expect(planBar({ bar, slot: "alternative", from: {} })).toMatchObject({ action: "error", code: "noAlternative" });
    expect(planBar({ bar: { ...bar, standard: { mode: "day" } }, projects })).toMatchObject({
      action: "error",
      code: "noProject",
    });
    expect(
      planBar({
        bar: { ...bar, standard: { mode: "day", projectId: "gone" } },
        projects,
      }),
    ).toMatchObject({ action: "error", code: "noProject" });
    expect(
      planBar({
        bar: { ...bar, standard: { mode: "day", projectId: "p1" } },
        projects: [project({ dir: "  " })],
      }),
    ).toMatchObject({ action: "error", code: "noFolder" });
    expect(planBar({ bar: { ...bar, standard: { mode: "last" } }, from: {} })).toMatchObject({
      action: "error",
      code: "noHost",
    });
  });
  it("splits a session key into host, file and placeholder", () => {
    expect(splitKey(`${HOST}|/s/1.jsonl`)).toEqual({ hostId: HOST, path: "/s/1.jsonl", pending: false });
    expect(splitKey(`${HOST}|new-abc`)).toEqual({ hostId: HOST, path: "new-abc", pending: true });
  });
});

describe("ensureDailySession (async: concurrency, rollback, error propagation)", () => {
  /** Stub of the main window's side: sessions, placeholders, open tabs and the create step */
  function stub(
    opts: {
      files?: SessionInfo[];
      metas?: Record<string, SessionMeta>;
      tabs?: { key: string; meta: SessionMeta }[];
    } = {},
  ) {
    const made: DailyRequest[] = [];
    const listed: string[] = [];
    // what the list answer waits for, so two calls really overlap (set by the test with `hold`)
    let wait: (() => Promise<void>) | null = null;
    let failList: Error | null = null;
    let failCreate: Error | null = null;
    const deps: DailyDeps = {
      project: projects[0],
      projects,
      list: async (hostId: string) => {
        listed.push(hostId);
        if (failList) throw failList;
        if (wait) await wait();
        return opts.files ?? [];
      },
      metas: () => ({ ...(opts.metas ?? {}) }),
      tabs: () => opts.tabs ?? [],
      open: async (found) => found,
      create: async (req: DailyRequest) => {
        made.push(req);
        if (failCreate) throw failCreate;
        return { key: `${req.hostId}|new-made`, path: "", name: req.name, pending: true };
      },
    };
    return {
      deps,
      made,
      listed,
      /** Make every list answer only after `wait` resolved */
      hold: (fn: () => Promise<void>) => (wait = fn),
      /** Make a step fail; `null` lets it work again */
      fail: (which: "list" | "create", error: Error | null) => {
        if (which === "list") failList = error;
        else failCreate = error;
      },
    };
  }
  const req = (over: Partial<DailyRequest> = {}): DailyRequest => ({
    hostId: HOST,
    cwd: DIR,
    name: "2026-12-11_Journal",
    ...over,
  });

  it("creates the day session once when two sends run at the same time; the second uses the same one", async () => {
    const s = stub();
    const gate = deferred<void>();
    s.hold(() => gate.promise);
    const first = ensureDailySession(req(), s.deps);
    const second = ensureDailySession(req(), s.deps);
    // both wait for the same list; the key is taken, so nothing else can create meanwhile
    expect(runningExclusive()).toBe(1);
    gate.resolve();
    const [a, b] = await Promise.all([first, second]);
    expect(s.made).toHaveLength(1);
    expect(a).toEqual(b);
    expect(a.key).toBe(`${HOST}|new-made`);
    expect(runningExclusive()).toBe(0);
  });
  it("uses a session that is already open instead of listing anything", async () => {
    const s = stub({ tabs: [{ key: `${HOST}|/s/9.jsonl`, meta: { name: "2026-12-11_Journal" } }] });
    const found = await ensureDailySession(req(), s.deps);
    expect(found).toEqual({
      key: `${HOST}|/s/9.jsonl`,
      path: "/s/9.jsonl",
      name: "2026-12-11_Journal",
      pending: false,
    });
    expect(s.listed).toEqual([]);
    expect(s.made).toEqual([]);
  });
  it("counts a placeholder row that has no file yet", async () => {
    const s = stub({
      metas: { [`${HOST}|new-journal`]: { name: "2026-12-11_Journal", cwd: DIR, createdAt: 5 } },
    });
    const found = await ensureDailySession(req(), s.deps);
    expect(found).toMatchObject({ key: `${HOST}|new-journal`, path: "", pending: true });
    expect(s.made).toEqual([]);
  });
  it("uses the newest session file that answers to the name", async () => {
    const s = stub({
      files: [
        { ...file("/s/old.jsonl", "2026-12-11_Journal"), timestamp: "2026-12-11T08:00:00.000Z" },
        { ...file("/s/new.jsonl", "2026-12-11_Journal"), timestamp: "2026-12-11T18:00:00.000Z" },
      ],
    });
    expect(await ensureDailySession(req(), s.deps)).toMatchObject({ path: "/s/new.jsonl", pending: false });
  });
  it("rollback: a failing create leaves every earlier session and setting intact", async () => {
    const files = [file("/s/keep.jsonl", "Andere Session")];
    const metas = { [`${HOST}|new-journal`]: { name: "Andere Session", cwd: DIR } };
    const s = stub({ files, metas });
    s.fail("create", new Error("Pi could not be started"));
    await expect(ensureDailySession(req(), s.deps)).rejects.toThrow("Pi could not be started");
    // nothing was written: the placeholder is still the one it was, and no session file appeared
    expect(metas[`${HOST}|new-journal`].name).toBe("Andere Session");
    expect(files).toHaveLength(1);
    expect(runningExclusive()).toBe(0);
    // the failed run is not remembered: a later call tries again
    s.fail("create", null);
    expect(await ensureDailySession(req(), s.deps)).toMatchObject({ pending: true });
  });
  it('error propagation: a failing list reaches the caller instead of looking like "not found"', async () => {
    const s = stub();
    s.fail("list", new Error("SSH down"));
    await expect(ensureDailySession(req(), s.deps)).rejects.toThrow("SSH down");
    // no fallback: a session was NOT created just because the list failed
    expect(s.made).toEqual([]);
  });
  it("refuses a request without a name or a folder", () => {
    const s = stub();
    expect(() => ensureDailySession(req({ name: "  " }), s.deps)).toThrow("no name");
    expect(() => ensureDailySession(req({ cwd: "" }), s.deps)).toThrow("has no folder");
  });
});

describe("runExclusive", () => {
  it("runs one job per key and starts a new one after it is over", async () => {
    let runs = 0;
    const gates = [deferred<string>(), deferred<string>(), deferred<string>(), deferred<string>()];
    const job = () => {
      const gate = gates[runs++];
      return gate.promise;
    };
    const a = runExclusive("k", job);
    const b = runExclusive("k", job); // the same key: this caller waits for the first run
    gates[0].resolve("done");
    expect(await a).toBe("done");
    expect(await b).toBe("done");
    expect(runs).toBe(1);
    const c = runExclusive("k", job); // the run is over, so this one starts
    gates[1].resolve("done");
    expect(await c).toBe("done");
    expect(runs).toBe(2);
    // another key is another run
    const x = runExclusive("x", job);
    const y = runExclusive("y", job);
    gates[2].resolve("done");
    gates[3].resolve("done");
    expect(await Promise.all([x, y])).toEqual(["done", "done"]);
    expect(runs).toBe(4);
    expect(runningExclusive()).toBe(0);
  });
  it("passes an error to every caller and frees the key", async () => {
    const job = () => Promise.reject(new Error("boom"));
    const a = runExclusive("e", job);
    const b = runExclusive("e", job);
    await expect(a).rejects.toThrow("boom");
    await expect(b).rejects.toThrow("boom");
    expect(runningExclusive()).toBe(0);
  });
});

describe("the journal day of a plan", () => {
  it("uses today when the bar sent no date", () => {
    const now = new Date(2026, 11, 11, 9, 0);
    const bar: BarCfg = { ...cleanBar(null), standard: { mode: "day", projectId: "p1" } };
    expect(planBar({ bar, projects, now })).toMatchObject({ date: dateKey(now), name: "2026-12-11_Journal" });
  });
});
