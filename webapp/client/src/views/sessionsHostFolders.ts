// Host folders in the webapp's session list (like src/main/hostFolders.ts): hosts filed in named, collapsible,
// coloured folders, with a sheet per host and per folder. The arrangement belongs to the user (meta_save_places), not
// to the hosts themselves, and syncs with the desktop. Logic: @shared/listFolders and @shared/projects.
import { t } from "@shared/i18n";
import { effectiveCollapsed } from "@shared/listFilter";
import { hostUnits } from "@shared/listFolders";
import { fileInFolder, folderOf, projectFolders, renameFolder } from "@shared/projects";
import type { HostRecord } from "../rest";
import { folderFrame, folderSheet, newFolderModal, renameFolderDialog } from "./sessionsFolders";
import { hostFolderGrip, stepHostBy, stepHostFolderBy } from "./sessionsArrange";
import { data, dropFolderLook, folderClosed, orderedHosts, places, prefs, renameFolderLook, savePlaces } from "./sessionsData";
import type { ListRow } from "./sessionsRows";
import { actionSheet, run } from "./sessionsUi";

const taken = (name: string) =>
  projectFolders(places()).includes(name) ? t("A host folder with this name exists already.") : "";

const fileHosts = (ids: string[], folder: string) => savePlaces(fileInFolder(places(), ids, folder));

/** New folder: a name and the hosts to file in it */
export function newHostFolderDialog(first?: HostRecord) {
  const folders = new Map(places().map((p) => [p.id, folderOf(p)]));
  newFolderModal({
    title: t("New host folder"),
    placeholder: t("e.g. Work or Private"),
    pick: t("Hosts in the folder"),
    hint: t("A folder exists as long as a host is in it."),
    items: orderedHosts().map((x) => ({ id: x.id, name: x.name, where: folders.get(x.id) ?? "", checked: x === first })),
    taken,
    none: t("Choose at least one host for the folder."),
    save: (ids, name) =>
      run(async () => {
        await dropFolderLook("h", name); // a former folder of this name left its colour and state behind
        await fileHosts(ids, name);
      }),
  });
}

/** "⋯" of a host: up, down, into a folder or out of it */
export function hostSheet(host: HostRecord) {
  const list = places();
  const current = folderOf(list.find((p) => p.id === host.id) ?? { id: host.id });
  actionSheet(host.name, [
    { label: t("Move up"), onSelect: () => stepHostBy(host.id, -1) },
    { label: t("Move down"), onSelect: () => stepHostBy(host.id, 1) },
    ...projectFolders(list)
      .filter((f) => f !== current)
      .map((f) => ({ label: t("Into folder {folder}", { folder: f }), onSelect: () => fileHosts([host.id], f) })),
    { label: t("New host folder …"), onSelect: () => newHostFolderDialog(host) },
    ...(current ? [{ label: t("Out of folder {folder}", { folder: current }), onSelect: () => fileHosts([host.id], "") }] : []),
  ]);
}

/** Another name for a host folder ("" dissolves it); colour and state go along */
async function renameTo(from: string, to: string) {
  await renameFolderLook("h", from, to);
  await savePlaces(renameFolder(places(), from, to));
}

function hostFolderSheet(name: string) {
  folderSheet("h", name, [
    {
      label: t("Rename …"),
      onSelect: () => renameFolderDialog(t("Rename host folder"), name, taken, (v) => run(() => renameTo(name, v))),
    },
    { label: t("Move up"), onSelect: () => stepHostFolderBy(name, -1) },
    { label: t("Move down"), onSelect: () => stepHostFolderBy(name, 1) },
    {
      label: t("Dissolve folder"),
      desc: t("The hosts stay, only without a folder."),
      danger: true,
      onSelect: () => renameTo(name, ""),
    },
  ]);
}

/** The host blocks of the list, filed in their folders; `block` gives null for a host with nothing to show */
export function hostBlocks(
  hosts: HostRecord[],
  block: (host: HostRecord) => HTMLElement | null,
  rowsOf: (host: HostRecord) => ListRow[],
): HTMLElement[] {
  const p = prefs();
  return hostUnits(hosts, data.meta.places).flatMap((u) => {
    const blocks = u.hosts.map(block).filter((x): x is HTMLElement => !!x);
    if (!u.folder || !blocks.length) return blocks;
    const rows = u.hosts.flatMap(rowsOf);
    return [
      folderFrame({
        kind: "h",
        name: u.folder,
        count: u.hosts.length,
        countTitle: t("Hosts"),
        rows,
        // a set filter opens a folder with hits, like a host
        closed: effectiveCollapsed(folderClosed("h", u.folder), rows.length > 0, p.filter, p.colors),
        blocks,
        grip: (box) => hostFolderGrip(box, u.folder),
        sheet: () => hostFolderSheet(u.folder),
      }),
    ];
  });
}
