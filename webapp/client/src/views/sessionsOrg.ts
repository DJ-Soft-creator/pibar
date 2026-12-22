// Organisation of the session list (tasks H2–H4, like src/main/sessionGroups.ts, projects.ts and cleanup.ts): group
// sheet (rename, colour, delete), the folder picker over list_dirs (the project dialog is in sessionsProjectDialog.ts),
// "tidy up" into the archive with undo, and the view sheet (order, sections, filter, colour filter).
import { api, type DirListing, type SessionGroup } from "@shared/api";
import { errMsg, h, openModal, toast } from "@shared/dom";
import { icon } from "@shared/icons";
import { shortPath } from "@shared/format";
import { t, type Msg } from "@shared/i18n";
import { COLORS, colorLabel } from "@shared/sessionColors";
import { toggledColors } from "@shared/listFilter";
import { state } from "../state";
import { button } from "../ui";
import { newFolderDialog as newHostDirDialog } from "./filesActions";
import { data, deleteGroup, metaOf, prefs, saveGroup, setPrefs, type ListPrefs } from "./sessionsData";
import { newFolderDialog } from "./sessionsFolders";
import { newHostFolderDialog } from "./sessionsHostFolders";
import { projectDialog } from "./sessionsProjectDialog";
import { ARCHIVE } from "./sessionsRows";
import { archiveKeys, newGroup } from "./sessionsSheet";
import { setSelecting } from "./sessionsSelect";
import { actionSheet, colorSheet, run, textPrompt, type SheetItem } from "./sessionsUi";

// ---------------------------------------------------------------- groups (H2)

export function groupSheet(g: SessionGroup) {
  const items: SheetItem[] = [
    {
      label: t("Rename …"),
      onSelect: async () => {
        const name = await textPrompt(t("Rename group"), t("Name"), g.name);
        if (name) await saveGroup({ ...g, name });
      },
    },
    {
      label: t("Colour"),
      desc: g.color ? colorLabel(g.color, data.labels) : t("No colour"),
      color: g.color,
      onSelect: () => colorSheet(t("Colour of the group"), g.color, (color) => saveGroup({ ...g, color })),
    },
    {
      label: g.collapsed ? t("Open by default") : t("Closed by default"),
      desc: t("For everybody; each of your blocks keeps its own choice once you open or close it"),
      onSelect: () => saveGroup({ ...g, collapsed: !g.collapsed }),
    },
    { label: t("New group …"), onSelect: () => newGroup().then(() => undefined) },
    {
      label: t("Delete group"),
      desc: t("The sessions stay, only without a group."),
      danger: true,
      onSelect: () => deleteGroup(g.id),
    },
  ];
  actionSheet(g.name, items);
}

// ---------------------------------------------------------------- projects (H3)

/**
 * Folder picker over list_dirs (the files area's command): shows the folders of a host, ".." goes up, "New folder"
 * creates one in the shown folder (create_dir) and opens it. When the host cannot list folders (command missing,
 * error), the caller keeps the text field.
 */
export async function pickFolder(hostId: string, start: string): Promise<string | null> {
  let listing: DirListing;
  try {
    listing = await api.listDirs(hostId, start || "~");
  } catch (e) {
    toast(`${t("Folders cannot be listed")}: ${errMsg(e)}`, "err");
    return null;
  }
  return new Promise((resolve) => {
    let picked: string | null = null;
    const body = h("div", { class: "sl-folders" });
    const close = openModal(
      t("Choose folder"),
      body,
      [
        button(t("Cancel"), () => close()),
        button(
          t("Choose this folder"),
          () => {
            picked = shortPath(listing.path);
            close();
          },
          "primary",
        ),
      ],
      () => resolve(picked),
      "sl-modal",
    );
    const show = () => {
      const up = listing.path.replace(/\/[^/]+\/?$/, "") || "/";
      body.replaceChildren(
        h("p", { class: "sl-folder-path mono" }, shortPath(listing.path) || "/"),
        h(
          "div",
          { class: "sl-sheet-list" },
          h(
            "button",
            { type: "button", class: "sl-sheet-item", onclick: () => newHostDirDialog(hostId, listing.path, (p) => void go(p)) },
            icon("plus", 16),
            ` ${t("New folder")}`,
          ),
          listing.path !== "/" ? h("button", { type: "button", class: "sl-sheet-item", onclick: () => go(up) }, icon("up", 16), " ..") : null,
          ...listing.dirs.map((d) =>
            h("button", { type: "button", class: "sl-sheet-item", onclick: () => go(`${listing.path.replace(/\/$/, "")}/${d}`) }, icon("folder", 16), ` ${d}`),
          ),
          listing.dirs.length ? null : h("p", { class: "hint" }, t("No folders in here")),
        ),
      );
    };
    const go = async (path: string) => {
      try {
        listing = await api.listDirs(hostId, path);
        show();
      } catch (e) {
        toast(errMsg(e), "err");
      }
    };
    show();
  });
}

// the project dialog and sheet: sessionsProjectDialog.ts

// ---------------------------------------------------------------- tidy up (H4)

const DAY = 86_400_000;

/** Keys that "tidy up" would archive: shown hosts, not archived yet, pinned/grouped only when asked, never working */
export function cleanupCandidates(o: { olderThanDays: number; grouped: boolean; pinned: boolean }, now = Date.now()): string[] {
  const host = prefs().host;
  const out: string[] = [];
  for (const hst of state.hosts) {
    if (host && hst.id !== host) continue;
    for (const s of state.sessions.get(hst.id) ?? []) {
      const key = `${hst.id}|${s.path}`;
      const m = metaOf(key);
      if (m.group === ARCHIVE || data.working.has(key)) continue;
      if (m.pinned && !o.pinned) continue;
      if (m.group && !o.grouped) continue;
      const ts = (s.modified ?? 0) * 1000 || Date.parse(s.timestamp);
      if (o.olderThanDays && ts && now - ts < o.olderThanDays * DAY) continue;
      out.push(key);
    }
  }
  return out;
}

export function cleanupDialog() {
  const age = h(
    "select",
    {},
    h("option", { value: "0" }, t("all sessions")),
    h("option", { value: "1" }, t("older than 1 day")),
    h("option", { value: "7", selected: true }, t("older than 1 week")),
    h("option", { value: "30" }, t("older than 1 month")),
  );
  const grouped = h("input", { type: "checkbox", checked: true });
  const pinned = h("input", { type: "checkbox" });
  const count = h("p", { class: "sl-cleanup-count" });
  const opts = () => ({ olderThanDays: Number(age.value), grouped: grouped.checked, pinned: pinned.checked });
  const go = button(
    t("Move to archive"),
    () => {
      const keys = cleanupCandidates(opts());
      close();
      run(() => archiveKeys(keys));
    },
    "primary",
  );
  const update = () => {
    const n = cleanupCandidates(opts()).length;
    count.textContent = n ? t("{n} sessions go into the archive.", { n }) : t("Nothing to tidy up with these settings.");
    go.disabled = !n;
  };
  for (const el of [age, grouped, pinned]) el.addEventListener("change", update);
  update();
  const close = openModal(
    t("Tidy up sessions"),
    h(
      "div",
      { class: "form" },
      h("label", { class: "field" }, h("span", { class: "field-label" }, t("Sessions")), age),
      h("label", { class: "check" }, grouped, t("also sessions in other groups")),
      h("label", { class: "check" }, pinned, t("also pinned sessions")),
      count,
      h(
        "p",
        { class: "hint" },
        t("The archive is a collapsed group at the end of the list; nothing is deleted. Sessions where Pi is working stay."),
      ),
    ),
    [button(t("Cancel"), () => close()), go],
  );
}

// ---------------------------------------------------------------- view sheet

/** Order, sections, filter and colour filter of the list, plus the organisation actions */
export function viewSheet() {
  const p = prefs();
  const set = (patch: Partial<ListPrefs>) => () => setPrefs(patch);
  const sorts: [ListPrefs["sort"], Msg][] = [
    ["activity", "Last activity"],
    ["created", "Created"],
    ["name", "Name"],
    ["folder", "Folder"],
    ["own", "Own order"],
  ];
  const sections: [ListPrefs["sections"], Msg][] = [
    ["date", "Date"],
    ["folder", "Folder"],
    ["none", "No sections"],
  ];
  const heading = (text: string) => h("h4", { class: "sl-sheet-heading" }, text);
  const body = h("div", { class: "sl-sheet" });
  const close = openModal(t("View"), body, [button(t("Close"), () => close())], undefined, "sl-modal");
  /** `reopen`: the sheet comes back with the new state, so several view settings can be changed in one go */
  const rows = (items: SheetItem[], reopen = true) => {
    const list = h("div", { class: "sl-sheet-list" });
    for (const it of items) {
      list.append(
        h(
          "button",
          {
            type: "button",
            class: `sl-sheet-item ${it.selected ? "selected" : ""} ${it.danger ? "danger" : ""}`,
            onclick: () => {
              close();
              run(it.onSelect);
              if (reopen) viewSheet();
            },
          },
          it.color !== undefined ? h("span", { class: `sl-dot ${it.color ? `c-${it.color}` : "none"}` }) : null,
          h("span", { class: "sl-sheet-label" }, it.label, it.desc ? h("small", {}, it.desc) : null),
          it.selected ? h("span", { class: "sl-sheet-check", "aria-hidden": "true" }, "✓") : null,
        ),
      );
    }
    return list;
  };
  const toggleColor = (c: string) => () => setPrefs({ colors: toggledColors(p.colors, c) });
  const action = (label: string, fn: () => void): SheetItem => ({ label, onSelect: fn });
  body.append(
    heading(t("Sort by")),
    rows(
      sorts.map(([v, l]) => ({
        label: t(l),
        ...(v === "own" ? { desc: t("Drag a session by its grip ≡ or move it in its sheet") } : {}),
        selected: p.sort === v,
        onSelect: set({ sort: v }),
      })),
    ),
    heading(t("Sections")),
    rows(sections.map(([v, l]) => ({ label: t(l), selected: p.sections === v, onSelect: set({ sections: v }) }))),
    heading(t("Show")),
    rows([
      { label: t("Everything"), selected: p.filter === "all" && !p.colors.length, onSelect: set({ filter: "all", colors: [] }) },
      { label: t("Only what I am working on"), selected: p.filter === "active", onSelect: set({ filter: "active" }) },
    ]),
    heading(t("Colour")),
    rows([
      {
        label: t("Every colour"),
        desc: t("Projects can name colours themselves; the filter matches the colour itself"),
        selected: !p.colors.length,
        onSelect: set({ colors: [] }),
      },
      ...COLORS.map((c) => ({ label: colorLabel(c, data.labels), color: c, selected: p.colors.includes(c), onSelect: toggleColor(c) })),
      { label: t("Without colour"), color: "", selected: p.colors.includes("none"), onSelect: toggleColor("none") },
    ]),
    heading(t("Organise")),
    rows([
      action(t("Select sessions …"), () => setSelecting(true)),
      action(t("New group …"), () => void newGroup().catch((e: unknown) => toast(errMsg(e), "err"))),
      action(t("New project …"), () => projectDialog()),
      action(t("New project folder …"), () => newFolderDialog()),
      ...(state.hosts.length > 1 ? [action(t("New host folder …"), () => newHostFolderDialog())] : []),
      action(t("Tidy up sessions"), () => cleanupDialog()),
    ], false),
  );
}
