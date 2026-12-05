// Subprojects in the desktop: which (sub)project a session is in (its meta, a subagent session follows its parent),
// the settings that apply to it (resolveProject), the colour names there, moving sessions into a subproject (session
// menu, dropping on a project heading) and deleting a (sub)project. Pure logic: src/shared/subprojects.ts.
import type { Project } from "../shared/api";
import { toast } from "../shared/dom";
import { t } from "../shared/i18n";
import { mergedColorLabels } from "../shared/sessionColors";
import {
  descendants,
  mainOf,
  pathName,
  removeProject,
  resolveProject,
  sessionProject,
  type ResolvedProject,
} from "../shared/subprojects";
import type { MenuEntry } from "./menu";
import { setMetaMany } from "./sessionGroups";
import { renderHosts } from "./sessions";
import { saveConfig, state } from "./state";

/** Steps up the chain of parent sessions (a subagent of a subagent …) */
const MAX_PARENTS = 8;

function allProjects(): Project[] {
  return (state.config.projects ??= []);
}

/** Key of the top session of a family: a subagent session goes where its parent goes */
export function familyRoot(key: string): string {
  const all = state.config.sessionMeta ?? {};
  let k = key;
  for (let i = 0; i < MAX_PARENTS; i++) {
    const parent = all[k]?.parentKey;
    if (!parent || parent === k) break;
    k = parent;
  }
  return k;
}

/** Subproject id saved for a session (or its family); "" = the main project */
export function subprojectOfKey(key: string): string {
  return state.config.sessionMeta?.[familyRoot(key)]?.subproject ?? "";
}

/** The (sub)project a session lies in: main project by folder, subproject by its meta */
export function projectForSession(hostId: string, cwd: string, key?: string): Project | undefined {
  return sessionProject(allProjects(), hostId, cwd, { subproject: key ? subprojectOfKey(key) : "" });
}

/** Settings that apply to a session's (sub)project; undefined = the session is in no project */
export function resolvedForSession(hostId: string, cwd: string, key?: string): ResolvedProject | undefined {
  const p = projectForSession(hostId, cwd, key);
  return p ? resolveProject(allProjects(), p) : undefined;
}

/** Resolved settings of a project by id (new session in a subproject); undefined = unknown id */
export function resolvedById(id: string | undefined): ResolvedProject | undefined {
  const p = id ? allProjects().find((x) => x.id === id) : undefined;
  return p ? resolveProject(allProjects(), p) : undefined;
}

/** Colour names in the project of a session: the project's over those of the settings */
export function colorLabelsFor(hostId: string, cwd: string, key?: string): Record<string, string> {
  return mergedColorLabels(state.config.ui.sessionColorLabels, resolvedForSession(hostId, cwd, key)?.colorLabels);
}

/** Host and working folder of a session key: open tab, else the host's session list */
function placeOf(key: string): { hostId: string; cwd: string } | undefined {
  const tab = state.tabs.get(key);
  if (tab) return { hostId: tab.hostId, cwd: tab.cwd };
  const bar = key.indexOf("|");
  if (bar < 0) return undefined;
  const hostId = key.slice(0, bar);
  const path = key.slice(bar + 1);
  const info = state.sessionsByHost.get(hostId)?.find((s) => s.path === path);
  return info ? { hostId, cwd: info.cwd } : undefined;
}

/** Colour names for several sessions: those of their project when they all lie in the same one */
export function colorLabelsForKeys(keys: string[]): Record<string, string> {
  const ids = new Set(
    keys.map((k) => {
      const at = placeOf(k);
      return at ? (projectForSession(at.hostId, at.cwd, k)?.id ?? "") : "";
    }),
  );
  const [only] = [...ids];
  return ids.size === 1 && only
    ? mergedColorLabels(state.config.ui.sessionColorLabels, resolvedById(only)?.colorLabels)
    : mergedColorLabels(state.config.ui.sessionColorLabels, undefined);
}

/**
 * Put sessions into a (sub)project: only those that lie in its main project's folder; the others stay where they are
 * (with a hint). A main project as target takes them out of their subproject.
 */
export function moveToProject(keys: string[], target: Project) {
  const list = allProjects();
  const main = mainOf(list, target);
  if (!main) return;
  const fits = keys.filter((k) => {
    const at = placeOf(familyRoot(k)) ?? placeOf(k);
    return !!at && projectForSession(at.hostId, at.cwd)?.id === main.id;
  });
  if (fits.length < keys.length)
    toast(t("Only sessions in the folder of {project} can go there.", { project: main.name }));
  // a subagent session goes with its parent: the family's top session carries the subproject
  const roots = [...new Set(fits.map(familyRoot))];
  if (roots.length) setMetaMany(roots, { subproject: target.parentId ? target.id : "" });
}

/** "Subproject" entries of the session menu: the main project and every subproject below it */
export function subprojectEntries(key: string, hostId: string, cwd: string): MenuEntry[] {
  const list = allProjects();
  const main = projectForSession(hostId, cwd);
  if (!main) return [];
  const subs = descendants(list, main.id);
  if (!subs.length) return [];
  const current = projectForSession(hostId, cwd, key)?.id;
  return [
    { separator: true },
    { heading: t("Move to subproject") },
    {
      label: main.name,
      desc: t("Main project"),
      selected: current === main.id,
      onSelect: () => moveToProject([key], main),
    },
    ...subs.map(({ project, depth }) => ({
      label: `${"  ".repeat(depth)}${pathName(list, project)}`,
      selected: current === project.id,
      onSelect: () => moveToProject([key], project),
    })),
  ];
}

/**
 * Delete a project: a main project takes its subprojects along (its sessions stay, without a project); a subproject
 * hands its sessions and subprojects one level up.
 */
export function deleteProject(p: Project) {
  const { list, removed, parentId } = removeProject(allProjects(), p.id);
  state.config.projects = list;
  // sessions of a removed subproject: into its parent subproject, or back into the main project
  const parentIsSub = !!parentId && !!list.find((x) => x.id === parentId)?.parentId;
  const keys = Object.entries(state.config.sessionMeta ?? {})
    .filter(([, m]) => m.subproject && removed.includes(m.subproject))
    .map(([k]) => k);
  if (keys.length) setMetaMany(keys, { subproject: parentIsSub ? parentId : "" });
  saveConfig();
  renderHosts();
}
