// What project folders (projectFolders.ts) and host folders (hostFolders.ts) of the left column have in common: the
// collapsible card with its counters and colour, the dialog for a new folder, the colour swatches of the menu, and
// colour and open/closed state in AppConfig.folders (src/shared/listFolders.ts). Every change goes through
// saveConfig(), whose hooks (configSync.ts) carry it to the webapp.
import { h, openModal, toast } from "../shared/dom";
import { icon } from "../shared/icons";
import { t } from "../shared/i18n";
import { folderId, folderLook, patchedLook, type FolderKind } from "../shared/listFolders";
import type { ListFolder } from "../shared/api";
import { activityOfRows, marks, type ActivityRow } from "./activity";
import { blockGrip, type BlockKind } from "./blockDrag";
import type { MenuEntry } from "./menu";
import { colorName } from "./sessionGroups";
import { renderHosts } from "./sessions";
import { saveConfig, state } from "./state";

const look = (kind: FolderKind, name: string) => folderLook(state.config.folders, kind, name);

/** Closed by hand, here or in the webapp */
export function folderClosed(kind: FolderKind, name: string): boolean {
  return !!look(kind, name)?.collapsed;
}

/** Change colour or state in the config; the caller saves */
export function setLook(kind: FolderKind, name: string, patch: Pick<ListFolder, "color" | "collapsed">) {
  const next = patchedLook(state.config.folders, kind, name, patch);
  state.config.folders = [...(state.config.folders ?? []).filter((f) => f.id !== next.id), next];
}

/** A folder got another name ("" = dissolved): colour and state go along; the caller saves */
export function renameLook(kind: FolderKind, from: string, to: string) {
  const old = look(kind, from);
  if (!old) return;
  state.config.folders = (state.config.folders ?? []).filter((f) => f.id !== folderId(kind, from));
  if (to) setLook(kind, to, { color: old.color, collapsed: old.collapsed });
}

/** Colour swatches of a folder menu: the same eight colours as sessions and projects */
export function folderColors(kind: FolderKind, name: string): MenuEntry {
  return {
    colors: true,
    current: look(kind, name)?.color ?? "",
    title: (c: string) => (c ? colorName(c) : t("No colour")),
    onPick: (c: string) => {
      setLook(kind, name, { color: c });
      saveConfig();
      renderHosts();
    },
  };
}

export interface FolderCard {
  kind: FolderKind;
  name: string;
  /** What its grip drags */
  block: BlockKind;
  /** Tooltip of the name: "Project folder" or "Host folder" */
  title: string;
  /** Number of projects or hosts in it, with the tooltip of the number */
  count: number;
  countTitle: string;
  /** Sessions of everything in it, for the counters */
  rows: ActivityRow[];
  closed: boolean;
  inner: HTMLElement[];
  menu: (anchor: HTMLElement, at?: { x: number; y: number }) => void;
}

/** A folder card with its blocks inside. Open, the unread sessions are counted at the blocks inside, not here too */
export function folderCard(f: FolderCard): HTMLElement {
  const toggle = () => {
    setLook(f.kind, f.name, { collapsed: !folderClosed(f.kind, f.name) });
    saveConfig();
    renderHosts();
  };
  const menu = (e: MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    f.menu(e.currentTarget as HTMLElement, e.type === "contextmenu" ? { x: e.clientX, y: e.clientY } : undefined);
  };
  const act = activityOfRows(f.rows);
  const color = look(f.kind, f.name)?.color;
  return h(
    "div",
    { class: `block pfolder ${f.closed ? "collapsed" : ""} ${color ? `pc pc-${color}` : ""}` },
    h(
      "div",
      { class: "block-head", oncontextmenu: menu },
      blockGrip(f.block, f.name, f.name),
      h("button", { class: "chev", title: f.closed ? t("Expand") : t("Collapse"), onclick: toggle }, "▾"),
      icon("folder", 14, "pfolder-icon"),
      h("span", { class: "host-name", title: f.title, onclick: toggle }, f.name),
      ...marks(f.closed ? act : { ...act, done: 0, failed: 0 }),
      h("span", { class: "count", title: f.countTitle }, String(f.count)),
      h("button", { class: "icon-btn", title: t("More …"), onclick: menu }, icon("more", 13)),
    ),
    f.closed ? null : h("div", { class: "block-body" }, ...f.inner),
  );
}

export interface NewFolder {
  title: string;
  placeholder: string;
  /** Heading over the boxes and the hint under them */
  pick: string;
  hint: string;
  /** What can go in, `where` = the folder it lies in now */
  items: { id: string; name: string; where: string; checked: boolean }[];
  /** Messages for a name in use and for an empty choice */
  taken: (name: string) => string;
  none: string;
  save: (ids: string[], name: string) => void;
}

/** Dialog for a new folder: a name and what goes in */
export function newFolderModal(o: NewFolder) {
  const input = h("input", { type: "text", placeholder: o.placeholder }) as HTMLInputElement;
  const boxes = o.items.map((it) => {
    const box = h("input", { type: "checkbox", style: "width:auto" }) as HTMLInputElement;
    box.checked = it.checked;
    const where = it.where ? h("span", { class: "muted" }, ` · ${it.where}`) : null;
    return { id: it.id, box, row: h("label", { class: "check" }, box, ` ${it.name}`, where) };
  });
  const done = () => {
    const name = input.value.trim();
    if (!name) return input.focus();
    const taken = o.taken(name);
    if (taken) return toast(taken, "err");
    const ids = boxes.filter((b) => b.box.checked).map((b) => b.id);
    if (!ids.length) return toast(o.none, "err");
    close();
    o.save(ids, name);
  };
  input.addEventListener("keydown", (e) => e.key === "Enter" && done());
  const close = openModal(
    o.title,
    h(
      "div",
      {},
      h("div", { class: "row" }, h("label", {}, t("Name")), input),
      h("p", { class: "hint" }, o.pick),
      h("div", { class: "folder-pick" }, ...boxes.map((b) => b.row)),
      h("p", { class: "hint" }, o.hint),
    ),
    [
      h("button", { class: "ghost", onclick: () => close() }, t("Cancel")),
      h("button", { class: "primary", onclick: done }, t("Save")),
    ],
  );
  setTimeout(() => input.focus(), 0);
}
