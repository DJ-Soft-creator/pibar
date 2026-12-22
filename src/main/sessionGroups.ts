// Session organisation in the left column: own names, pins, colours and coloured groups, plus the context menus
// of sessions, groups and a multi-selection (src/main/sessionSelect.ts). Stored in AppConfig.sessionMeta (key "<hostId>|<sessionPath>") and AppConfig.groups.
import { api, type NotifySetting, SessionGroup, SessionMeta } from "../shared/api";
import { copyText, h, errMsg, openModal, toast } from "../shared/dom";
import { cleanTitle } from "../shared/format";
import { t } from "../shared/i18n";
import { renderToolbar } from "./chatView";
import { COLORS, colorLabel, colorLegend, colorTitle } from "../shared/sessionColors";
import { MenuEntry, openMenu } from "./menu";
import { reminderDialog, reminderFor } from "./reminders";
import type { SessionTab } from "./sessionTab";
import { selection } from "./sessionSelect";
import { exportDialog } from "./sessionExport";
import { copySessionDialog } from "./sessionCopy";
import { closeSession, loadSessions, renderHosts } from "./sessions";
import { MAX_PARALLEL, SUBAGENT_LIMITS } from "../shared/llmLimits";
import { installSubsession, subagentDialog } from "./subagents";
import { notifyFor } from "../shared/barTarget";
import { colorLabelsFor, colorLabelsForKeys, projectForSession, subprojectEntries } from "./subprojects";
import { placeTabs, renderSessionTabs } from "./sessionTabs";
import { saveConfig, state } from "./state";
import { refreshTermTabs } from "./terminal";
import { isPendingKey } from "../shared/pendingSessions";

/**
 * Name shown for a colour: the user's description (Settings → Session colours, or `labels` of a session's project,
 * src/main/subprojects.ts colorLabelsFor), otherwise the built-in name
 */
export function colorName(c: string, labels = state.config.ui.sessionColorLabels): string {
  return colorLabel(c, labels);
}

/** Tooltip of a swatch: "Urgent (Red)" with a description, otherwise just the name */
function swatchTitle(c: string, labels = state.config.ui.sessionColorLabels): string {
  return colorTitle(c, labels);
}

/** Legend under the swatches: only colours with a description */
function swatchLegend(labels = state.config.ui.sessionColorLabels): { color: string; label: string }[] {
  return colorLegend(labels);
}

export function metaOf(key: string): SessionMeta {
  return state.config.sessionMeta?.[key] ?? {};
}

/** Change a session's meta; empty values are dropped so the config stays small */
export function setMeta(key: string, patch: SessionMeta) {
  const all = (state.config.sessionMeta ??= {});
  const m: SessionMeta = { ...all[key], ...patch };
  for (const k of Object.keys(m) as (keyof SessionMeta)[]) if (!m[k]) delete m[k];
  if (Object.keys(m).length) all[key] = m;
  else delete all[key];
  if (patch.tabPin) placeTabs();
  saveConfig();
  refreshTermTabs();
  renderHosts();
  if (touchesTabBar(patch)) renderSessionTabs();
}

/** A change the session tab bar shows (pin, place, temporary name) */
function touchesTabBar(patch: SessionMeta): boolean {
  return "tabPin" in patch || "tabPos" in patch || "tabName" in patch;
}

/** Same change for several sessions, saved and rendered once */
export function setMetaMany(keys: string[], patch: SessionMeta) {
  const all = (state.config.sessionMeta ??= {});
  for (const key of keys) {
    const m: SessionMeta = { ...all[key], ...patch };
    for (const k of Object.keys(m) as (keyof SessionMeta)[]) if (!m[k]) delete m[k];
    if (Object.keys(m).length) all[key] = m;
    else delete all[key];
  }
  if (patch.tabPin) placeTabs();
  saveConfig();
  refreshTermTabs();
  renderHosts();
  if (touchesTabBar(patch)) renderSessionTabs();
}

/**
 * Save the order the user dragged ("Own order" in the session list): every given session gets its place in steps of 10,
 * the `moved` ones also take the group and pin state of the row they were dropped on. One save, one render.
 */
export function applyOrder(keys: string[], moved: string[] = [], patch: SessionMeta = {}) {
  const all = (state.config.sessionMeta ??= {});
  keys.forEach((key, i) => {
    const m = (all[key] ??= {});
    m.order = (i + 1) * 10;
    if (moved.includes(key)) Object.assign(m, patch);
  });
  saveConfig();
  renderHosts();
}

export function groups(): SessionGroup[] {
  return (state.config.groups ??= []);
}

/**
 * Session is on screen: drop its "unread" mark. `unseen` (Pi finished while you looked elsewhere) lives on the tab,
 * the mark in the session meta – written by "Mark as unread" and by every run that settled unseen – survives a
 * restart, so opening the session has to clear this one.
 */
export function clearUnread(key: string) {
  if (metaOf(key).unread) setMeta(key, { unread: false });
}

/** Title shown in the list: own name, otherwise Pi's name or first message */
export function displayTitle(key: string, fallback: string): string {
  return metaOf(key).name?.trim() || fallback;
}

/** What "Default" in the session menu means right now: the setting that counts without the session's own value
 * (spec 2.7 – notifyFor, the same place activity.ts uses): the project's, else ui.notifyDone */
function notifySettingDesc(key: string, hostId: string, cwd: string): string {
  const list = state.config.projects ?? [];
  const eff = notifyFor(
    undefined, // what "Standard" means: the project's setting, not the session's own override
    projectForSession(hostId, cwd, key),
    list,
    state.config.ui.notifyDone !== false ? "on" : "off",
  );
  return eff === "on" ? t("Currently: on") : eff === "off" ? t("Currently: off") : t("Currently: as configured");
}

// ---------- Dialogs ----------

export function textDialog(title: string, label: string, value: string, ok: (v: string) => void, hint = "") {
  const input = h("input", { type: "text", value }) as HTMLInputElement;
  const done = () => {
    close();
    ok(input.value.trim());
  };
  input.addEventListener("keydown", (e) => e.key === "Enter" && done());
  const close = openModal(
    title,
    h(
      "div",
      {},
      h("div", { class: "row" }, h("label", {}, label), input),
      hint ? h("p", { class: "hint" }, hint) : null,
    ),
    [
      h("button", { class: "ghost", onclick: () => close() }, t("Cancel")),
      h("button", { class: "primary", onclick: done }, t("Save")),
    ],
  );
  setTimeout(() => (input.focus(), input.select()), 0);
}

export interface SessionRef {
  hostId: string;
  /** Session file; "" for a new session that is not saved yet */
  path: string;
  title: string;
  cwd: string;
  tab?: SessionTab;
  /** Settings key of a persistent placeholder (no tab, no file yet): "<hostId>|new-…" (pendingSessions.ts) */
  key?: string;
}

/**
 * Key of a session in the settings (name, colour, group, …): "<hostId>|<sessionPath>". A session without a file yet
 * is kept under the key of its tab or its placeholder entry, so it can be organised right away, before the first message.
 */
export function refKey(s: SessionRef): string {
  return s.tab?.key ?? s.key ?? `${s.hostId}|${s.path}`;
}

/** Rename: own name in PiBar; an open session also tells Pi (set_session_name), so the name is in the file */
export function renameDialog(s: SessionRef) {
  const key = refKey(s);
  textDialog(
    t("Rename session"),
    t("Name"),
    displayTitle(key, s.title),
    async (name) => {
      // saved sessions and persistent placeholders keep the name in their meta right away
      if (s.path || isPendingKey(key)) setMeta(key, { name });
      if (s.tab?.alive && name) {
        try {
          await api.pi(s.tab.handle, { type: "set_session_name", name });
          s.tab.title = name;
        } catch (e) {
          if (!s.path) toast(`${t("Rename session")}: ${errMsg(e)}`, "err");
        }
      }
      refreshTermTabs();
      renderHosts();
      renderToolbar();
    },
    t("Empty = name from Pi or the first message."),
  );
}

export function newGroupDialog(then?: (g: SessionGroup) => void) {
  textDialog(t("New group"), t("Name"), "", (name) => {
    if (!name) return;
    const used = new Set(groups().map((g) => g.color));
    const g: SessionGroup = {
      id: `g${Date.now()}`,
      name,
      color: COLORS.find((c) => !used.has(c)) ?? "blue",
      collapsed: false,
    };
    groups().push(g);
    saveConfig();
    then?.(g);
    renderHosts();
  });
}

// ---------- Context menus ----------

/** Group entries for one or more sessions; moving into a group also unpins */
function groupEntries(keys: string[]): MenuEntry[] {
  const cur = keys.length === 1 ? (metaOf(keys[0]).group ?? "") : null;
  return [
    ...groups().map((g) => ({
      label: g.name,
      color: g.color,
      selected: cur === g.id,
      onSelect: () => setMetaMany(keys, { group: g.id, pinned: false }),
    })),
    { label: t("No group"), selected: cur === "", onSelect: () => setMetaMany(keys, { group: "" }) },
    {
      label: t("New group …"),
      onSelect: () => newGroupDialog((g) => setMetaMany(keys, { group: g.id, pinned: false })),
    },
  ];
}

export function groupPickerMenu(anchor: HTMLElement, keys: string[]) {
  openMenu(anchor, [{ heading: t("Move to group") }, ...groupEntries(keys)]);
}

export function colorMenu(anchor: HTMLElement, keys: string[]) {
  const colors = new Set(keys.map((k) => metaOf(k).color ?? ""));
  const labels = colorLabelsForKeys(keys);
  openMenu(anchor, [
    { heading: t("Colour") },
    {
      colors: true,
      current: colors.size === 1 ? [...colors][0] : "-",
      title: (c) => swatchTitle(c, labels),
      legend: swatchLegend(labels),
      onPick: (color) => setMetaMany(keys, { color }),
    },
  ]);
}

// ---------- Close and delete several sessions ----------

function splitKey(key: string): { hostId: string; path: string } {
  const i = key.indexOf("|");
  return { hostId: key.slice(0, i), path: key.slice(i + 1) };
}

/** Only a session that Pi has saved has a file on the host that could be deleted (a pending key never has one) */
function savedKey(key: string): boolean {
  const tab = state.tabs.get(key);
  if (tab) return !!tab.sessionPath;
  return !!splitKey(key).path && !isPendingKey(key);
}

/** Title for confirmations: own name, Pi's name or first message */
function titleOf(key: string): string {
  const { hostId, path } = splitKey(key);
  const s = state.sessionsByHost.get(hostId)?.find((x) => x.path === path);
  const fallback = isPendingKey(key) ? t("New session") : path.split("/").pop() || path;
  return cleanTitle(displayTitle(key, s?.name || s?.title || state.tabs.get(key)?.title || fallback));
}

/** Confirmation with a short list of the affected sessions */
function confirmDialog(title: string, text: string, keys: string[], okLabel: string, ok: () => void) {
  const max = 8;
  const close = openModal(
    title,
    h(
      "div",
      {},
      h("p", {}, text),
      h(
        "ul",
        { class: "confirm-list" },
        ...keys.slice(0, max).map((k) => h("li", {}, titleOf(k))),
        keys.length > max ? h("li", { class: "muted" }, t("… and {n} more", { n: keys.length - max })) : null,
      ),
    ),
    [
      h("button", { class: "ghost", onclick: () => close() }, t("Cancel")),
      h(
        "button",
        {
          class: "danger-solid",
          onclick: () => {
            close();
            ok();
          },
        },
        okLabel,
      ),
    ],
  );
}

/** Close the open sessions among `keys`; asks first when it is more than one */
export function closeSessionsDialog(keys: string[]) {
  const open = keys.filter((k) => state.tabs.get(k)?.alive);
  const run = () => open.forEach((k) => closeSession(state.tabs.get(k)!));
  if (open.length <= 1) return run();
  confirmDialog(
    t("Close {n} sessions?", { n: open.length }),
    t("The Pi processes end; the sessions stay in the list and can be reopened."),
    open,
    t("Close {n} sessions", { n: open.length }),
    run,
  );
}

/** Delete sessions for good (session files on the host, placeholders from the config), after asking */
export function deleteSessionsDialog(keys: string[]) {
  keys = keys.filter((k) => savedKey(k) || isPendingKey(k));
  if (!keys.length) return;
  const n = keys.length;
  const anyPending = keys.some((k) => !savedKey(k));
  confirmDialog(
    n === 1 ? t("Delete session?") : t("Delete {n} sessions?", { n }),
    anyPending
      ? t(
          "Sessions without a message are removed from the list; saved session files are deleted on the host. This cannot be undone.",
        )
      : t("The session files are deleted on the host. This cannot be undone."),
    keys,
    n === 1 ? t("Delete") : t("Delete {n} sessions", { n }),
    () => deleteSessions(keys),
  );
}

async function deleteSessions(keys: string[]) {
  // stop running Pi processes first, they would write the file again
  for (const k of keys) {
    const tab = state.tabs.get(k);
    if (tab) closeSession(tab);
  }
  // sessions without a file: their persistent placeholder (meta, folders, selection) goes, nothing on the host
  const pending = keys.filter((k) => !savedKey(k));
  for (const k of pending) {
    delete state.config.sessionMeta?.[k];
    delete state.config.sessionFolders[k];
    selection.delete(k);
  }
  const byHost = new Map<string, string[]>();
  for (const k of keys.filter(savedKey)) {
    const { hostId, path } = splitKey(k);
    byHost.set(hostId, [...(byHost.get(hostId) ?? []), path]);
  }
  let deleted = 0;
  for (const [hostId, paths] of byHost) {
    try {
      deleted += await api.deleteSessions(hostId, paths);
      // forget names, groups, reminders and extra folders of the deleted sessions
      for (const p of paths) {
        const key = `${hostId}|${p}`;
        delete state.config.sessionMeta?.[key];
        delete state.config.sessionFolders[key];
        selection.delete(key);
      }
      state.config.reminders = state.config.reminders.filter((r) => !(r.hostId === hostId && paths.includes(r.path)));
    } catch (e) {
      toast(`${t("Delete")}: ${errMsg(e)}`, "err");
    }
    loadSessions(hostId);
  }
  saveConfig();
  renderHosts();
  const gone = deleted + pending.length;
  if (gone) toast(gone === 1 ? t("Session deleted") : t("{n} sessions deleted", { n: gone }));
}

/** Context menu for several selected sessions */
export function bulkMenu(keys: string[]): MenuEntry[] {
  const allPinned = keys.every((k) => metaOf(k).pinned);
  const open = keys.map((k) => state.tabs.get(k)).filter((x) => x?.alive);
  const bulkLabels = colorLabelsForKeys(keys);
  return [
    { heading: t("{n} selected", { n: keys.length }) },
    { label: allPinned ? t("Unpin") : t("Pin to top"), onSelect: () => setMetaMany(keys, { pinned: !allPinned }) },
    { label: t("Mark as unread"), onSelect: () => setMetaMany(keys, { unread: true }) },
    { separator: true },
    { heading: t("Colour") },
    {
      colors: true,
      current: "-",
      title: (c) => swatchTitle(c, bulkLabels),
      legend: swatchLegend(bulkLabels),
      onPick: (color) => setMetaMany(keys, { color }),
    },
    { separator: true },
    { heading: t("Move to group") },
    ...groupEntries(keys),
    { separator: true },
    ...(open.length
      ? [
          {
            label: t("Close {n} open sessions", { n: open.length }),
            onSelect: () => closeSessionsDialog(keys),
          },
        ]
      : []),
    ...(keys.some((k) => savedKey(k) || isPendingKey(k))
      ? [
          {
            label: t("Delete {n} sessions …", { n: keys.length }),
            danger: true,
            onSelect: () => deleteSessionsDialog(keys),
          },
        ]
      : []),
    { separator: true },
    {
      label: t("Clear selection (Esc)"),
      onSelect: () => {
        selection.clear();
        renderHosts();
      },
    },
  ];
}

/** Label of a limit of "Subagents at once" (settings and session menu) */
export function subagentLimitLabel(n: number): string {
  if (n <= 1) return t("One after another");
  if (n >= MAX_PARALLEL) return t("No limit");
  return t("{n} at the same time", { n });
}

/** Right click or "⋯" on a session (on a selected one: actions for the whole selection) */
export function sessionMenu(anchor: HTMLElement, s: SessionRef, at?: { x: number; y: number }) {
  const key = refKey(s);
  if (selection.has(key) && selection.size > 1) return openMenu(anchor, bulkMenu([...selection]), "right", at);
  const m = metaOf(key);
  const saved = !!s.path;
  // colour names of the session's project (its own over those of the settings)
  const labels = colorLabelsFor(s.hostId, s.cwd, key);
  // name, pin, colour and group work from the start, also for a session without a file (see refKey)
  const entries: MenuEntry[] = [
    { label: t("Rename …"), onSelect: () => renameDialog(s) },
    { label: m.pinned ? t("Unpin") : t("Pin to top"), onSelect: () => setMeta(key, { pinned: !m.pinned }) },
    // the tab bar above the chat shows only the sessions pinned as a tab (sessionTabs.ts)
    {
      label: m.tabPin ? t("Unpin tab") : t("Pin as tab"),
      onSelect: () => setMeta(key, m.tabPin ? { tabPin: false, tabPos: 0 } : { tabPin: true }),
    },
    // marks the row until the session is opened (opening it clears the mark again); "read" also drops the
    // transient mark of a run that finished while you looked elsewhere
    m.unread || state.tabs.get(key)?.unseen
      ? {
          label: t("Mark as read"),
          onSelect: () => {
            const tab = state.tabs.get(key);
            if (tab) tab.unseen = false;
            setMeta(key, { unread: false });
          },
        }
      : { label: t("Mark as unread"), onSelect: () => setMeta(key, { unread: true }) },
    { separator: true },
    // notification of this session (spec 2.7): "standard" clears the override, so the project decides again
    { heading: t("Notify") },
    ...([undefined, "on", "off"] as (NotifySetting | undefined)[]).map((v): MenuEntry => ({
      label: v === undefined ? t("Default") : t(v === "on" ? "On" : "Off"),
      desc: v === undefined ? notifySettingDesc(key, s.hostId, s.cwd) : undefined,
      selected: m.notify === v,
      onSelect: () => setMeta(key, { notify: v }),
    })),
    { separator: true },
    // a subagent of its own: an agent of the host works in a child session under this one (src/main/subagents.ts)
    ...(s.tab?.alive ? [{ label: t("New subagent …"), onSelect: () => s.tab && subagentDialog(s.tab) }] : []),
    // the subsession extension: the model can then start subagents as sessions of their own ("subsession" tool)
    // shown also when it is loaded: installing again brings the version of this PiBar to the host
    ...(s.tab?.alive && !s.tab.detached && s.tab.commands.length
      ? [
          {
            label: s.tab.subsessionAvailable()
              ? t("Update subsession extension …")
              : t("Install subsession extension …"),
            desc: t("Subagents as sessions of their own – the session restarts once"),
            onSelect: () => s.tab && void installSubsession(s.tab),
          },
        ]
      : []),
    // how many subagents of this session work at once – also for a closed session (kept in its meta)
    { heading: t("Subagents at once") },
    ...[undefined, ...SUBAGENT_LIMITS].map((n): MenuEntry => ({
      label: n === undefined ? t("As in the settings") : subagentLimitLabel(n),
      selected: m.parallel === n,
      onSelect: () => {
        setMeta(key, { parallel: n });
        void state.tabs.get(key)?.applySubsessionLimit();
      },
    })),
    { separator: true },
    { heading: t("Colour") },
    {
      colors: true,
      current: m.color ?? "",
      title: (c) => swatchTitle(c, labels),
      legend: swatchLegend(labels),
      onPick: (color) => setMeta(key, { color }),
    },
    { separator: true },
    { heading: t("Move to group") },
    ...groupEntries([key]),
    ...subprojectEntries(key, s.hostId, s.cwd),
  ];
  if (saved)
    entries.push(
      { separator: true },
      {
        label: reminderFor(key) ? t("Change reminder") : t("Remind me later"),
        onSelect: () => reminderDialog({ hostId: s.hostId, path: s.path, cwd: s.cwd, title: s.title }),
      },
      {
        label: t("Export …"),
        desc: t("JSON or CSV for machine evaluation"),
        onSelect: () => exportDialog(s),
      },
      {
        label: t("Copy session …"),
        desc: t("New session with the same history and its own name"),
        onSelect: () => copySessionDialog(s),
      },
    );
  // the id of an open tab comes from Pi itself; a closed session has it in the host's session list (file header)
  const sessionId = s.tab?.sessionId || state.sessionsByHost.get(s.hostId)?.find((x) => x.path === s.path)?.id || "";
  if (sessionId)
    entries.push({
      label: t("Copy session ID"),
      desc: sessionId,
      onSelect: () => void copyText(sessionId).then(() => toast(t("Copied"))),
    });
  if (s.tab?.bg)
    entries.push({
      label: t("Stop the run in the background"),
      danger: true,
      onSelect: () => void s.tab!.stopBackground(),
    });
  if (s.tab?.alive) entries.push({ label: t("Close session (⌘W)"), onSelect: () => closeSession(s.tab!) });
  // saved sessions delete their file; a session without a file is only removed by this explicit entry
  if (saved || isPendingKey(key))
    entries.push(
      { separator: true },
      { label: t("Delete …"), danger: true, onSelect: () => deleteSessionsDialog([key]) },
    );
  openMenu(anchor, entries, "right", at);
}

/** Right click or "⋯" on a group header */
export function groupMenu(anchor: HTMLElement, g: SessionGroup, at?: { x: number; y: number }) {
  openMenu(
    anchor,
    [
      {
        label: t("Rename …"),
        onSelect: () =>
          textDialog(t("Rename group"), t("Name"), g.name, (name) => {
            if (!name) return;
            g.name = name;
            saveConfig();
            renderHosts();
          }),
      },
      { heading: t("Colour") },
      {
        colors: true,
        current: g.color,
        title: swatchTitle,
        legend: swatchLegend(),
        onPick: (color) => {
          g.color = color;
          saveConfig();
          renderHosts();
        },
      },
      { separator: true },
      { label: t("New group …"), onSelect: () => newGroupDialog() },
      {
        label: t("Delete group"),
        desc: t("The sessions stay, only without a group."),
        onSelect: () => {
          state.config.groups = groups().filter((x) => x.id !== g.id);
          for (const m of Object.values(state.config.sessionMeta ?? {})) if (m.group === g.id) delete m.group;
          saveConfig();
          renderHosts();
        },
      },
    ],
    "right",
    at,
  );
}

/**
 * Collapse state of groups per block of the list (a host or a project): "<block>|<group id>" → closed. Blocks without
 * an entry start as the group was created (the archive starts closed).
 */
function groupCollapse(): Record<string, boolean> {
  return (state.config.ui.groupCollapsed ??= {});
}

/** A group is closed in this block of the list (see `toggleGroup`) */
export function groupCollapsed(block: string, g: SessionGroup): boolean {
  return groupCollapse()[`${block}|${g.id}`] ?? g.collapsed;
}

export function toggleGroup(block: string, g: SessionGroup) {
  groupCollapse()[`${block}|${g.id}`] = !groupCollapsed(block, g);
  saveConfig();
  renderHosts();
}
