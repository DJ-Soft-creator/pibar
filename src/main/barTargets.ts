// Where a message of the quick bar goes (spec 2.3), resolved in the main window: the pure planning of a
// `kind: "bar"` message into one concrete session and the find-or-create flow of a day session, serialised so two
// sends of the same day never make two sessions. The settings side of it is pure logic in
// ../shared/barTargetEdit.ts, the dialog in barTargetSettings.ts.
//
// No DOM and no Tauri here: the main window hands in its session list, its open tabs, its settings and the
// "open a session" step (see quickBridge.ts). A step that fails throws – an empty result is never a fallback.
// Tested in barTargets.test.ts.

import type { BarCfg, BarTarget, Project, SessionInfo, SessionMeta } from "../shared/api";
import { cleanBar } from "../shared/barTarget";
import { cleanDaily, dailyDate, dailyName, dateKey, findDailySession } from "../shared/daily";
import { inFolder } from "../shared/format";
import { t } from "../shared/i18n";
import { isPendingKey } from "../shared/pendingSessions";
import { newSessionName } from "../shared/sessionNames";
import { mainOf } from "../shared/subprojects";

/** Which of the two targets of `ui.bar` sends (spec 2.1) */
export type BarSlot = "standard" | "alternative";

/** Why a target cannot send; quickBridge turns it into a toast (spec 2.3: never silently nowhere) */
export type BarPlanError = "noHost" | "noAlternative" | "noProject" | "noFolder" | "noTarget" | "noName";

/** What a `kind: "bar"` message resolves to */
export type BarPlan =
  /** A session that already has a file */
  | { action: "session"; hostId: string; path: string; cwd: string; title: string; projectId?: string }
  /** A session without a file yet (the "last" mode of the bar): a tab or a placeholder row */
  | { action: "tab"; hostId: string; key: string; projectId?: string }
  /** A new session ("new" mode, or "last"/"pick" without a choice, as in 2.0.0) */
  | {
      action: "new";
      hostId: string;
      cwd: string;
      title: string;
      projectId?: string;
      preset?: string;
      subproject?: string;
    }
  /** The day session of a project ("day" mode): find it or create it */
  | {
      action: "day";
      hostId: string;
      cwd: string;
      name: string;
      /** Journal day as "YYYY-MM-DD" (local); the name is derived from it */
      date: string;
      project: Project;
      subproject?: string;
      preset?: string;
    }
  /** Not sendable */
  | { action: "error"; code: BarPlanError };

/** What the main window knows about the bar's message and about the settings */
export interface BarRequest {
  /** `ui.bar` as stored (missing = the defaults of barTarget.ts) */
  bar?: BarCfg | null;
  /** Which of the two targets sends (default "standard") */
  slot?: BarSlot;
  /** What the bar itself resolved (its target dropdown): a session, a tab key or nothing */
  from?: { hostId?: string; path?: string; cwd?: string; key?: string; title?: string };
  /** Journal day the bar sent ("YYYY-MM-DD"); missing = worked out from the project's day settings */
  date?: string;
  /** Night answer in effect that night ("keep"/"new"); missing = none stored */
  night?: "keep" | "new";
  now?: Date;
  /** All projects (AppConfig.projects) */
  projects?: Project[];
  /** Host and default folder to fall back to (the first host of the settings) */
  fallback?: { hostId?: string; dir?: string };
  /** How the "New session" dialog names a session (ui.sessionNaming), for the "new" mode */
  naming?: "manual" | "timestamp";
}

/** Host, folder and subproject of a project: a subproject runs in the folder of its main project */
function place(projects: Project[], p: Project): { hostId: string; dir: string; subproject?: string } {
  const main = mainOf(projects, p) ?? p;
  return { hostId: main.hostId ?? "", dir: main.dir ?? "", subproject: p.id === main.id ? undefined : p.id };
}

/** "2026-12-11" as the bar may have sent it; anything else is "" */
function dayKey(value: unknown): string {
  const s = typeof value === "string" ? value.trim() : "";
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : "";
}

/** Key of a session ("<hostId>|<path>") split into its parts; a pending key has no file */
export function splitKey(key: string): { hostId: string; path: string; pending: boolean } {
  const i = key.indexOf("|");
  const path = i < 0 ? "" : key.slice(i + 1);
  return { hostId: i < 0 ? "" : key.slice(0, i), path, pending: isPendingKey(key) };
}

/**
 * The target of a `kind: "bar"` message (spec 2.3). Pure: nothing is read or created here, only planned.
 * "day" needs a project with a folder and names the day session after its pattern; "new" takes the project's
 * folder or the first host's default folder; "last"/"pick" use what the bar chose. A target that cannot send
 * returns `error` with a code instead of falling back to some session.
 */
export function planBar(req: BarRequest): BarPlan {
  const bar = cleanBar(req.bar ?? null);
  const slot = req.slot === "alternative" ? "alternative" : "standard";
  const target: BarTarget | undefined = slot === "standard" ? bar.standard : (bar.alternative ?? undefined);
  if (!target) return { action: "error", code: "noAlternative" };
  const projects = req.projects ?? [];
  const now = req.now ?? new Date();
  const hostId = req.from?.hostId || req.fallback?.hostId || "";
  const from = req.from ?? {};

  if (target.mode === "day") {
    const project = projects.find((p) => p.id === target.projectId);
    if (!project) return { action: "error", code: "noProject" };
    const where = place(projects, project);
    if (!where.dir.trim() || !where.hostId) return { action: "error", code: "noFolder" };
    const cfg = cleanDaily(project.daily);
    const date = dayKey(req.date) || dateKey(dailyDate(now, cfg, req.night).date);
    const name = dailyName(cfg.pattern, new Date(`${date}T12:00:00`));
    if (!name.trim()) return { action: "error", code: "noName" };
    return {
      action: "day",
      hostId: where.hostId,
      cwd: where.dir,
      name,
      date,
      project,
      subproject: where.subproject,
      preset: target.preset || undefined,
    };
  }

  if (target.mode === "new") {
    const project = target.projectId ? projects.find((p) => p.id === target.projectId) : undefined;
    if (target.projectId && !project) return { action: "error", code: "noProject" };
    const where = project ? place(projects, project) : { hostId, dir: "" };
    if (!where.hostId) return { action: "error", code: "noHost" };
    return {
      action: "new",
      hostId: where.hostId,
      cwd: where.dir.trim() || from.cwd || req.fallback?.dir || "~",
      title: newSessionName(req.naming ?? "manual", "", now),
      projectId: project?.id,
      preset: target.preset || undefined,
      subproject: where.subproject,
    };
  }

  // "last" and "pick": the bar chose a session – or nothing, and then a new session starts (as in 2.0.0)
  if (from.key) {
    const parts = splitKey(from.key);
    return { action: "tab", hostId: parts.hostId || hostId, key: from.key };
  }
  if (from.path)
    return {
      action: "session",
      hostId: from.hostId || hostId,
      path: from.path,
      cwd: from.cwd || "~",
      title: from.title || "",
    };
  if (target.mode === "pick") return { action: "error", code: "noTarget" };
  if (!hostId) return { action: "error", code: "noHost" };
  return { action: "new", hostId, cwd: from.cwd || req.fallback?.dir || "~", title: t("New session") };
}

/** What a target that cannot send says (the toast of quickBridge, spec 2.3) */
export function planErrorText(code: BarPlanError): string {
  switch (code) {
    case "noHost":
      return t("No host configured");
    case "noAlternative":
      return t("The bar has no alternative target. Choose one in the settings.");
    case "noProject":
      return t("The project of the bar's target no longer exists. Choose one in the settings.");
    case "noFolder":
      return t("The project of the bar's target has no folder. Set one in the project dialog.");
    case "noTarget":
      return t("Choose a session in the bar first.");
    case "noName":
      return t("The day session has no name. Check the pattern in the project dialog.");
  }
}

// ---------- find-or-create of a day session (rule 2b: serialised, a second caller waits for the first) ----------

/** A day session the main window can use: an open tab, a placeholder row or a session file */
export interface DailySession {
  /** Key in AppConfig.sessionMeta: "<hostId>|<path>" or a pending "<hostId>|new-…" */
  key: string;
  /** Session file; "" while the session has no file yet */
  path: string;
  name: string;
  /** Session without a file yet */
  pending: boolean;
}

/** What a day session needs to be found and, when it is missing, created */
export interface DailyRequest {
  hostId: string;
  /** Working folder of the (main) project the day session lives in */
  cwd: string;
  /** Expected name, e.g. "2026-12-11_Journal" */
  name: string;
  /** Subproject a new session of this day starts in */
  subproject?: string;
  /** Preset for a session this call creates (missing = the project's, then the settings) */
  preset?: string;
}

/** The main window's side of the find-or-create flow (quickBridge.ts passes the real one) */
export interface DailyDeps<T = DailySession> {
  /** Pi's session list of a host; a failure must throw, never answer with an empty list */
  list(hostId: string): Promise<SessionInfo[]>;
  /** Session meta of the whole app (own names, folders of the placeholders) */
  metas(): Record<string, SessionMeta>;
  /** (Sub)project the day session belongs to */
  project: Project;
  projects: Project[];
  /** Open sessions of a host: their key and meta (a tab counts before anything else) */
  tabs(hostId: string): { key: string; meta: SessionMeta }[];
  /** Keep the day reserved through opening an existing match, not only through finding it. */
  open(found: DailySession): Promise<T>;
  /** Create the day session in the project's folder and name it */
  create(req: DailyRequest): Promise<T>;
}

/** Runs still going, by key: a second caller of the same find-or-create waits for this one instead of creating */
const running = new Map<string, Promise<unknown>>();

/**
 * Run `job` once per key: while it runs, every further call with the same key waits for its result (dedup), and
 * the next call after it starts a new run. The returned promise is the one `job` returned – an error reaches
 * every caller instead of turning into an empty result.
 */
export function runExclusive<T>(key: string, job: () => Promise<T>): Promise<T> {
  const hit = running.get(key);
  if (hit) return hit as Promise<T>;
  // the key is freed once this run is over, so the next call starts a new one
  let live = true;
  const finish = () => {
    if (live) {
      live = false;
      running.delete(key);
    }
  };
  const out: Promise<T> = job().then(
    (value) => {
      finish();
      return value;
    },
    (error: unknown) => {
      finish();
      throw error;
    },
  );
  running.set(key, out);
  return out;
}

/** How many find-or-create runs are still going (tests only) */
export function runningExclusive(): number {
  return running.size;
}

/** An open tab that already holds the day session: the name it was given decides */
function openTab<T>(req: DailyRequest, deps: DailyDeps<T>): DailySession | null {
  for (const { key, meta } of deps.tabs(req.hostId)) {
    const name = (meta?.name ?? "").trim();
    if (!name || name !== req.name) continue;
    // a placeholder knows its folder and must lie in the project's; a session with a file is its tab already
    if (meta?.cwd && !inFolder(meta.cwd, req.cwd)) continue;
    const parts = splitKey(key);
    return { key, path: parts.pending ? "" : parts.path, name, pending: parts.pending };
  }
  return null;
}

/** Find the day session (tabs, placeholders, session files) or create it */
async function findOrCreate<T>(req: DailyRequest, deps: DailyDeps<T>, name: string): Promise<T> {
  const open = openTab(req, deps);
  if (open) return deps.open(open);
  const listed = await deps.list(req.hostId); // no catch: a failing list must not look like "not found"
  const found = findDailySession(listed, deps.metas(), deps.project, deps.projects, name);
  if (found)
    return deps.open({
      key: found.session.key,
      path: found.session.path,
      name: found.session.name || name,
      pending: found.session.pending,
    });
  return await deps.create(req);
}

/**
 * The day session of `req`, found or created (spec 2.3): the open tabs and the placeholder rows first (a session
 * that has not saved a file yet looks like that), then Pi's session list, and only when nothing matches a new
 * session in the project's folder. The whole flow runs behind one key, so two parallel sends use one session;
 * every step that fails throws to its caller instead of looking like "not found".
 */
export function ensureDailySession<T>(req: DailyRequest, deps: DailyDeps<T>): Promise<T> {
  const name = (req.name ?? "").trim();
  if (!name) throw new Error("ensureDailySession: no name for the day session");
  if (!req.cwd?.trim()) throw new Error(`ensureDailySession: project "${deps.project?.id ?? ""}" has no folder`);
  return runExclusive(`day|${req.hostId}|${req.cwd}|${name}`, () => findOrCreate(req, deps, name));
}
