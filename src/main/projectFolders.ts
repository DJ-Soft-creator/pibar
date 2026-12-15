// Project folders in the "Projects" rubric (src/main/projects.ts): a named container that files main projects
// together, collapsible, coloured, movable by its grip like a project. Which projects lie in it is the `folder`
// field of the projects (src/shared/projects.ts projectUnits); colour and open/closed state are in AppConfig.folders
// (listFolders.ts). Both sync with the webapp.
import type { Project } from "../shared/api";
import { toast } from "../shared/dom";
import { t } from "../shared/i18n";
import { folderLook } from "../shared/listFolders";
import {
  fileInFolder,
  folderOf,
  moveFolder,
  projectFolders,
  renameFolder,
  stepFolder,
  type ProjectUnit,
} from "../shared/projects";
import type { ActivityRow } from "./activity";
import { blockDrop } from "./blockDrag";
import { folderCard, folderClosed, folderColors, newFolderModal, renameLook, setLook } from "./listFolders";
import { openMenu, type MenuEntry } from "./menu";
import { projects } from "./projects";
import { textDialog } from "./sessionGroups";
import { renderHosts } from "./sessions";
import { saveConfig, state } from "./state";

/** Up to 2.0.3 the closed folders were kept per device here */
const OLD_CLOSED_KEY = "pibar.closedProjectFolders";

/** Take the closed folders of an older version over into the config (once; called before the first render) */
export function adoptClosedFolders() {
  const raw = localStorage.getItem(OLD_CLOSED_KEY);
  if (raw === null) return;
  localStorage.removeItem(OLD_CLOSED_KEY);
  try {
    const names: unknown = JSON.parse(raw);
    if (!Array.isArray(names)) return;
    const known = projectFolders(projects());
    for (const name of names)
      if (known.includes(name) && !folderLook(state.config.folders, "p", name)) setLook("p", name, { collapsed: true });
  } catch {
    /* unreadable: the folders start open */
  }
}

/** Save and redraw when a change touched projects */
function commit(changed: Project[]) {
  if (!changed.length) return;
  saveConfig();
  renderHosts();
}

/** Move a dragged folder before or after a folder or a loose project */
export function moveFolderTo(name: string, to: { folder?: string; projectId?: string }, after: boolean) {
  commit(moveFolder(projects(), name, to, after));
}

/** File projects in a folder ("" = take them out) */
export function fileProjects(ids: string[], folder: string) {
  commit(fileInFolder(projects(), ids, folder));
}

/** A folder name that is free (or the same as `keep`) */
function freeName(name: string, keep = ""): boolean {
  return !!name && (name === keep || !projectFolders(projects()).includes(name));
}

/** New folder: a name and the projects to file in it */
export function newFolderDialog(first?: Project) {
  const mains = projects().filter((p) => !p.parentId);
  if (!mains.length) return toast(t("Create a project first."), "err");
  newFolderModal({
    title: t("New project folder"),
    placeholder: t("e.g. Customers or Private"),
    pick: t("Projects in the folder"),
    hint: t("A folder exists as long as a project is in it. Drag projects in or out by their grip."),
    items: mains.map((p) => ({ id: p.id, name: p.name, where: folderOf(p), checked: p === first })),
    taken: (name) => (freeName(name) ? "" : t("A project folder with this name exists already.")),
    none: t("Choose at least one project for the folder."),
    save: (ids, name) => {
      renameLook("p", name, ""); // a former folder of this name left its colour and state behind
      fileProjects(ids, name);
    },
  });
}

/** Menu entries of a main project: file it in a folder or take it out */
export function folderMenuEntries(p: Project): MenuEntry[] {
  const current = folderOf(p);
  const others = projectFolders(projects()).filter((f) => f !== current);
  return [
    ...others.map((f) => ({
      label: t("Into folder {folder}", { folder: f }),
      onSelect: () => fileProjects([p.id], f),
    })),
    { label: t("New project folder …"), onSelect: () => newFolderDialog(p) },
    ...(current
      ? [{ label: t("Out of folder {folder}", { folder: current }), onSelect: () => fileProjects([p.id], "") }]
      : []),
    { separator: true as const },
  ];
}

function folderMenu(anchor: HTMLElement, name: string, at?: { x: number; y: number }) {
  openMenu(
    anchor,
    [
      folderColors("p", name),
      {
        label: t("Rename …"),
        onSelect: () =>
          textDialog(t("Rename project folder"), t("Name"), name, (v) => {
            if (!v || v === name) return;
            if (!freeName(v, name)) return toast(t("A project folder with this name exists already."), "err");
            renameLook("p", name, v);
            commit(renameFolder(projects(), name, v));
          }),
      },
      { label: t("Move up"), onSelect: () => commit(stepFolder(projects(), name, -1)) },
      { label: t("Move down"), onSelect: () => commit(stepFolder(projects(), name, 1)) },
      { separator: true },
      {
        label: t("Dissolve folder"),
        desc: t("The projects stay, only without a folder."),
        danger: true,
        onSelect: () => {
          renameLook("p", name, "");
          commit(renameFolder(projects(), name, ""));
        },
      },
    ],
    "right",
    at,
  );
}

/** A folder card with its projects inside; null while the list is trimmed and nothing in it matches */
export function folderBlock(
  u: ProjectUnit,
  block: (p: Project) => HTMLElement | null,
  rowsOf: (p: Project) => ActivityRow[],
  trimmed: boolean,
): HTMLElement | null {
  const inner = u.projects.map(block).filter((x): x is HTMLElement => !!x);
  if (trimmed && !inner.length) return null;
  const box = folderCard({
    kind: "p",
    name: u.folder,
    block: "folder",
    title: t("Project folder"),
    count: u.projects.length,
    countTitle: t("Projects"),
    rows: u.projects.flatMap(rowsOf),
    closed: folderClosed("p", u.folder),
    inner,
    menu: (anchor, at) => folderMenu(anchor, u.folder, at),
  });
  // a dragged folder moves before or after this one; a dragged project goes into it
  blockDrop(box, ["folder", "project"], u.folder, (fromId, after, kind) =>
    kind === "folder" ? moveFolderTo(fromId, { folder: u.folder }, after) : fileProjects([fromId], u.folder),
  );
  return box;
}
