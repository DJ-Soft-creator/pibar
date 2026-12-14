// The session tabs above the chat panel: browser-like tabs for the open sessions (state.tabs, a map over all hosts
// keyed "hostId|path"). A click activates the session (activate in sessions.ts), the "×" closes it (closeSession);
// "close all" walks a copy of the map. The bar hides itself while no session is open.
//
// The module stays importable without a DOM (sessionTabs.test.ts): the session actions (activate, closeSession in
// sessions.ts) are loaded on demand, and the colour comes straight from the config instead of sessionGroups.ts,
// whose import chain reaches the chat view.
import { $, h } from "../shared/dom";
import { cleanTitle } from "../shared/format";
import { t } from "../shared/i18n";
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
    // the saved name of the session wins over its title, exactly like the rows in the session list
    // (displayTitle in sessionGroups.ts): one tab and its list row always show the same name
    title: (tab.name ?? "").trim() || cleanTitle(tab.title) || fallbackTitle,
    active: activeKey !== null && tab.key === activeKey,
    busy: !!tab.busy,
    unseen: !!tab.unseen,
    failed: !!tab.failed,
    tooltip: `${hostName(tab.hostId)} · ${tab.cwd}`,
  }));
}

/** Name of a host for the tooltip; an id that is no longer in the config shows as itself */
export function hostNameOf(hostId: string): string {
  return state.config.hosts.find((x) => x.id === hostId)?.name ?? hostId;
}

/**
 * Redraw the tab bar from state.tabs (called by renderToolbar after every change of the open sessions, and when a
 * session changes its key). The bar stays hidden while no session is open; the close-all button sits at the far
 * right.
 */
export function renderSessionTabs(): void {
  const el = $("session-tabs");
  const tabs = [...state.tabs.values()];
  el.hidden = tabs.length === 0;
  const activeKey = state.active?.key ?? null;
  const descs = tabDescriptions(
    tabs.map((tab) => ({
      key: tab.key,
      name: state.config.sessionMeta?.[tab.key]?.name,
      title: tab.title,
      cwd: tab.cwd,
      hostId: tab.hostId,
      busy: isWorking(tab),
      unseen: tab.unseen,
      failed: tab.failed,
    })),
    activeKey,
    hostNameOf,
    t("New session"),
  );
  const tabEl = (tab: SessionTab, d: TabDescription): HTMLElement => {
    // the colour of the (sub)project the session lies in, so tabs of one project share their colour like the
    // project headings in the list; a session with its own colour (session menu) keeps it
    const proj = sessionProject(state.config.projects ?? [], tab.hostId, tab.cwd, {
      subproject: state.config.sessionMeta?.[tab.key]?.subproject,
    });
    const color = proj?.color || state.config.sessionMeta?.[tab.key]?.color || "";
    return h(
      "div",
      {
        class: `session-tab ${d.active ? "active" : ""} ${color ? `colored c-${color}` : ""}`,
        title: d.tooltip,
        role: "tab",
        "aria-selected": d.active ? "true" : "false",
        onclick: () => void import("./sessions").then((m) => m.activate(tab)),
      },
      color ? h("span", { class: "cdot session-tab-dot" }) : null,
      h("span", { class: "session-tab-name" }, d.title),
      d.busy
        ? h("span", { class: "sess-state busy", title: t("Pi is working …") })
        : d.failed
          ? h("span", { class: "sess-state failed", title: t("Pi stopped with an error") })
          : d.unseen
            ? h("span", { class: "sess-state done", title: t("Not read yet") })
            : null,
      h(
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
      ),
    );
  };
  el.replaceChildren(
    ...tabs.map((tab, i) => tabEl(tab, descs[i])),
    // the close-all button only while a tab is open (the bar itself hides when the last tab goes)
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
