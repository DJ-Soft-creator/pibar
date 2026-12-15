// Host folders in the left column: a named container around host blocks, like the project folders (projectFolders.ts):
// collapsible, coloured, movable by its grip; a host dragged onto it goes in. Order and folder of every host are in
// AppConfig.places, colour and state of the folders in AppConfig.folders (src/shared/listFolders.ts); both sync with
// the webapp. The settings keep their own list of hosts (AppConfig.hosts); a move made here sorts it along, so "the
// first host" (default of the quick bar) is the one on top. A move that comes from the webapp only changes the list.
import type { HostCfg, HostPlace } from "../shared/api";
import { toast } from "../shared/dom";
import { t } from "../shared/i18n";
import { hostUnits, orderHosts, placesOf, storePlaces } from "../shared/listFolders";
import {
  fileInFolder,
  folderOf,
  moveFolder,
  moveProject,
  projectFolders,
  renameFolder,
  stepFolder,
} from "../shared/projects";
import type { ActivityRow } from "./activity";
import { blockDrop } from "./blockDrag";
import { folderCard, folderColors, newFolderModal, renameLook } from "./listFolders";
import { openMenu, type MenuEntry } from "./menu";
import { textDialog } from "./sessionGroups";
import { renderHosts } from "./sessions";
import { saveConfig, state } from "./state";

const places = () => placesOf(orderedHosts(), state.config.places);

/** The hosts in the order of the list */
export function orderedHosts(): HostCfg[] {
  return orderHosts(state.config.hosts, state.config.places);
}

/** Store what a move changed, save and redraw */
function commit(changed: HostPlace[]) {
  if (!changed.length) return;
  state.config.places = storePlaces(state.config.places, changed);
  state.config.hosts.splice(0, state.config.hosts.length, ...orderedHosts());
  saveConfig();
  renderHosts();
}

/** Move a host before or after another one (drag by the grip); one in another folder takes it into that folder */
export function moveHost(fromId: string, toId: string, after: boolean) {
  commit(moveProject(places(), fromId, toId, after));
}

/** Move a dragged host folder before or after another one or a loose host */
export function moveHostFolder(name: string, to: { folder?: string; projectId?: string }, after: boolean) {
  commit(moveFolder(places(), name, to, after));
}

function fileHosts(ids: string[], folder: string) {
  commit(fileInFolder(places(), ids, folder));
}

const taken = (name: string) =>
  projectFolders(places()).includes(name) ? t("A host folder with this name exists already.") : "";

/** New folder: a name and the hosts to file in it */
export function newHostFolderDialog(first?: HostCfg) {
  const folders = new Map(places().map((p) => [p.id, folderOf(p)]));
  newFolderModal({
    title: t("New host folder"),
    placeholder: t("e.g. Work or Private"),
    pick: t("Hosts in the folder"),
    hint: t("A folder exists as long as a host is in it. Drag hosts in or out by their grip."),
    items: orderedHosts().map((x) => ({
      id: x.id,
      name: x.name,
      where: folders.get(x.id) ?? "",
      checked: x === first,
    })),
    taken,
    none: t("Choose at least one host for the folder."),
    save: (ids, name) => {
      renameLook("h", name, ""); // a former folder of this name left its colour and state behind
      fileHosts(ids, name);
    },
  });
}

/** Right click on a host: file it in a folder or take it out */
export function hostMenu(anchor: HTMLElement, host: HostCfg, at: { x: number; y: number }) {
  const list = places();
  const current = folderOf(list.find((p) => p.id === host.id)!);
  const entries: MenuEntry[] = [
    ...projectFolders(list)
      .filter((f) => f !== current)
      .map((f) => ({ label: t("Into folder {folder}", { folder: f }), onSelect: () => fileHosts([host.id], f) })),
    { label: t("New host folder …"), onSelect: () => newHostFolderDialog(host) },
  ];
  if (current)
    entries.push({
      label: t("Out of folder {folder}", { folder: current }),
      onSelect: () => fileHosts([host.id], ""),
    });
  openMenu(anchor, entries, "right", at);
}

function folderMenu(anchor: HTMLElement, name: string, at?: { x: number; y: number }) {
  openMenu(
    anchor,
    [
      folderColors("h", name),
      {
        label: t("Rename …"),
        onSelect: () =>
          textDialog(t("Rename host folder"), t("Name"), name, (v) => {
            if (!v || v === name) return;
            if (taken(v)) return toast(taken(v), "err");
            renameLook("h", name, v);
            commit(renameFolder(places(), name, v));
          }),
      },
      { label: t("Move up"), onSelect: () => commit(stepFolder(places(), name, -1)) },
      { label: t("Move down"), onSelect: () => commit(stepFolder(places(), name, 1)) },
      { separator: true },
      {
        label: t("Dissolve folder"),
        desc: t("The hosts stay, only without a folder."),
        danger: true,
        onSelect: () => {
          renameLook("h", name, "");
          commit(renameFolder(places(), name, ""));
        },
      },
    ],
    "right",
    at,
  );
}

/**
 * The host blocks of the list, filed in their folders. `closed` decides per folder whether it is shown closed, from
 * the sessions its hosts show (a set filter opens a folder with hits, like a host)
 */
export function hostBlocks(
  shown: HostCfg[],
  block: (host: HostCfg) => HTMLElement,
  rowsOf: (host: HostCfg) => ActivityRow[],
  closed: (folder: string, rows: ActivityRow[]) => boolean,
): HTMLElement[] {
  return hostUnits(shown, state.config.places).flatMap((u) => {
    if (!u.folder) return u.hosts.map(block);
    const rows = u.hosts.flatMap(rowsOf);
    const box = folderCard({
      kind: "h",
      name: u.folder,
      block: "hostfolder",
      title: t("Host folder"),
      count: u.hosts.length,
      countTitle: t("Hosts"),
      rows,
      closed: closed(u.folder, rows),
      inner: u.hosts.map(block),
      menu: (anchor, at) => folderMenu(anchor, u.folder, at),
    });
    // a dragged folder moves before or after this one; a dragged host goes into it
    blockDrop(box, ["hostfolder", "host"], u.folder, (fromId, after, kind) =>
      kind === "hostfolder" ? moveHostFolder(fromId, { folder: u.folder }, after) : fileHosts([fromId], u.folder),
    );
    return [box];
  });
}
