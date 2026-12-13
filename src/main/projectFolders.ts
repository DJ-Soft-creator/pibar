// Project folders in the "Projects" rubric (src/main/projects.ts): a named container that files main projects
// together, collapsible, movable by its grip like a project. A folder has no entry of its own: it is the `folder`
// field of its projects (src/shared/projects.ts projectUnits), so it syncs with the webapp through the projects.
// Open/closed is kept per device in localStorage.
import type { Project } from "../shared/api";
import { h, openModal, toast } from "../shared/dom";
import { icon } from "../shared/icons";
import { t } from "../shared/i18n";
import {
  fileInFolder,
  folderOf,
  moveFolder,
  projectFolders,
  renameFolder,
  stepFolder,
  type ProjectUnit,
} from "../shared/projects";
import { blockDrop, blockGrip } from "./blockDrag";
import { openMenu, type MenuEntry } from "./menu";
import { projects } from "./projects";
import { textDialog } from "./sessionGroups";
import { renderHosts } from "./sessions";
import { saveConfig } from "./state";

const CLOSED_KEY = "pibar.closedProjectFolders";

function closedFolders(): Set<string> {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(CLOSED_KEY) ?? "[]");
    return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
  } catch {
    return new Set();
  }
}

function setClosed(name: string, closed: boolean) {
  const s = closedFolders();
  if (closed) s.add(name);
  else s.delete(name);
  try {
    localStorage.setItem(CLOSED_KEY, JSON.stringify([...s]));
  } catch {
    /* storage refused: the state lasts until the next render */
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
  const input = h("input", { type: "text", placeholder: t("e.g. Customers or Private") }) as HTMLInputElement;
  const boxes = mains.map((p) => {
    const box = h("input", { type: "checkbox", style: "width:auto" }) as HTMLInputElement;
    box.checked = p === first;
    const where = folderOf(p);
    return {
      p,
      box,
      row: h(
        "label",
        { class: "check" },
        box,
        ` ${p.name}`,
        where ? h("span", { class: "muted" }, ` · ${where}`) : null,
      ),
    };
  });
  const done = () => {
    const name = input.value.trim();
    if (!name) return input.focus();
    if (!freeName(name)) return toast(t("A project folder with this name exists already."), "err");
    const ids = boxes.filter((b) => b.box.checked).map((b) => b.p.id);
    if (!ids.length) return toast(t("Choose at least one project for the folder."), "err");
    close();
    fileProjects(ids, name);
  };
  input.addEventListener("keydown", (e) => e.key === "Enter" && done());
  const close = openModal(
    t("New project folder"),
    h(
      "div",
      {},
      h("div", { class: "row" }, h("label", {}, t("Name")), input),
      h("p", { class: "hint" }, t("Projects in the folder")),
      h("div", { class: "folder-pick" }, ...boxes.map((b) => b.row)),
      h(
        "p",
        { class: "hint" },
        t("A folder exists as long as a project is in it. Drag projects in or out by their grip."),
      ),
    ),
    [
      h("button", { class: "ghost", onclick: () => close() }, t("Cancel")),
      h("button", { class: "primary", onclick: done }, t("Save")),
    ],
  );
  setTimeout(() => input.focus(), 0);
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
      {
        label: t("Rename …"),
        onSelect: () =>
          textDialog(t("Rename project folder"), t("Name"), name, (v) => {
            if (!v || v === name) return;
            if (!freeName(v, name)) return toast(t("A project folder with this name exists already."), "err");
            const wasClosed = closedFolders().has(name);
            setClosed(name, false);
            setClosed(v, wasClosed);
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
        onSelect: () => commit(renameFolder(projects(), name, "")),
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
  trimmed: boolean,
): HTMLElement | null {
  const closed = closedFolders().has(u.folder);
  const inner = u.projects.map(block).filter((x): x is HTMLElement => !!x);
  if (trimmed && !inner.length) return null;
  const toggle = () => {
    setClosed(u.folder, !closed);
    renderHosts();
  };
  const menu = (e: MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    folderMenu(
      e.currentTarget as HTMLElement,
      u.folder,
      e.type === "contextmenu" ? { x: e.clientX, y: e.clientY } : undefined,
    );
  };
  const box = h(
    "div",
    { class: `block pfolder ${closed ? "collapsed" : ""}` },
    h(
      "div",
      { class: "block-head", oncontextmenu: menu },
      blockGrip("folder", u.folder, u.folder),
      h("button", { class: "chev", title: closed ? t("Expand") : t("Collapse"), onclick: toggle }, "▾"),
      icon("folder", 14, "pfolder-icon"),
      h("span", { class: "host-name", title: t("Project folder"), onclick: toggle }, u.folder),
      h("span", { class: "count", title: t("Projects") }, String(u.projects.length)),
      h("button", { class: "icon-btn", title: t("More …"), onclick: menu }, icon("more", 13)),
    ),
    closed ? null : h("div", { class: "block-body" }, ...inner),
  );
  // a dragged folder moves before or after this one; a dragged project goes into it
  blockDrop(box, ["folder", "project"], u.folder, (fromId, after, kind) =>
    kind === "folder" ? moveFolderTo(fromId, { folder: u.folder }, after) : fileProjects([fromId], u.folder),
  );
  return box;
}
