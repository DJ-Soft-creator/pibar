// The session tabs above the chat panel: browser-like tabs for the open sessions (state.tabs, a map over all hosts
// keyed "hostId|path"). A click activates the session (activate in sessions.ts), the "×" closes it (closeSession);
// "close all" walks a copy of the map. The bar hides itself while no session is open.
//
// The temporary tab name (double-click a tab, SessionMeta.tabName) renames the tab in this bar only – never the
// session itself (no set_session_name, no SessionMeta.name); an empty name removes it again. The name priority here
// is tabName → name → title, tested in sessionTabs.test.ts.
//
// Bar order (orderTabKeys): the keys in the order of their AppConfig.sessionMeta entries – renaming a field never
// changes that order, and keys without a meta entry (not saved yet) stay at the end in their given order. No
// drag & drop: moving a session's list position does not reorder the bar.
//
// Persistence (restoreOpenTabs): openSession marks the tab with SessionMeta.openTab, closeSession clears it. After
// a restart the marked sessions come back as "frozen" entries of the bar: they are NOT put into state.tabs (a tab
// without a live Pi would break the quick bar's "reuse the open tab" path, quickBridge.ts), only shown here. A
// click on such an entry opens the session normally via openSession. So after a restart the bar shows the tabs that
// were open, and one click brings each back to life.
//
// The module stays importable without a DOM (sessionTabs.test.ts): the session actions (activate, closeSession in
// sessions.ts) are loaded on demand, and the colour comes straight from the config instead of sessionGroups.ts,
// whose import chain reaches the chat view.
import { $, h } from "../shared/dom";
import { cleanTitle } from "../shared/format";
import { t } from "../shared/i18n";
import { isPendingKey } from "../shared/pendingSessions";
import { sessionProject } from "../shared/subprojects";
import { isWorking } from "./activity";
import type { SessionTab } from "./sessionTab";
import { state } from "./state";

/**
 * What a tab shows, decoupled from the DOM so the rule can be tested (sessionTabs.test.ts): the marks and the
 * tooltip are computed from plain fields; the caller fills `color` from the session meta.
 */
export interface TabLike {
  key: string;
  /** the name PiBar saved for the session (sessionMeta.name); wins over the title, like the list (displayTitle) */
  name?: string;
  /** the temporary tab name (sessionMeta.tabName); wins over `name` in this bar only */
  tabName?: string;
  title: string;
  cwd: string;
  hostId: string;
  /** Pi is working (live or a run in the background) */
  busy?: boolean;
  /** finished while nobody looked */
  unseen?: boolean;
  /** Pi's run ended with an error */
  failed?: boolean;
}

/** One rendered tab: its marks, whether it is the active one, and the tooltip */
export interface TabDescription {
  key: string;
  /** display title, never empty ("New session" when the session has no name yet) */
  title: string;
  active: boolean;
  busy: boolean;
  unseen: boolean;
  failed: boolean;
  /** "host name · folder", host names resolved through hostName */
  tooltip: string;
  /** host of the session (colour lookup, restored tabs) */
  hostId: string;
  /** working folder of the session (colour lookup, restored tabs) */
  cwd: string;
}

/**
 * Describe every open tab for the bar: which one is active (by its key), which marks it carries (spinner, unread
 * dot, error dot) and the tooltip "host · cwd". Pure – no DOM, no state.
 */
export function tabDescriptions(
  tabs: TabLike[],
  activeKey: string | null,
  hostName: (hostId: string) => string,
  fallbackTitle: string,
): TabDescription[] {
  return tabs.map((tab) => ({
    key: tab.key,
    // the temporary tab name wins over the saved name, which wins over the title – exactly like the rows in the
    // session list (displayTitle in sessionGroups.ts) once the temporary name is gone
    title: tab.tabName?.trim() || tab.name?.trim() || cleanTitle(tab.title) || fallbackTitle,
    active: activeKey !== null && tab.key === activeKey,
    busy: !!tab.busy,
    unseen: !!tab.unseen,
    failed: !!tab.failed,
    tooltip: `${hostName(tab.hostId)} · ${tab.cwd}`,
    hostId: tab.hostId,
    cwd: tab.cwd,
  }));
}

/** Name of a host for the tooltip; an id that is no longer in the config shows as itself */
export function hostNameOf(hostId: string): string {
  return state.config.hosts.find((x) => x.id === hostId)?.name ?? hostId;
}

/** The session meta of a key, without the sessionGroups import chain (that one reaches the chat view) */
function meta(key: string): Record<string, unknown> {
  return (state.config.sessionMeta?.[key] ?? {}) as Record<string, unknown>;
}

/**
 * The bar's order: every key at the position of its sessionMeta entry (insertion order of the settings object –
 * renaming a field never moves an entry), keys without a meta entry keep their given order at the end. Pure.
 */
export function orderTabKeys(keys: string[], metaKeys: string[]): string[] {
  const pos = new Map(metaKeys.map((k, i) => [k, i]));
  return [...keys].sort((a, b) => (pos.get(a) ?? Number.MAX_SAFE_INTEGER) - (pos.get(b) ?? Number.MAX_SAFE_INTEGER));
}

// ---------- Restored tabs (survive a restart of PiBar through SessionMeta.openTab) ----------

/** A tab of the last run that is not open here anymore: shown in the bar, a click opens the session normally */
export interface RestoredTab {
  key: string;
  hostId: string;
  /** session file; "" for a session without a file yet (its placeholder key stays) */
  path: string;
  cwd: string;
  name: string;
  tabName: string;
  /** session without a file yet: openSession takes over its placeholder key */
  pending: boolean;
}

/** The restored tabs of the last run (see restoreOpenTabs); keys currently open are never in here */
let restoredTabs = new Map<string, RestoredTab>();

/**
 * What the bar shows after a restart: for every session whose meta still carries `openTab`, a frozen entry with
 * the host, folder and name from the settings and the loaded session lists. Pure – `findCwd` looks the folder of a
 * session file up (the session lists, then the host's default folder). Tested in sessionTabs.test.ts.
 */
export function restorableTabs(
  metas: Record<string, { openTab?: boolean; cwd?: string; name?: string; tabName?: string }>,
  openKeys: Iterable<string>,
  findCwd: (hostId: string, path: string) => string,
): RestoredTab[] {
  const open = new Set(openKeys);
  const out: RestoredTab[] = [];
  for (const [key, meta] of Object.entries(metas ?? {})) {
    if (!meta?.openTab || open.has(key)) continue;
    const i = key.indexOf("|");
    if (i < 0) continue;
    const hostId = key.slice(0, i);
    const path = key.slice(i + 1);
    const pending = isPendingKey(key);
    const cwd = pending ? (meta.cwd ?? "") : findCwd(hostId, path);
    if (!cwd) continue; // no folder known anywhere: the session cannot be opened from here
    out.push({
      key,
      hostId,
      path: pending ? "" : path,
      cwd,
      name: meta.name ?? "",
      tabName: meta.tabName ?? "",
      pending,
    });
  }
  return out;
}

/**
 * After PiBar started (index.ts, next to restoreLastSession): remember which tabs were open when it closed. They
 * stay frozen (not in state.tabs – see the module head) until a click opens them; redraws the bar.
 */
export function restoreOpenTabs(): void {
  restoredTabs = new Map(
    restorableTabs(
      state.config.sessionMeta ?? {},
      state.tabs.keys(),
      (hostId, path) =>
        state.sessionsByHost.get(hostId)?.find((s) => s.path === path)?.cwd ??
        state.config.hosts.find((x) => x.id === hostId)?.defaultDir ??
        "",
    ).map((r) => [r.key, r]),
  );
  renderSessionTabs();
}

/** Click a frozen tab: open its session normally (openSession), then it is a real tab like any other */
function openRestoredTab(r: RestoredTab): void {
  restoredTabs.delete(r.key);
  void import("./sessions").then(async (m) => {
    try {
      await m.openSession(
        r.hostId,
        r.pending ? null : r.path,
        r.cwd,
        r.name || t("New session"),
        undefined,
        meta(r.key).subproject as string | undefined,
        r.pending ? r.path : undefined,
      );
    } finally {
      renderSessionTabs();
    }
  });
}

/** The temporary tab name (double-click): inline input, Enter = save, Esc = cancel; empty removes the name */
function startRenaming(el: HTMLElement, tab: SessionTab): void {
  const name = el.querySelector<HTMLElement>(".session-tab-name");
  if (!name) return;
  const old = name.textContent ?? "";
  const input = h("input", {
    class: "session-tab-rename",
    value: (meta(tab.key).tabName as string) || old,
    "aria-label": t("Rename tab"),
  }) as HTMLInputElement;
  name.replaceWith(input);
  input.focus();
  input.select();
  let done = false;
  const finish = (save: boolean) => {
    if (done) return;
    done = true;
    if (save) {
      // setMeta drops an empty value, so an empty input removes the temporary name again; it is loaded on demand
      // because its import chain reaches the chat view (see the module head)
      void import("./sessionGroups").then((m) => m.setMeta(tab.key, { tabName: input.value.trim() }));
    }
    renderSessionTabs();
  };
  input.addEventListener("keydown", (e: KeyboardEvent) => {
    e.stopPropagation();
    if (e.key === "Enter") finish(true);
    else if (e.key === "Escape") finish(false);
  });
  input.addEventListener("blur", () => finish(true));
  input.addEventListener("click", (e: Event) => e.stopPropagation());
  input.addEventListener("dblclick", (e: Event) => e.stopPropagation());
}

/**
 * Redraw the tab bar from state.tabs and the restored tabs of the last run (called by renderToolbar after every
 * change of the open sessions, and when a session changes its key). The bar stays hidden while no session is open;
 * the close-all button sits at the far right.
 */
export function renderSessionTabs(): void {
  const el = $("session-tabs");
  const tabs = [...state.tabs.values()];
  // frozen entries of the last run that are not open here anymore (a session opened in the meantime drops out)
  for (const key of [...restoredTabs.keys()]) if (state.tabs.has(key)) restoredTabs.delete(key);
  const live = orderTabKeys(
    tabs.map((tab) => tab.key),
    Object.keys(state.config.sessionMeta ?? {}),
  );
  const frozen = [...restoredTabs.keys()].filter((key) => !state.tabs.has(key));
  const all = [...live, ...frozen];
  el.hidden = all.length === 0;
  const activeKey = state.active?.key ?? null;
  const descs = tabDescriptions(
    all.map((key) => {
      const tab = state.tabs.get(key);
      const r = restoredTabs.get(key);
      const m = meta(key);
      return tab
        ? {
            key: tab.key,
            name: m.name as string | undefined,
            tabName: m.tabName as string | undefined,
            title: tab.title,
            cwd: tab.cwd,
            hostId: tab.hostId,
            busy: isWorking(tab),
            unseen: tab.unseen,
            failed: tab.failed,
          }
        : {
            key,
            name: (m.name as string | undefined) || r?.name,
            tabName: (m.tabName as string | undefined) || r?.tabName,
            title: "",
            cwd: r?.cwd ?? "",
            hostId: r?.hostId ?? key.split("|")[0],
          };
    }),
    activeKey,
    hostNameOf,
    t("New session"),
  );
  const tabEl = (desc: TabDescription): HTMLElement => {
    const key = desc.key;
    const tab = state.tabs.get(key);
    const r = restoredTabs.get(key);
    // the colour of the (sub)project the session lies in, so tabs of one project share their colour like the
    // project headings in the list; a session with its own colour (session menu) keeps it
    const m = meta(key);
    const proj = sessionProject(state.config.projects ?? [], desc.hostId, desc.cwd, {
      subproject: m.subproject as string | undefined,
    });
    const color = proj?.color || (m.color as string) || "";
    const click = () => (tab ? void import("./sessions").then((m) => m.activate(tab)) : r && openRestoredTab(r));
    return h(
      "div",
      {
        class: `session-tab ${desc.active ? "active" : ""} ${color ? `colored c-${color}` : ""} ${r ? "restored" : ""}`,
        title: `${desc.tooltip}${r ? ` · ${t("Not open – click to open")}` : ""}`,
        role: "tab",
        "aria-selected": desc.active ? "true" : "false",
        onclick: click,
        ondblclick: tab ? () => startRenaming(el, tab) : undefined,
      },
      color ? h("span", { class: "cdot session-tab-dot" }) : null,
      h("span", { class: "session-tab-name" }, desc.title),
      desc.busy
        ? h("span", { class: "sess-state busy", title: t("Pi is working …") })
        : desc.failed
          ? h("span", { class: "sess-state failed", title: t("Pi stopped with an error") })
          : desc.unseen
            ? h("span", { class: "sess-state done", title: t("Not read yet") })
            : null,
      tab
        ? h(
            "button",
            {
              class: "icon-btn session-tab-close",
              title: t("Close session"),
              "aria-label": t("Close session"),
              onclick: (e: Event) => {
                e.stopPropagation();
                void import("./sessions").then((m) => m.closeSession(tab));
              },
            },
            "×",
          )
        : null,
    );
  };
  el.replaceChildren(
    ...descs.map((d) => tabEl(d)),
    // the close-all button only while a live tab is open (the bar itself hides when the last tab goes)
    ...(tabs.length
      ? [
          h(
            "button",
            {
              class: "icon-btn session-tabs-close-all",
              title: t("Close all session tabs"),
              "aria-label": t("Close all session tabs"),
              onclick: () => void closeAllSessionTabs(),
            },
            "××",
          ),
        ]
      : []),
  );
}

/**
 * "Close all session tabs": closeSession for every open session. The map is copied first – closeSession removes its
 * tab from state.tabs while the loop runs.
 */
export async function closeAllSessionTabs(): Promise<void> {
  const { closeSession } = await import("./sessions");
  for (const tab of [...state.tabs.values()]) closeSession(tab);
}
