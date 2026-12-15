// Arranging the webapp's session list by hand: sessions in "Own order" (drag by the grip or step up/down in the
// sheet; a session dropped into another group takes that group and pin state, like the desktop), projects,
// subprojects, hosts and the folders of both (drag, or up/down in their sheet). The order logic is shared with the desktop
// (@shared/projects); the grip itself is sessionsDrag.ts.
import type { HostPlace, Project } from "@shared/api";
import { fileInFolder, folderOf, moveFolder, moveProject, stepFolder, stepProject } from "@shared/projects";
import { dragGrip, dragTarget } from "./sessionsDrag";
import { metaOf, places, prefs, projects, savePlaces, saveProjects, setOrders } from "./sessionsData";
import { run } from "./sessionsUi";

/** "Own order" is chosen: rows show their grip and the sheet up/down */
export function arranging(): boolean {
  return prefs().sort === "own";
}

/** Rows of a block body in screen order (older versions and nested blocks left out) */
function rowsIn(body: Element): HTMLElement[] {
  return [...body.querySelectorAll<HTMLElement>(".sl-row[data-key]")].filter(
    (r) => r.closest(".sl-block-body") === body && !r.closest(".sl-vers"),
  );
}

const rowOf = (key: string) => document.querySelector<HTMLElement>(`.sl-row[data-key="${CSS.escape(key)}"]`);

/** Save a new place: `key` before or after the row of `toKey` (same block) */
function place(key: string, toKey: string, after: boolean) {
  const target = rowOf(toKey);
  const body = target?.closest(".sl-block-body");
  if (!target || !body) return;
  const keys = rowsIn(body)
    .map((r) => r.dataset.key!)
    .filter((k) => k !== key);
  const at = keys.indexOf(toKey);
  if (at < 0) return;
  keys.splice(at + (after ? 1 : 0), 0, key);
  const to = metaOf(toKey);
  run(() => setOrders(keys, key, { group: to.group ?? "", pinned: !!to.pinned }));
}

/** Grip of a session row (only while arranging) */
export function sessionGrip(el: HTMLElement, key: string, label: string): HTMLElement {
  dragTarget(el, "session", key);
  return dragGrip(
    {
      kind: "session",
      id: key,
      el: () => el,
      accepts: (x) => x.dataset.dragKind === "session" && x.closest(".sl-block-body") === el.closest(".sl-block-body"),
      drop: (x, after) => place(key, x.dataset.dragId!, after),
    },
    label,
  );
}

/** One step up (-1) or down (+1) inside its block */
export function stepSession(key: string, delta: -1 | 1) {
  const el = rowOf(key);
  const body = el?.closest(".sl-block-body");
  if (!el || !body) return;
  const keys = rowsIn(body).map((r) => r.dataset.key!);
  const i = keys.indexOf(key);
  const j = i + delta;
  if (i < 0 || j < 0 || j >= keys.length) return;
  place(key, keys[j]!, delta > 0);
}

const save = (changed: Project[]) => run(() => saveProjects(changed));

/** Grip of a (sub)project block; a loose main project also takes a dragged folder */
export function projectGrip(box: HTMLElement, p: Project, label: string): HTMLElement {
  const sub = !!p.parentId;
  const kind = sub ? "subproject" : "project";
  dragTarget(box, kind, p.id);
  box.dataset.dragParent = p.parentId ?? "";
  box.dataset.dragFolder = folderOf(p);
  return dragGrip(
    {
      kind,
      id: p.id,
      el: () => box,
      accepts: (x) =>
        sub
          ? x.dataset.dragKind === "subproject" && x.dataset.dragParent === (p.parentId ?? "")
          : x.dataset.dragKind === "project" || x.dataset.dragKind === "folder",
      drop: (x, after) =>
        save(
          x.dataset.dragKind === "folder"
            ? fileInto(p, x.dataset.dragId!)
            : moveProject(projects(), p.id, x.dataset.dragId!, after),
        ),
    },
    label,
  );
}

/** A project dropped on a folder heading goes to its end */
function fileInto(p: Project, folder: string): Project[] {
  const last = projects().filter((x) => !x.parentId && folderOf(x) === folder && x.id !== p.id).at(-1);
  return last ? moveProject(projects(), p.id, last.id, true) : [];
}

/** Grip of a project folder: moves before or after another folder or a loose project */
export function folderGrip(box: HTMLElement, name: string): HTMLElement {
  dragTarget(box, "folder", name);
  return dragGrip(
    {
      kind: "folder",
      id: name,
      el: () => box,
      accepts: (x) => x.dataset.dragKind === "folder" || (x.dataset.dragKind === "project" && !x.dataset.dragFolder),
      drop: (x, after) =>
        save(
          moveFolder(
            projects(),
            name,
            x.dataset.dragKind === "folder" ? { folder: x.dataset.dragId! } : { projectId: x.dataset.dragId! },
            after,
          ),
        ),
    },
    name,
  );
}

const savePlace = (changed: HostPlace[]) => run(() => savePlaces(changed));

/** Grip of a host block; dropped on a folder heading the host goes to its end */
export function hostGrip(box: HTMLElement, id: string, name: string, folder: string): HTMLElement {
  dragTarget(box, "host", id);
  box.dataset.dragFolder = folder;
  return dragGrip(
    {
      kind: "host",
      id,
      el: () => box,
      accepts: (x) => x.dataset.dragKind === "host" || x.dataset.dragKind === "hostfolder",
      drop: (x, after) =>
        savePlace(
          x.dataset.dragKind === "hostfolder"
            ? fileInFolder(places(), [id], x.dataset.dragId!)
            : moveProject(places(), id, x.dataset.dragId!, after),
        ),
    },
    name,
  );
}

/** Grip of a host folder: moves before or after another folder or a loose host */
export function hostFolderGrip(box: HTMLElement, name: string): HTMLElement {
  dragTarget(box, "hostfolder", name);
  return dragGrip(
    {
      kind: "hostfolder",
      id: name,
      el: () => box,
      accepts: (x) => x.dataset.dragKind === "hostfolder" || (x.dataset.dragKind === "host" && !x.dataset.dragFolder),
      drop: (x, after) => {
        const id = x.dataset.dragId!;
        savePlace(moveFolder(places(), name, x.dataset.dragKind === "hostfolder" ? { folder: id } : { projectId: id }, after));
      },
    },
    name,
  );
}

export const stepHostBy = (id: string, delta: -1 | 1) => savePlace(stepProject(places(), id, delta));
export const stepHostFolderBy = (name: string, delta: -1 | 1) => savePlace(stepFolder(places(), name, delta));
export const stepProjectBy = (p: Project, delta: -1 | 1) => save(stepProject(projects(), p.id, delta));
export const stepFolderBy = (name: string, delta: -1 | 1) => save(stepFolder(projects(), name, delta));
