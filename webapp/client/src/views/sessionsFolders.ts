// Folders in the webapp's session list (like src/main/listFolders.ts and src/main/projectFolders.ts): the collapsible
// frame with counters and colour that project folders and host folders (sessionsHostFolders.ts) share, their dialogs,
// and the project folders themselves. Which projects lie in a folder is the `folder` field of the projects
// (@shared/projects projectUnits); colour and open/closed state are saved per folder (@shared/listFolders). Both sync
// with the desktop.
import type { Project } from "@shared/api";
import { h, openModal, toast } from "@shared/dom";
import { icon } from "@shared/icons";
import { t } from "@shared/i18n";
import type { FolderKind } from "@shared/listFolders";
import { fileInFolder, folderOf, projectFolders, renameFolder, type ProjectUnit } from "@shared/projects";
import { button } from "../ui";
import { folderGrip, stepFolderBy } from "./sessionsArrange";
import { dropFolderLook, folderClosed, lookOf, projects, renameFolderLook, saveFolderLook, saveProjects } from "./sessionsData";
import { marks, type ListRow } from "./sessionsRows";
import { actionSheet, run, swatches, type SheetItem } from "./sessionsUi";

const save = (changed: Project[]) => run(() => saveProjects(changed));

// ---------------------------------------------------------------- shared by project folders and host folders

/** Ask for another name; `taken` answers with a message when it is in use, `then` gets the trimmed, free name */
export function renameFolderDialog(title: string, value: string, taken: (name: string) => string, then: (name: string) => void) {
  const input = h("input", { type: "text", value });
  const done = () => {
    const name = input.value.trim();
    if (!name) return input.focus();
    if (name !== value && taken(name)) return toast(taken(name), "err");
    close();
    if (name !== value) then(name);
  };
  input.addEventListener("keydown", (e) => e.key === "Enter" && done());
  const close = openModal(
    title,
    h("div", { class: "form" }, h("label", { class: "field" }, h("span", { class: "field-label" }, t("Name")), input)),
    [button(t("Cancel"), () => close()), button(t("Save"), done, "primary")],
  );
  setTimeout(() => input.focus(), 0);
}

export interface NewFolder {
  title: string;
  placeholder: string;
  /** Heading over the boxes and the hint under them */
  pick: string;
  hint: string;
  /** What can go in, `where` = the folder it lies in now */
  items: { id: string; name: string; where: string; checked: boolean }[];
  taken: (name: string) => string;
  /** Message for an empty choice */
  none: string;
  save: (ids: string[], name: string) => void;
}

/** Dialog for a new folder: a name and what goes in */
export function newFolderModal(o: NewFolder) {
  const input = h("input", { type: "text", placeholder: o.placeholder });
  const boxes = o.items.map((it) => {
    const box = h("input", { type: "checkbox" });
    box.checked = it.checked;
    return { id: it.id, box, row: h("label", { class: "check" }, box, ` ${it.name}`, it.where ? h("small", {}, ` · ${it.where}`) : null) };
  });
  const done = () => {
    const name = input.value.trim();
    if (!name) return input.focus();
    if (o.taken(name)) return toast(o.taken(name), "err");
    const ids = boxes.filter((b) => b.box.checked).map((b) => b.id);
    if (!ids.length) return toast(o.none, "err");
    close();
    o.save(ids, name);
  };
  const close = openModal(
    o.title,
    h(
      "div",
      { class: "form" },
      h("label", { class: "field" }, h("span", { class: "field-label" }, t("Name")), input),
      h("div", { class: "field" }, h("span", { class: "field-label" }, o.pick), h("div", { class: "sl-folder-pick" }, ...boxes.map((b) => b.row))),
      h("p", { class: "hint" }, o.hint),
    ),
    [button(t("Cancel"), () => close()), button(t("Save"), done, "primary")],
  );
}

/** Sheet of a folder: its colour on top, then `items` */
export function folderSheet(kind: FolderKind, name: string, items: SheetItem[]) {
  actionSheet(name, items, (close) =>
    h(
      "div",
      { class: "sl-sheet-top" },
      h("p", { class: "sl-sheet-where" }, t("Colour of the folder")),
      swatches(lookOf(kind, name)?.color ?? "", (c) => {
        close();
        run(() => saveFolderLook(kind, name, { color: c }));
      }),
    ),
  );
}

export interface FolderFrame {
  kind: FolderKind;
  name: string;
  /** Number of projects or hosts in it, with the tooltip of the number */
  count: number;
  countTitle: string;
  /** Sessions of everything in it, for the counters */
  rows: ListRow[];
  closed: boolean;
  blocks: HTMLElement[];
  grip: (box: HTMLElement) => HTMLElement | null;
  sheet: () => void;
}

/** A folder with its blocks inside. Open, the unread sessions are counted at the blocks inside, not here too */
export function folderFrame(f: FolderFrame): HTMLElement {
  const color = lookOf(f.kind, f.name)?.color;
  const box = h("section", { class: `sl-folder ${f.closed ? "collapsed" : ""} ${color ? `sl-fc pc-${color}` : ""}` });
  box.append(
    h(
      "div",
      { class: "sl-folder-row" },
      f.grip(box),
      h(
        "button",
        {
          type: "button",
          class: "sl-folder-head",
          "aria-expanded": f.closed ? "false" : "true",
          onclick: () => run(() => saveFolderLook(f.kind, f.name, { collapsed: !folderClosed(f.kind, f.name) })),
        },
        h("span", { class: "sl-chev" }, "▾"),
        icon("folder", 16, "ic sl-folder-icon"),
        h("span", { class: "sl-folder-name" }, f.name),
        ...marks(f.closed ? f.rows : f.rows.filter((r) => r.running)),
        h("span", { class: "sl-count", title: f.countTitle }, String(f.count)),
      ),
      h("button", { type: "button", class: "icon-btn sl-add", title: t("More …"), "aria-label": `${t("More …")} ${f.name}`, onclick: f.sheet }, "⋯"),
    ),
    f.closed ? "" : h("div", { class: "sl-folder-body" }, ...f.blocks),
  );
  return box;
}

// ---------------------------------------------------------------- project folders

const taken = (name: string) =>
  projectFolders(projects()).includes(name) ? t("A project folder with this name exists already.") : "";

/** New folder: a name and the projects to file in it */
export function newFolderDialog(first?: Project) {
  const mains = projects().filter((p) => !p.parentId);
  if (!mains.length) return toast(t("Create a project first."), "err");
  newFolderModal({
    title: t("New project folder"),
    placeholder: t("e.g. Customers or Private"),
    pick: t("Projects in the folder"),
    hint: t("A folder exists as long as a project is in it."),
    items: mains.map((p) => ({ id: p.id, name: p.name, where: folderOf(p), checked: p === first })),
    taken,
    none: t("Choose at least one project for the folder."),
    save: (ids, name) =>
      run(async () => {
        await dropFolderLook("p", name); // a former folder of this name left its colour and state behind
        await saveProjects(fileInFolder(projects(), ids, name));
      }),
  });
}

/** Sheet entries of a main project: into another folder, a new one, out of its folder */
export function folderItems(p: Project): SheetItem[] {
  const current = folderOf(p);
  return [
    ...projectFolders(projects())
      .filter((f) => f !== current)
      .map((f) => ({ label: t("Into folder {folder}", { folder: f }), onSelect: () => save(fileInFolder(projects(), [p.id], f)) })),
    { label: t("New project folder …"), onSelect: () => newFolderDialog(p) },
    ...(current
      ? [{ label: t("Out of folder {folder}", { folder: current }), onSelect: () => save(fileInFolder(projects(), [p.id], "")) }]
      : []),
  ];
}

/** Another name for a project folder ("" dissolves it); colour and state go along */
async function renameTo(from: string, to: string) {
  await renameFolderLook("p", from, to);
  await saveProjects(renameFolder(projects(), from, to));
}

function projectFolderSheet(name: string) {
  folderSheet("p", name, [
    {
      label: t("Rename …"),
      onSelect: () => renameFolderDialog(t("Rename project folder"), name, taken, (v) => run(() => renameTo(name, v))),
    },
    { label: t("Move up"), onSelect: () => stepFolderBy(name, -1) },
    { label: t("Move down"), onSelect: () => stepFolderBy(name, 1) },
    {
      label: t("Dissolve folder"),
      desc: t("The projects stay, only without a folder."),
      danger: true,
      onSelect: () => renameTo(name, ""),
    },
  ]);
}

/** A project folder with its project blocks inside */
export function folderBlock(u: ProjectUnit, blocks: HTMLElement[], rows: ListRow[]): HTMLElement {
  return folderFrame({
    kind: "p",
    name: u.folder,
    count: u.projects.length,
    countTitle: t("Projects"),
    rows,
    closed: folderClosed("p", u.folder),
    blocks,
    grip: (box) => folderGrip(box, u.folder),
    sheet: () => projectFolderSheet(u.folder),
  });
}
