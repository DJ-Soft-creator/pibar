// Planning where a message from the bar goes (QuickTarget "bar" and "tab"): which open tab, placeholder or session
// file it uses, or which new session has to be created (folder, name, subproject, preset). Pure logic, tested in
// barResolve.test.ts; the main window collects the facts, asks the host for its session list when the plan says so
// and carries the plan out (src/main/barTargets.ts).
import type { BarCfg, BarTarget, DailyCfg, HostCfg, Project, QuickTarget, SessionInfo, SessionMeta } from "./api";
import { cleanDaily, dailyDate, dailyName, dateKey, findDailySession } from "./daily";
import { isPlaceholder } from "./pendingSessions";
import { projectAt } from "./projects";
import { newSessionName, type SessionNaming } from "./sessionNames";
import { mainOf } from "./subprojects";

/** What the plan needs to know of an open tab of the main window */
export interface PlanTab {
  /** SessionTab.key */
  key: string;
  hostId: string;
  cwd: string;
  /** null = no file yet */
  sessionPath: string | null;
  /** Stable id of a session without a file (SessionTab.newId); stays the same when the session gets its file */
  newId: string;
  title: string;
  /** Name waiting for the session file (SessionTab.pendingName) */
  pendingName: string;
}

export interface PlanInput {
  target: QuickTarget;
  /** ui.bar, repaired (cleanBar) */
  bar: BarCfg;
  projects: Project[];
  hosts: Pick<HostCfg, "id" | "defaultDir">[];
  /** Ids of the model presets that exist */
  presetIds: string[];
  tabs: PlanTab[];
  /** AppConfig.sessionMeta, the placeholders of sessions without a file included */
  metas: Record<string, SessionMeta | undefined>;
  /** The sessions of the host of a day target; undefined = not asked yet (the plan then says "need-sessions") */
  sessions?: SessionInfo[];
  now: Date;
  /** ui.sessionNaming: names a "new" target gives its sessions */
  naming?: SessionNaming;
}

/** Why a target cannot be resolved; the main window turns each into a message for the user */
export type BarError =
  | "no-host" // no host is configured
  | "host-gone" // the host of the project was removed
  | "project-gone" // the project of the target was deleted (or its parent)
  | "day-no-project" // a day target without a project
  | "pick" // mode "pick": the bar must send an explicit session
  | "no-alternative" // the alternative target was switched off
  | "bad-target"; // a kind this plan does not handle

export type BarPlan =
  /** An open tab */
  | { act: "use-tab"; key: string }
  /** A session file that is not open */
  | { act: "open-file"; hostId: string; path: string; cwd: string; title: string }
  /** A session without a file whose tab was closed: opens under its stable id, its meta stays with it */
  | { act: "open-placeholder"; hostId: string; pendingId: string; cwd: string; title: string }
  /** A new session; `name` "" = leave it unnamed. `notice`: the session asked for was gone */
  | {
      act: "create";
      hostId: string;
      cwd: string;
      name: string;
      preset?: string;
      subproject?: string;
      notice?: "tab-gone";
    }
  /** The day session is not among the open tabs and placeholders: ask the host for its sessions, then plan again */
  | { act: "need-sessions"; hostId: string }
  | { act: "error"; reason: BarError };

const fail = (reason: BarError): BarPlan => ({ act: "error", reason });

/** "YYYY-MM-DD" of a real calendar day, else undefined ("2026-13-45" and other shapes are no date) */
function realDate(v: string | undefined): string | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v ?? "");
  if (!m) return undefined;
  return dateKey(new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12)) === v ? v : undefined;
}

/**
 * Journal day of a day target: the date the bar sent. Without a usable one the main window works it out from the
 * clock and the night answer; it never asks (an unanswered night question counts as today).
 */
export function journalDate(target: QuickTarget, daily: DailyCfg, now: Date): string {
  return realDate(target.date) ?? dailyDate(now, daily, target.night, false).date;
}

/** The project of a target with its main project, or the reason it cannot be used */
function projectOf(i: PlanInput, id: string): { project: Project; main: Project } | BarError {
  const project = i.projects.find((p) => p.id === id);
  const main = project ? mainOf(i.projects, project) : undefined;
  if (!project || !main) return "project-gone";
  return i.hosts.some((h) => h.id === main.hostId) ? { project, main } : "host-gone";
}

/** The preset of a target if it still exists (a deleted one means: project → host → settings decide) */
const presetOf = (i: PlanInput, id: string | undefined) => (id && i.presetIds.includes(id) ? id : undefined);

/** A new session in the folder of a project (a subproject: its main project's folder, the session goes into it) */
function createIn(i: PlanInput, cfg: BarTarget, projectId: string, name: string): BarPlan {
  const found = projectOf(i, projectId);
  if (typeof found === "string") return fail(found);
  const { project, main } = found;
  const preset = presetOf(i, cfg.preset);
  return {
    act: "create",
    hostId: main.hostId,
    cwd: main.dir,
    name,
    ...(preset ? { preset } : {}),
    ...(project.parentId ? { subproject: project.id } : {}),
  };
}

/** A new session on the first host, in its default folder */
function createOnDefaultHost(i: PlanInput, name: string, preset?: string): BarPlan {
  const host = i.hosts[0];
  if (!host) return fail("no-host");
  return { act: "create", hostId: host.id, cwd: host.defaultDir || "~", name, ...(preset ? { preset } : {}) };
}

/** Does a working folder of a host belong to this main project (and not to a project nested inside it)? */
function inMain(i: PlanInput, main: Project, hostId: string, cwd: string): boolean {
  return hostId === main.hostId && projectAt(i.projects, hostId, cwd)?.id === main.id;
}

/** The day session: open tab, then placeholder, then the host's session list (the plan asks for it, then plans again) */
function planDay(i: PlanInput, cfg: BarTarget): BarPlan {
  if (!cfg.projectId) return fail("day-no-project");
  const found = projectOf(i, cfg.projectId);
  if (typeof found === "string") return fail(found);
  const { project, main } = found;
  const daily = cleanDaily(main.daily);
  const name = dailyName(daily.pattern, journalDate(i.target, daily, i.now));

  // 1. an open tab with this name in the project's folder (the most recently opened wins)
  const named = (n: string | undefined) => !!n && n.trim() === name;
  const tabs = i.tabs.filter(
    (x) => inMain(i, main, x.hostId, x.cwd) && [x.title, x.pendingName, i.metas[x.key]?.name].some(named),
  );
  const tab = tabs[tabs.length - 1];
  if (tab) return { act: "use-tab", key: tab.key };

  // 2. a session without a file whose tab was closed (it is kept in the meta): the newest one
  const open = new Set(i.tabs.map((x) => x.key));
  const holder = Object.entries(i.metas)
    .filter(
      (e): e is [string, SessionMeta] =>
        !!e[1] &&
        !open.has(e[0]) &&
        isPlaceholder(e[0], e[1]) &&
        e[0].startsWith(`${main.hostId}|`) &&
        named(e[1].name) &&
        inMain(i, main, main.hostId, e[1].cwd ?? ""),
    )
    .sort((a, b) => (b[1].createdAt ?? 0) - (a[1].createdAt ?? 0) || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))[0];
  if (holder) {
    const pendingId = holder[0].slice(main.hostId.length + 1);
    return { act: "open-placeholder", hostId: main.hostId, pendingId, cwd: holder[1].cwd ?? main.dir, title: name };
  }

  // 3. the session files of the host
  if (!i.sessions) return { act: "need-sessions", hostId: main.hostId };
  const file = findDailySession(i.sessions, i.metas, project, i.projects, name);
  if (file) {
    const key = `${main.hostId}|${file.path}`;
    // opened meanwhile under another title (e.g. only the file name is known to the tab)
    if (i.tabs.some((x) => x.key === key)) return { act: "use-tab", key };
    return { act: "open-file", hostId: main.hostId, path: file.path, cwd: file.cwd, title: file.name || file.title };
  }

  // 4. nothing yet: the first message of the day creates it
  return createIn(i, cfg, project.id, name);
}

/** A session without a file, as the bar remembered it ("last" mode): by its key or stable id, else a new one */
function planTab(i: PlanInput): BarPlan {
  const { key, hostId: given } = i.target;
  if (!key) return fail("bad-target");
  const bar = key.indexOf("|");
  const hostId = given ?? (bar > 0 ? key.slice(0, bar) : "");
  const pendingId = bar >= 0 ? key.slice(bar + 1) : "";
  // the stable id outlives the key: a session that got its file meanwhile is still the same open tab
  const tab = i.tabs.find((x) => x.key === key || (!!pendingId && x.hostId === hostId && x.newId === pendingId));
  if (tab) return { act: "use-tab", key: tab.key };
  const meta = i.metas[key];
  if (meta && isPlaceholder(key, meta))
    return {
      act: "open-placeholder",
      hostId,
      pendingId,
      cwd: meta.cwd ?? "~",
      title: meta.name || i.target.title || "",
    };
  // gone (deleted, or saved and closed since): the message must not be lost, so it starts a new session in its place
  const host = i.hosts.find((x) => x.id === hostId) ?? i.hosts[0];
  if (!host) return fail("no-host");
  return {
    act: "create",
    hostId: host.id,
    cwd: (host.id === hostId ? i.target.cwd : undefined) || host.defaultDir || "~",
    name: "",
    notice: "tab-gone",
  };
}

/**
 * Decide what a QuickTarget of kind "bar" (standard or alternative target of ui.bar) or "tab" means. Other kinds
 * (active, session, new) are carried out as before and give "bad-target".
 */
export function planBarTarget(i: PlanInput): BarPlan {
  if (i.target.kind === "tab") return planTab(i);
  if (i.target.kind !== "bar") return fail("bad-target");
  const cfg = i.target.slot === "alternative" ? i.bar.alternative : i.bar.standard;
  if (!cfg) return fail("no-alternative");
  switch (cfg.mode) {
    case "day":
      return planDay(i, cfg);
    case "new": {
      const name = newSessionName(i.naming, "", i.now);
      return cfg.projectId
        ? createIn(i, cfg, cfg.projectId, name)
        : createOnDefaultHost(i, name, presetOf(i, cfg.preset));
    }
    case "pick":
      return fail("pick");
    default:
      // "last" without a known last session: like the bar's "new session" entry, unnamed
      return createOnDefaultHost(i, "");
  }
}

/**
 * The main project that has to get day-session settings so that a "day" target works (and the webapp shows its
 * journal button): the main project of the target's project when it has no `daily` yet. undefined = nothing to do
 * (another mode, no or unknown project, or `daily` exists).
 */
export function projectNeedingDaily(projects: Project[], target: BarTarget | null | undefined): Project | undefined {
  if (!target || target.mode !== "day" || !target.projectId) return undefined;
  const project = projects.find((p) => p.id === target.projectId);
  const main = project ? mainOf(projects, project) : undefined;
  return main && !main.daily ? main : undefined;
}
