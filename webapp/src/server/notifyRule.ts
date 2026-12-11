// The notification rule of the webapp push (spec 2.7): the effective "on"/"off" of a session from its meta and the
// user's projects – the session meta wins, else its project (a subproject inherits over parentId), else nothing is
// chosen (null = the default "had it open" rule of push.ts). The webapp server imports nothing from src/shared, so
// the few pieces it needs (folder prefix like projectAt, inheritance over parentId like resolveProject) are repeated
// here – keep them in step with src/shared/projects.ts and src/shared/subprojects.ts (notifyRule.test.ts tests this
// copy, like slotGate.test.ts does for the parseLimit copy in slotGate.ts).

/** A project as the rule sees it: the fields of a ProjectValue (meta.ts) it needs */
export interface ProjectLike {
  id: string;
  hostId: string;
  dir: string;
  parentId?: string;
  /** Settings the project keeps for itself (Project.own); a subproject inherits the rest from its parents */
  own?: string[];
  notify?: string;
}

/** Deeper chains are cut (a broken file with a cycle cannot hang the server), like MAX_DEPTH in subprojects.ts */
const MAX_DEPTH = 32;

/** A stored project value (Record<string, unknown> of the meta store) cleaned for the rule; null = unusable */
export function toProjectLike(v: unknown): ProjectLike | null {
  if (typeof v !== "object" || v === null) return null;
  const r = v as Record<string, unknown>;
  if (typeof r.id !== "string" || typeof r.hostId !== "string" || typeof r.dir !== "string") return null;
  return {
    id: r.id,
    hostId: r.hostId,
    dir: r.dir,
    parentId: typeof r.parentId === "string" ? r.parentId : undefined,
    own: Array.isArray(r.own) ? r.own.filter((x): x is string => typeof x === "string") : undefined,
    notify: typeof r.notify === "string" ? r.notify : undefined,
  };
}

/** Home folder as "~" (shortPath in src/shared/format.ts), no double or trailing slashes */
function normFolder(p: string): string {
  const s = p.trim().replace(/^\/(Users|home)\/[^/]+/, "~").replace(/^\/root(?=\/|$)/, "~").replace(/\/{2,}/g, "/");
  return s.length > 1 ? s.replace(/\/+$/, "") : s;
}

/** Is `path` the folder `folder` itself or inside it? (inFolder in src/shared/format.ts; "~" takes no folders) */
function inFolder(path: string, folder: string): boolean {
  const p = normFolder(path);
  const f = normFolder(folder);
  if (!p || !f) return false;
  if (p === f) return true;
  return f !== "~" && p.startsWith(`${f}/`);
}

/** Main project of a folder: same host, the folder lies in the project's folder, innermost (longest) wins (projectAt) */
export function projectAt(projects: ProjectLike[], hostId: string, cwd: string): ProjectLike | undefined {
  let best: ProjectLike | undefined;
  for (const p of projects) {
    if (p.parentId || p.hostId !== hostId || !inFolder(cwd, p.dir)) continue;
    if (!best || p.dir.length > best.dir.length) best = p;
  }
  return best;
}

/**
 * The (sub)project a session belongs to (sessionProject in src/shared/subprojects.ts, small copy): the main project
 * – the one the session was moved to (meta.project, as the webapp list reads it) or the folder match – then the
 * subproject its meta names, when that one still lies below the same main project.
 */
export function sessionProject(
  projects: ProjectLike[],
  hostId: string,
  cwd: string,
  meta: Record<string, unknown> | null | undefined,
): ProjectLike | undefined {
  const picked = typeof meta?.project === "string" ? projects.find((p) => p.id === meta.project && p.hostId === hostId) : undefined;
  const main = picked && !picked.parentId ? picked : projectAt(projects, hostId, cwd);
  if (!main) return undefined;
  const sub = typeof meta?.subproject === "string" ? projects.find((p) => p.id === meta.subproject) : undefined;
  // only a subproject below the same main project takes the session (mainOf in src/shared/subprojects.ts)
  if (sub && sub.id !== main.id && !!sub.parentId && sub.hostId === hostId) {
    const top = chainOf(projects, sub)[0];
    if (top && !top.parentId && top.id === main.id) return sub;
  }
  return main;
}

/** Does a (sub)project keep "notify" for itself? A main project always does (ownsSetting in subprojects.ts) */
function ownsNotify(p: ProjectLike): boolean {
  return !p.parentId || (p.own ?? []).includes("notify");
}

/** The chain from the main project down to `p` (projectChain in subprojects.ts); a missing parent or cycle ends it */
function chainOf(projects: ProjectLike[], p: ProjectLike): ProjectLike[] {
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

/** The notify value that applies to a (sub)project: the nearest project up the chain that keeps it (resolveProject) */
export function notifyOf(projects: ProjectLike[], p: ProjectLike): "on" | "off" | undefined {
  const chain = chainOf(projects, p);
  for (let i = chain.length - 1; i >= 0; i--) {
    const q = chain[i];
    if (q && ownsNotify(q)) {
      const v = q.notify;
      return v === "on" || v === "off" ? v : undefined;
    }
  }
  const top = chain[0]?.notify;
  return top === "on" || top === "off" ? top : undefined;
}

/**
 * The notification value that works for a session (spec 2.7, like notifyFor in src/shared/barTarget.ts): its
 * SessionMeta.notify, else its project's (subprojects inherit), else null = no choice made anywhere.
 */
export function notifyRule(
  meta: Record<string, unknown> | null | undefined,
  projects: ProjectLike[],
  hostId: string,
  cwd: string,
): "on" | "off" | null {
  const own = meta?.notify;
  if (own === "on" || own === "off") return own;
  const p = sessionProject(projects, hostId, cwd, meta);
  if (p) {
    const v = notifyOf(projects, p);
    if (v === "on" || v === "off") return v;
  }
  return null;
}