// Folders of the session list, pure logic for desktop and webapp: colour and open/closed state of project folders and
// host folders (AppConfig.folders, one ListFolder per folder that has one of the two), and the arrangement of the
// hosts (AppConfig.places: order and folder per host). Both are synced (src/shared/metaSync.ts). Moving and filing is
// the logic of the projects (src/shared/projects.ts, `Placed`). Tested in listFolders.test.ts.
import type { HostPlace, ListFolder } from "./api";
import { projectUnits, sortProjects } from "./projects";

/** "p" = folder of projects, "h" = folder of hosts; both kinds may use the same name */
export type FolderKind = "p" | "h";

export function folderId(kind: FolderKind, name: string): string {
  return `${kind}:${name}`;
}

/** Saved colour and state of a folder; undefined = neither was ever set */
export function folderLook(list: ListFolder[] | undefined, kind: FolderKind, name: string): ListFolder | undefined {
  return list?.find((f) => f.id === folderId(kind, name));
}

/** The folder's entry with the patch applied (a new object); an empty colour drops the field */
export function patchedLook(
  list: ListFolder[] | undefined,
  kind: FolderKind,
  name: string,
  patch: Pick<ListFolder, "color" | "collapsed">,
): ListFolder {
  const next: ListFolder = { ...folderLook(list, kind, name), id: folderId(kind, name), ...patch };
  if (!next.color) delete next.color;
  return next;
}

/** One place per host, in the order of `hosts`: copies, so a move only reaches the saved places when it is stored */
export function placesOf(hosts: { id: string }[], saved: HostPlace[] | undefined): HostPlace[] {
  const byId = new Map((saved ?? []).map((p) => [p.id, p]));
  return hosts.map((x) => ({ ...byId.get(x.id), id: x.id }));
}

/** The saved places with the changed ones put in */
export function storePlaces(saved: HostPlace[] | undefined, changed: HostPlace[]): HostPlace[] {
  const ids = new Set(changed.map((p) => p.id));
  return [...(saved ?? []).filter((p) => !ids.has(p.id)), ...changed];
}

/** The hosts in list order (a new array); hosts nobody arranged keep their order after the others */
export function orderHosts<T extends { id: string }>(hosts: T[], saved: HostPlace[] | undefined): T[] {
  const byId = new Map(hosts.map((x) => [x.id, x]));
  return projectUnits(sortProjects(placesOf(hosts, saved))).flatMap((u) => u.projects.map((p) => byId.get(p.id)!));
}

/** The hosts as units of the list: a loose host (folder "") or a host folder with its hosts */
export function hostUnits<T extends { id: string }>(
  hosts: T[],
  saved: HostPlace[] | undefined,
): { folder: string; hosts: T[] }[] {
  const byId = new Map(hosts.map((x) => [x.id, x]));
  return projectUnits(placesOf(hosts, saved)).map((u) => ({
    folder: u.folder,
    hosts: u.projects.map((p) => byId.get(p.id)!),
  }));
}
