// Resolving the quick bar's targets in the main window (spec 2.3): the bar sends its standard or alternative
// target plus the journal day; here the session it belongs to is found, or its name and folder are determined –
// the main window knows open tabs, placeholders (src/shared/pendingSessions.ts) and the session lists. The
// planning is pure and tested in barTargets.test.ts; opening tabs, naming and the quick-sent event stay in
// quickBridge.ts.

import type { BarTarget, HostCfg, ModelPreset, Project, SessionInfo, SessionMeta } from "../shared/api";
import { cleanDaily, dailyDate, dailyName, findDailySession } from "../shared/daily";
import { isPendingKey } from "../shared/pendingSessions";
import { presetForNewSession } from "../shared/presets";
import { newSessionName, type SessionNaming } from "../shared/sessionNames";
import { mainOf, resolveProject } from "../shared/subprojects";

/** Why a bar send could not be resolved; quickBridge.ts turns it into a readable toast */
export type BarFail = "noProject" | "projectMissing" | "noHost" | "tabUnknown" | "pickTarget";

/** Where a bar send goes, decided before anything is opened */
export interface BarPlan {
  hostId: string;
  /** Working folder: the folder of the target project's main project (a subproject shares it) */
  cwd: string;
  /** Existing session: its settings key "<hostId>|<path>", or "<hostId>|new-…" when it has no file yet */
  key?: string;
  /** Name of the session to create (the day session name or the ui.sessionNaming name) */
  name?: string;
  /** Subproject the created session starts in (the target is a subproject) */
  subproject?: string;
  /** Preset id a created session starts with (target → project → host → settings); existing sessions keep theirs */
  preset?: string;
  /** true = this send creates the session (first send of the day or "new" mode) */
  created: boolean;
}

export type BarPlanResult = { ok: true; plan: BarPlan } | { ok: false; fail: BarFail };

/** What every bar plan needs: the target, the projects and presets, the hosts and the settings' default preset */
export interface BarPlanBase {
  target: BarTarget;
  projects: Project[];
  hosts: HostCfg[];
  presets: ModelPreset[];
  uiPreset?: string;
}

/** The target project (a subproject too); undefined = no or unknown projectId */
function projectOfTarget(base: BarPlanBase): Project | undefined {
  return base.target.projectId ? base.projects.find((p) => p.id === base.target.projectId) : undefined;
}

/** Preset chain of a target: the target's own preset, then the (resolved) project's, the host's, the settings' */
function presetIdOf(base: BarPlanBase, project: Project | undefined, host: HostCfg | undefined): string | undefined {
  const resolved = project ? resolveProject(base.projects, project) : undefined;
  return presetForNewSession(base.presets, base.target.preset, resolved?.preset, host?.defaultPreset, base.uiPreset)
    ?.id;
}

/** "YYYY-MM-DD"? (the bar computed the journal day; a broken value falls back to computing it) */
function validDate(s: string | undefined): s is string {
  return !!s && /^\d{4}-\d{2}-\d{2}$/.test(s);
}

/**
 * Day mode (spec 2.3): find the day session of the journal day – open tabs and placeholders first, then the
 * session files via loadSessions – else plan its creation in the project folder. The journal day: the bar's
 * date when it is a valid "YYYY-MM-DD", else dailyDate(now, daily settings, night answer). The day settings are
 * the target's own `daily`; a subproject without one follows the main project's (day sessions live in that folder).
 */
export async function barDayPlan(
  base: BarPlanBase & {
    metas: Record<string, SessionMeta>;
    /** The session files of a host; the caller loads them (api.listSessions) and answers [] when the host is offline */
    loadSessions: (hostId: string) => Promise<SessionInfo[]>;
    now: Date;
    date?: string;
    night?: "keep" | "new";
  },
): Promise<BarPlanResult> {
  if (!base.target.projectId) return { ok: false, fail: "noProject" };
  const project = projectOfTarget(base);
  if (!project) return { ok: false, fail: "projectMissing" };
  const main = mainOf(base.projects, project) ?? project;
  const daily = cleanDaily(project.daily ?? main.daily);
  const date = validDate(base.date) ? base.date : dailyDate(base.now, daily, base.night).date;
  const name = dailyName(daily.pattern, date);
  const subproject = project.parentId ? project.id : undefined;
  const preset = presetIdOf(
    base,
    project,
    base.hosts.find((x) => x.id === main.hostId),
  );
  const found = findDailySession(await base.loadSessions(main.hostId), base.metas, project, base.projects, name);
  if (found)
    return { ok: true, plan: { hostId: main.hostId, cwd: main.dir, key: found.key, name, subproject, created: false } };
  return { ok: true, plan: { hostId: main.hostId, cwd: main.dir, name, subproject, preset, created: true } };
}

/**
 * "new" mode (spec 2.3): every send creates a new session – in the target project's folder (a subproject too) or,
 * without a project, in the first host's default folder. The name follows ui.sessionNaming (manual with an empty
 * typed name = date and time).
 */
export function barNewPlan(base: BarPlanBase & { naming?: SessionNaming }): BarPlanResult {
  const name = newSessionName(base.naming, "");
  const project = projectOfTarget(base);
  if (base.target.projectId && !project) return { ok: false, fail: "projectMissing" };
  const hostOf = (id: string) => base.hosts.find((x) => x.id === id);
  if (!project) {
    const host = base.hosts[0];
    if (!host) return { ok: false, fail: "noHost" };
    return {
      ok: true,
      plan: {
        hostId: host.id,
        cwd: host.defaultDir || "~",
        name,
        preset: presetIdOf(base, undefined, host),
        created: true,
      },
    };
  }
  const main = mainOf(base.projects, project) ?? project;
  return {
    ok: true,
    plan: {
      hostId: main.hostId,
      cwd: main.dir,
      name,
      subproject: project.parentId ? project.id : undefined,
      preset: presetIdOf(base, project, hostOf(main.hostId)),
      created: true,
    },
  };
}

/**
 * A session without a file yet (kind "tab", mode "last"): its settings key "<hostId>|new-…" must be a placeholder
 * (meta with cwd) – then the tab takes over key, name, subproject and folder; else the session is gone.
 */
export function barTabPlan(key: string | undefined, metas: Record<string, SessionMeta>): BarPlanResult {
  if (!key || !isPendingKey(key)) return { ok: false, fail: "tabUnknown" };
  const meta = metas[key];
  if (!meta?.cwd) return { ok: false, fail: "tabUnknown" };
  const i = key.indexOf("|");
  return {
    ok: true,
    plan: {
      hostId: key.slice(0, i),
      cwd: meta.cwd,
      name: meta.name?.trim() || undefined,
      subproject: meta.subproject,
      created: false,
    },
  };
}
