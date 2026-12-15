// Which project a session belongs to: pure logic over the project list (AppConfig.projects). The cards are drawn in
// src/main/projects.ts, the chat view of a session follows its project (SessionTab.viewMode). Only main projects
// match by folder; a subproject takes sessions through their meta (src/shared/subprojects.ts).
// Also the order of the list for desktop and webapp: `order` (synced) sorts the projects, main projects can be filed
// in project folders (`folder`): a folder is one unit of the list, placed where its first project is. Moves renumber
// `order` and return the changed projects (the webapp saves each of them). The same logic arranges the hosts
// (`Placed`, src/shared/listFolders.ts). Tested in projects.test.ts.

import type { Project } from "./api";
import { inFolder } from "./format";

/**
 * Main project a session belongs to: same host and the working folder lies in the project's folder. With overlapping
 * projects the innermost (longest) folder wins. Subprojects share their main project's folder and never match here.
 */
export function projectAt(list: Project[], hostId: string, cwd: string): Project | undefined {
  let best: Project | undefined;
  for (const p of list) {
    if (p.parentId || p.hostId !== hostId || !inFolder(cwd, p.dir)) continue;
    if (!best || p.dir.length > best.dir.length) best = p;
  }
  return best;
}

/** What the order and the folders need to know of an entry (a Project or a HostPlace) */
export interface Placed {
  id: string;
  parentId?: string;
  folder?: string;
  order?: number;
}

/** Folder name of a main project ("" = loose; subprojects never have one) */
export function folderOf(p: Placed): string {
  return p.parentId ? "" : (p.folder ?? "").trim();
}

/** Sort the list in place by `order`; projects without one keep their list order after the arranged ones */
export function sortProjects<T extends Placed>(list: T[]): T[] {
  const at = new Map(list.map((p, i) => [p, i]));
  const key = (p: T) => (typeof p.order === "number" && p.order > 0 ? p.order : 1e9 + (at.get(p) ?? 0));
  return list.sort((a, b) => key(a) - key(b) || (at.get(a) ?? 0) - (at.get(b) ?? 0));
}

/** A unit of the main list: one loose project or a project folder with its projects */
export interface ProjectUnit<T extends Placed = Project> {
  /** "" = a loose project */
  folder: string;
  projects: T[];
}

/** The main projects in display order as units; a folder sits where its first project is */
export function projectUnits<T extends Placed>(list: T[]): ProjectUnit<T>[] {
  const units: ProjectUnit<T>[] = [];
  const byFolder = new Map<string, ProjectUnit<T>>();
  for (const p of sortProjects([...list])) {
    if (p.parentId) continue;
    const f = folderOf(p);
    if (!f) {
      units.push({ folder: "", projects: [p] });
      continue;
    }
    const u = byFolder.get(f);
    if (u) u.projects.push(p);
    else {
      const nu = { folder: f, projects: [p] };
      byFolder.set(f, nu);
      units.push(nu);
    }
  }
  return units;
}

/** Folder names in display order */
export function projectFolders(list: Placed[]): string[] {
  return projectUnits(list)
    .filter((u) => u.folder)
    .map((u) => u.folder);
}

/** Give a sequence its places (steps of 10); returns the projects whose `order` changed */
function number<T extends Placed>(seq: T[]): T[] {
  const changed: T[] = [];
  seq.forEach((p, i) => {
    const o = (i + 1) * 10;
    if (p.order !== o) {
      p.order = o;
      changed.push(p);
    }
  });
  return changed;
}

/** Number the main projects in the order of the units; folder changes count as changed too */
function numberUnits<T extends Placed>(units: ProjectUnit<T>[], touched: T[] = []): T[] {
  const changed = number(units.flatMap((u) => u.projects));
  for (const p of touched) if (!changed.includes(p)) changed.push(p);
  return changed;
}

/** Siblings of a subproject in display order */
function siblings<T extends Placed>(list: T[], p: T): T[] {
  return sortProjects([...list]).filter((x) => (x.parentId ?? "") === (p.parentId ?? ""));
}

/**
 * Move a project before or after another one (drag). Subprojects only among their siblings; a main project dropped
 * on one in another folder moves into that folder. Returns the changed projects (empty = nothing moved).
 */
export function moveProject<T extends Placed>(list: T[], fromId: string, toId: string, after: boolean): T[] {
  const from = list.find((p) => p.id === fromId);
  const to = list.find((p) => p.id === toId);
  if (!from || !to || from === to || (from.parentId ?? "") !== (to.parentId ?? "")) return [];
  if (from.parentId) {
    const seq = siblings(list, from).filter((p) => p !== from);
    seq.splice(seq.indexOf(to) + (after ? 1 : 0), 0, from);
    const changed = number(seq);
    sortProjects(list);
    return changed;
  }
  const touched: T[] = [];
  if (folderOf(from) !== folderOf(to)) {
    from.folder = folderOf(to) || undefined;
    touched.push(from);
  }
  const units = projectUnits(list.filter((p) => p !== from));
  const unit = units.find((u) => u.projects.includes(to));
  if (!unit) return [];
  if (unit.folder) unit.projects.splice(unit.projects.indexOf(to) + (after ? 1 : 0), 0, from);
  else units.splice(units.indexOf(unit) + (after ? 1 : 0), 0, { folder: "", projects: [from] });
  const changed = numberUnits(units, touched);
  sortProjects(list);
  return changed;
}

/**
 * One step up (-1) or down (+1): a subproject among its siblings, a project in a folder inside the folder, a loose
 * project past the next unit (a whole folder). Returns the changed projects.
 */
export function stepProject<T extends Placed>(list: T[], id: string, delta: -1 | 1): T[] {
  const p = list.find((x) => x.id === id);
  if (!p) return [];
  if (p.parentId) {
    const seq = siblings(list, p);
    const i = seq.indexOf(p);
    const j = i + delta;
    if (j < 0 || j >= seq.length) return [];
    [seq[i], seq[j]] = [seq[j]!, seq[i]!];
    const changed = number(seq);
    sortProjects(list);
    return changed;
  }
  const units = projectUnits(list);
  const f = folderOf(p);
  if (f) {
    const u = units.find((x) => x.folder === f)!;
    const i = u.projects.indexOf(p);
    const j = i + delta;
    if (j < 0 || j >= u.projects.length) return [];
    [u.projects[i], u.projects[j]] = [u.projects[j]!, u.projects[i]!];
  } else {
    const i = units.findIndex((x) => x.projects[0] === p && !x.folder);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= units.length) return [];
    [units[i], units[j]] = [units[j]!, units[i]!];
  }
  const changed = numberUnits(units);
  sortProjects(list);
  return changed;
}

/** A whole folder one step up or down among the units. Returns the changed projects */
export function stepFolder<T extends Placed>(list: T[], name: string, delta: -1 | 1): T[] {
  const units = projectUnits(list);
  const i = units.findIndex((u) => u.folder === name);
  const j = i + delta;
  if (i < 0 || j < 0 || j >= units.length) return [];
  [units[i], units[j]] = [units[j]!, units[i]!];
  const changed = numberUnits(units);
  sortProjects(list);
  return changed;
}

/**
 * Move a whole folder before or after another unit (drag): `toFolder` names a folder, otherwise `toProjectId` a loose
 * project (a project inside a folder means its folder). Returns the changed projects.
 */
export function moveFolder<T extends Placed>(
  list: T[],
  name: string,
  to: { folder?: string; projectId?: string },
  after: boolean,
): T[] {
  const units = projectUnits(list);
  const from = units.find((u) => u.folder === name);
  if (!from) return [];
  const rest = units.filter((u) => u !== from);
  const target = rest.find((u) => (to.folder ? u.folder === to.folder : u.projects.some((p) => p.id === to.projectId)));
  if (!target) return [];
  rest.splice(rest.indexOf(target) + (after ? 1 : 0), 0, from);
  const changed = numberUnits(rest);
  sortProjects(list);
  return changed;
}

/**
 * File main projects in a folder ("" = take them out). They go to the end of the folder (a new folder: where the
 * first of them is). Returns the changed projects.
 */
export function fileInFolder<T extends Placed>(list: T[], ids: string[], folder: string): T[] {
  const name = folder.trim();
  const moving = list.filter((p) => ids.includes(p.id) && !p.parentId && folderOf(p) !== name);
  if (!moving.length) return [];
  const units = projectUnits(list);
  const firstAt = units.findIndex((u) => u.projects.some((p) => moving.includes(p)));
  const rest = units
    .map((u) => ({ ...u, projects: u.projects.filter((p) => !moving.includes(p)) }))
    .filter((u) => u.projects.length);
  for (const p of moving) p.folder = name || undefined;
  if (!name) {
    // out of a folder: right after it
    const at = Math.min(firstAt + 1, rest.length);
    rest.splice(at, 0, ...moving.map((p) => ({ folder: "", projects: [p] })));
  } else {
    const target = rest.find((u) => u.folder === name);
    if (target) target.projects.push(...moving);
    else rest.splice(Math.min(Math.max(firstAt, 0), rest.length), 0, { folder: name, projects: moving });
  }
  const changed = numberUnits(rest, moving);
  sortProjects(list);
  return changed;
}

/** Rename a folder (or dissolve it with ""): returns the changed projects */
export function renameFolder<T extends Placed>(list: T[], from: string, to: string): T[] {
  const name = to.trim();
  const changed: T[] = [];
  for (const p of list) {
    if (p.parentId || folderOf(p) !== from) continue;
    p.folder = name || undefined;
    changed.push(p);
  }
  return changed;
}
