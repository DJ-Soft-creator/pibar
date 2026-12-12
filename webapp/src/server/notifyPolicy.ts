// Notification setting of a session for web push (package P3): the session's own choice (meta `notify`), then the
// project it lies in (a subproject inherits unless it keeps the setting for itself), else nothing – the old rule of
// push.ts applies. The webapp server imports nothing from src/shared, so the small part of projectAt, projectChain
// and notifyFor it needs is rebuilt here – keep it in step with src/shared/projects.ts, subprojects.ts and
// barTarget.ts (both sides have tests, see webapp/test/notifyPolicy.test.ts).
import type { ProjectValue, SessionMetaValue } from "./meta.js";

export type Notify = "on" | "off";

/** Steps up the chain of a subproject (as MAX_DEPTH in src/shared/subprojects.ts) */
const MAX_DEPTH = 32;

const asNotify = (v: unknown): Notify | undefined => (v === "on" || v === "off" ? v : undefined);

/** Folder for comparing: the home folder as "~", no double or trailing slashes (normFolder of src/shared/format.ts) */
function normFolder(p: string): string {
  const s = p
    .trim()
    .replace(/^\/(Users|home)\/[^/]+/, "~")
    .replace(/^\/root(?=\/|$)/, "~")
    .replace(/\/{2,}/g, "/");
  return s.length > 1 ? s.replace(/\/+$/, "") : s;
}

/** The folder itself or one inside it; the home folder "~" takes no folders inside it (inFolder in format.ts) */
function inFolder(path: string, folder: string): boolean {
  const p = normFolder(path);
  const f = normFolder(folder);
  if (!p || !f) return false;
  return p === f || (f !== "~" && p.startsWith(`${f}/`));
}

/** Main project of a host and folder: the innermost folder wins; subprojects never match by folder */
export function projectAt(list: ProjectValue[], hostId: string, cwd: string): ProjectValue | undefined {
  let best: ProjectValue | undefined;
  for (const p of list) {
    if (p.parentId || p.hostId !== hostId || typeof p.dir !== "string" || !inFolder(cwd, p.dir)) continue;
    if (!best || p.dir.length > (best.dir as string).length) best = p;
  }
  return best;
}

/** The chain from the main project down to `p`; a missing parent or a cycle ends it */
function chainOf(list: ProjectValue[], p: ProjectValue): ProjectValue[] {
  const chain = [p];
  const seen = new Set([p.id]);
  let cur = p;
  while (typeof cur.parentId === "string" && cur.parentId && chain.length < MAX_DEPTH) {
    const parent = list.find((x) => x.id === cur.parentId);
    if (!parent || seen.has(parent.id)) break;
    chain.unshift(parent);
    seen.add(parent.id);
    cur = parent;
  }
  return chain;
}

/** Does the project keep "notify" for itself? A main project always does */
function owns(p: ProjectValue): boolean {
  return !p.parentId || (Array.isArray(p.own) && p.own.includes("notify"));
}

/** The (sub)project of a session: main project by folder, then the subproject its meta names (below the same main) */
export function sessionProjectOf(
  list: ProjectValue[],
  hostId: string,
  cwd: string,
  meta?: SessionMetaValue | null,
): ProjectValue | undefined {
  const main = projectAt(list, hostId, cwd);
  if (!main) return undefined;
  const id = typeof meta?.subproject === "string" ? meta.subproject : "";
  const sub = id ? list.find((x) => x.id === id) : undefined;
  return sub && sub.id !== main.id && chainOf(list, sub)[0]?.id === main.id ? sub : main;
}

/** Notification setting of a project, inherited down the chain; undefined = none */
export function projectNotify(list: ProjectValue[], p: ProjectValue): Notify | undefined {
  const chain = chainOf(list, p);
  for (let i = chain.length - 1; i >= 0; i--) {
    const q = chain[i];
    if (q && owns(q)) return asNotify(q.notify);
  }
  return asNotify(chain[0]?.notify);
}

/**
 * "on", "off" or undefined (nothing set: the old rule) for a session: its own meta, then its project's. `list` are
 * the live projects of the user.
 */
export function notifyOf(
  list: ProjectValue[],
  hostId: string,
  cwd: string,
  meta?: SessionMetaValue | null,
): Notify | undefined {
  const own = asNotify(meta?.notify);
  if (own) return own;
  const project = sessionProjectOf(list, hostId, cwd, meta);
  return project ? projectNotify(list, project) : undefined;
}
