// Which notification counts for a settled session on the server (spec 2.7, JOURNAL_BAR_TASKS): the session's own
// `notify`, else the project's – the project the session lies in (the folder prefix like projectAt in
// src/shared/projects.ts, "move to project" via meta.project, the subproject via meta.subproject) with the setting
// inherited over `parentId` like resolveProject in src/shared/subprojects.ts – else nothing is set (null = today's
// "was open on the phone" rule in push.ts).
//
// The webapp server imports nothing from src/shared, so the few pure helpers it needs (folder matching, the own/
// inherited chain) exist here and in src/shared – keep the two in step (both have tests, like slotGate.ts).
// Pure logic without I/O; tested in test/notifyRule.test.ts.

/** Notification of a session or a project: "on" = also unseen, "off" = never; unset = as before */
export type NotifySetting = "on" | "off";

/** A project as the user's meta store holds it (meta.ts ProjectValue); `notify` travels as an unknown field */
export interface NotifyProject {
  id: string;
  hostId?: string;
  dir?: string;
  parentId?: string;
  /** settings a subproject keeps for itself (Project.own); "notify" among them = not inherited */
  own?: unknown;
  notify?: unknown;
}

/** What of a session entry decides its project and notification (meta.ts SessionMetaValue) */
export interface NotifyMeta {
  notify?: unknown;
  /** "Move to project" in the webapp list (same host as the session) */
  project?: unknown;
  /** the subproject the session lies in, below its main project */
  subproject?: unknown;
}

/** Deeper chains are cut (a broken store with a cycle cannot hang the push) */
const MAX_DEPTH = 32;

/** Stored notification value; anything else is "not set" */
export function notifySetting(v: unknown): NotifySetting | undefined {
  return v === "on" || v === "off" ? v : undefined;
}

/** Folder for comparing paths: home as "~" (like shortPath in src/shared/format.ts), slashes tidied */
export function normFolder(p: string): string {
  const s = p.trim().replace(/^\/(Users|home)\/[^/]+/, "~").replace(/^\/root(?=\/|$)/, "~").replace(/\/{2,}/g, "/");
  return s.length > 1 ? s.replace(/\/+$/, "") : s;
}

/** Is `path` the folder `folder` itself or inside it? ("~" stands for the home folder, like src/shared/format.ts) */
export function inFolder(path: string, folder: string): boolean {
  const p = normFolder(path);
  const f = normFolder(folder);
  if (!p || !f) return false;
  if (p === f) return true;
  return f !== "~" && p.startsWith(`${f}/`);
}

/** Main project of `p` by folder: same host, the innermost (longest) folder wins – like projectAt; subprojects never match */
export function projectAt(projects: NotifyProject[], hostId: string, cwd: string): NotifyProject | undefined {
  let best: NotifyProject | undefined;
  for (const p of projects) {
    if (p.parentId || p.hostId !== hostId || typeof p.dir !== "string" || !inFolder(cwd, p.dir)) continue;
    if (!best || (p.dir?.length ?? 0) > (best.dir?.length ?? 0)) best = p;
  }
  return best;
}

/** The chain from the main project down to `p`; a missing parent or a cycle ends it (MAX_DEPTH protects too) */
function chainOf(projects: NotifyProject[], p: NotifyProject): NotifyProject[] {
  const chain = [p];
  const seen = new Set([p.id]);
  let cur = p;
  while (cur.parentId && chain.length < MAX_DEPTH) {
    const parent = projects.find((x) => x.id === cur.parentId);
    if (!parent || seen.has(parent.id)) break;
    chain.unshift(parent);
    seen.add(parent.id);
    cur = parent;
  }
  return chain;
}

/**
 * The project that carries the "notify" setting of `p`: the nearest project up the chain that keeps it for itself
 * (a subproject only with "notify" in its `own`, a main project always does) – like resolveProject in
 * src/shared/subprojects.ts.
 */
export function notifyOwnerOf(projects: NotifyProject[], p: NotifyProject): NotifyProject | undefined {
  const chain = chainOf(projects, p);
  const keeps = (x: NotifyProject) => !x.parentId || (Array.isArray(x.own) && x.own.includes("notify"));
  for (let i = chain.length - 1; i >= 0; i--) if (keeps(chain[i]!)) return chain[i];
  // like resolveProject in src/shared/subprojects.ts: a chain cut before a main project still ends at its top
  return chain[0];
}

/** The (sub)project a session lies in: meta.project (same host), else the folder prefix, then meta.subproject below it */
export function sessionProject(projects: NotifyProject[], meta: NotifyMeta | undefined, hostId: string, cwd: string): NotifyProject | undefined {
  const byId = (v: unknown) => (typeof v === "string" && v ? projects.find((x) => x.id === v) : undefined);
  let main = byId(meta?.project);
  // "move to project" only counts for the session's own host
  if (main && main.hostId !== hostId) main = undefined;
  if (!main) main = projectAt(projects, hostId, cwd);
  const sub = byId(meta?.subproject);
  // the subproject must lie below the same main project (a chain cut at a missing parent does not)
  if (sub && main && sub.id !== main.id) {
    const top = chainOf(projects, sub)[0];
    if (top && !top.parentId && top.id === main.id) return sub;
  }
  return main;
}

/**
 * The notification setting that counts for a settled session (spec 2.7): its own `notify`, else the project's –
 * inherited over `parentId` unless the subproject keeps its own – else `fallback`. null = nothing is set and
 * today's rule applies.
 */
export function notifyFor(
  meta: NotifyMeta | undefined,
  projects: NotifyProject[],
  hostId: string,
  cwd: string,
  fallback: NotifySetting | null = null,
): NotifySetting | null {
  const own = notifySetting(meta?.notify);
  if (own) return own;
  const p = sessionProject(projects, meta, hostId, cwd);
  if (!p) return fallback;
  return notifySetting(notifyOwnerOf(projects, p)?.notify) ?? fallback;
}