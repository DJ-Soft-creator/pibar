// Subprojects: drawers inside a project, as deep as needed, named with dots like "PiBar.Webapp.Login" or "1.1.1". A
// subproject has the host and folder of its main project; a session goes into one through its meta
// (SessionMeta.subproject), else it stays in the main project. Each setting comes from the parent unless the
// subproject keeps its own (Project.own); the specification of the parents comes first unless "spec" is its own.
// Pure logic for desktop and webapp; tested in subprojects.test.ts.

import type { Project, SessionMeta } from "./api";
import { projectAt } from "./projects";

/** Settings a subproject inherits or keeps for itself. "daily" is deliberately not one of them: a day session lies
 * in the folder of the main project, so only the main project has journal settings. */
export type ProjectSetting = "preset" | "view" | "contextMode" | "systemPrompt" | "spec" | "colors" | "notify";

export const PROJECT_SETTINGS: ProjectSetting[] = [
  "preset",
  "view",
  "contextMode",
  "systemPrompt",
  "spec",
  "colors",
  "notify",
];

/** One project specification of a chain, with the dotted name of its project */
export interface SpecPart {
  name: string;
  spec: string;
}

/** A project with the settings that apply to it: inherited ones filled in, the dotted name, all specifications */
export type ResolvedProject = Project & { specs: SpecPart[] };

/** Deeper chains are cut (and a broken file with a cycle cannot hang the UI) */
const MAX_DEPTH = 32;

/** Separator of the levels in a subproject's name */
export const LEVEL_SEPARATOR = ".";

/** Is this a main project (no parent)? */
export function isMainProject(p: Pick<Project, "parentId">): boolean {
  return !p.parentId;
}

/** The chain from the main project down to `p`; a missing parent or a cycle ends it (then [0] is no main project) */
export function projectChain(list: Project[], p: Project): Project[] {
  const chain = [p];
  const seen = new Set([p.id]);
  let cur = p;
  while (cur.parentId && chain.length < MAX_DEPTH) {
    const parent = list.find((x) => x.id === cur.parentId);
    if (!parent || seen.has(parent.id)) break;
    chain.unshift(parent);
    seen.add(parent.id);
    cur = parent;
  }
  return chain;
}

/** Main project of `p` (itself for a main project); undefined when the chain is broken */
export function mainOf(list: Project[], p: Project): Project | undefined {
  const top = projectChain(list, p)[0];
  return isMainProject(top) ? top : undefined;
}

/** Dotted name of a (sub)project: "PiBar.Webapp.Login" */
export function pathName(list: Project[], p: Project): string {
  return projectChain(list, p)
    .map((x) => x.name)
    .join(LEVEL_SEPARATOR);
}

/** Direct subprojects of a project, in the order of the list */
export function childrenOf(list: Project[], id: string): Project[] {
  return list.filter((x) => x.parentId === id && x.id !== id);
}

/** All subprojects below a project, depth first in list order, with their depth (1 = direct child) */
export function descendants(list: Project[], id: string): { project: Project; depth: number }[] {
  const out: { project: Project; depth: number }[] = [];
  const seen = new Set([id]);
  const walk = (pid: string, depth: number) => {
    if (depth > MAX_DEPTH) return;
    for (const c of childrenOf(list, pid)) {
      if (seen.has(c.id)) continue;
      seen.add(c.id);
      out.push({ project: c, depth });
      walk(c.id, depth + 1);
    }
  };
  walk(id, 1);
  return out;
}

/** Does `p` keep this setting for itself? A main project always does */
export function ownsSetting(p: Pick<Project, "parentId" | "own">, s: ProjectSetting): boolean {
  return isMainProject(p) || (p.own ?? []).includes(s);
}

/**
 * The settings that apply to a (sub)project: each one from the nearest project up the chain that keeps its own, the
 * dotted name, and the specifications in the order Pi gets them (the parents' first while "spec" is inherited).
 */
export function resolveProject(list: Project[], p: Project): ResolvedProject {
  const chain = projectChain(list, p);
  const names = chain.map((_, i) =>
    chain
      .slice(0, i + 1)
      .map((x) => x.name)
      .join(LEVEL_SEPARATOR),
  );
  const owner = (s: ProjectSetting): Project => {
    for (let i = chain.length - 1; i >= 0; i--) if (ownsSetting(chain[i], s)) return chain[i];
    return chain[0];
  };
  const specsUpTo = (i: number): SpecPart[] => {
    if (i < 0) return [];
    const q = chain[i];
    const own = q.spec?.trim() ? [{ name: names[i], spec: q.spec.trim() }] : [];
    return i > 0 && !ownsSetting(q, "spec") ? [...specsUpTo(i - 1), ...own] : own;
  };
  const prompt = owner("systemPrompt");
  return {
    ...p,
    name: names[names.length - 1],
    preset: owner("preset").preset,
    view: owner("view").view,
    contextMode: owner("contextMode").contextMode,
    systemPrompt: prompt.systemPrompt,
    customPrompt: prompt.customPrompt,
    colorLabels: owner("colors").colorLabels,
    notify: owner("notify").notify,
    specs: specsUpTo(chain.length - 1),
  };
}

/**
 * The (sub)project a session belongs to: the main project by host and folder (projectAt), then the subproject its
 * meta names – if that one still lies below the same main project
 */
export function sessionProject(
  list: Project[],
  hostId: string,
  cwd: string,
  meta?: Pick<SessionMeta, "subproject">,
): Project | undefined {
  const main = projectAt(list, hostId, cwd);
  if (!main) return undefined;
  const sub = meta?.subproject ? list.find((x) => x.id === meta.subproject) : undefined;
  return sub && sub.id !== main.id && mainOf(list, sub)?.id === main.id ? sub : main;
}

/**
 * Delete a project: its subprojects go with a main project; deleting a subproject moves its subprojects one level up.
 * Returns the new list and the ids that are gone (sessions in a subproject that is gone fall back to its parent).
 */
export function removeProject(list: Project[], id: string): { list: Project[]; removed: string[]; parentId?: string } {
  const p = list.find((x) => x.id === id);
  if (!p) return { list, removed: [] };
  if (isMainProject(p)) {
    const removed = [id, ...descendants(list, id).map((d) => d.project.id)];
    return { list: list.filter((x) => !removed.includes(x.id)), removed };
  }
  const now = Date.now();
  const next = list
    .filter((x) => x.id !== id)
    .map((x) => (x.parentId === id ? { ...x, parentId: p.parentId, updatedAt: now } : x));
  return { list: next, removed: [id], parentId: p.parentId };
}
