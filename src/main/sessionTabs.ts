// The session tabs above the chat panel: only the sessions pinned as a tab (SessionMeta.tabPin – the tack in the
// session list or "Pin as tab" in the session menu, sessions.ts / sessionGroups.ts) are in the bar, across hosts.
// Opening a session does NOT add a tab. A click activates the session (activate in sessions.ts) or opens it when it
// is not open; the "×" (or a middle click) unpins the tab – the session itself stays open. "××" unpins all. The bar
// hides itself while nothing is pinned.
//
// The temporary tab name (double-click a tab, SessionMeta.tabName) renames the tab in this bar only – never the
// session itself (no set_session_name, no SessionMeta.name); an empty name removes it again. The name priority here
// is tabName → name → title, tested in sessionTabs.test.ts.
//
// Bar order (orderTabKeys): a tab dragged in the bar keeps its place (SessionMeta.tabPos, written for every tab of
// the bar on a drop – moveKey); tabs without a place follow in the order of their AppConfig.sessionMeta entries,
// keys without a meta entry stay at the end. Dragging is pointer based (no HTML5 drag & drop, which the Tauri
// window takes for file drops).
//
// Rendering is keyed and in place: every tab keeps its element, name and close button between renders and only
// what changed is touched (renderToolbar runs on every state change of a session). A rebuilt bar would swallow
// clicks on the "×" and make the window sluggish. The events are delegated to the bar and wired once.
//
// Persistence: the pin lives in the session meta, so the bar survives a restart. A pinned session that is not open
// is a "frozen" entry (dimmed): it is NOT put into state.tabs (a tab without a live Pi would break the quick bar's
// "reuse the open tab" path, quickBridge.ts), only shown here; a click opens it normally via openSession.
//
// The module stays importable without a DOM (sessionTabs.test.ts): the session actions (activate, closeSession in
// sessions.ts) are loaded on demand, and the colour comes straight from the config instead of sessionGroups.ts,
// whose import chain reaches the chat view.
import { $, h } from "../shared/dom";
import { cleanTitle } from "../shared/format";
import { t } from "../shared/i18n";
import { isPendingKey, pendingIdOf } from "../shared/pendingSessions";
import { sessionProject } from "../shared/subprojects";
import { isWorking } from "./activity";
import { currentDayTab } from "./dayTab";
import { saveConfig, saveConfigChange, state } from "./state";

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
export function orderTabKeys(
  keys: string[],
  metaKeys: string[],
  tabPos: (key: string) => number | undefined = () => undefined,
): string[] {
  const pos = new Map(metaKeys.map((k, i) => [k, i]));
  const given = new Map(keys.map((k, i) => [k, i]));
  // a dragged place first, then the meta order, then the given order – three bands that never overlap
  const rank = (k: string) => {
    const p = tabPos(k);
    if (typeof p === "number" && p > 0) return p;
    const m = pos.get(k);
    return m !== undefined ? 1e9 + m : 2e9 + (given.get(k) ?? 0);
  };
  return [...keys].sort((a, b) => rank(a) - rank(b));
}

/**
 * Places (SessionMeta.tabPos) for pinned sessions that have none: behind the ones that have, by name. The settings
 * file does not keep the order of its entries, so without a place the tabs came back shuffled after a restart. Pure.
 */
export function missingTabPlaces(
  metas: Record<string, { tabPin?: boolean; tabPos?: number; name?: string; tabName?: string }>,
): Map<string, number> {
  const pinned = Object.entries(metas).filter(([, m]) => m?.tabPin);
  let last = Math.max(0, ...pinned.map(([, m]) => m.tabPos ?? 0));
  const label = ([key, m]: (typeof pinned)[number]) => `${m.tabName || m.name || ""}\u0001${key}`;
  return new Map(
    pinned
      .filter(([, m]) => !m.tabPos)
      .sort((a, b) => label(a).localeCompare(label(b)))
      .map(([key]) => [key, ++last]),
  );
}

/** Give every pinned session a place in the bar (at the start and whenever one is pinned) */
export function placeTabs(): void {
  const all = state.config.sessionMeta ?? {};
  const places = missingTabPlaces(all);
  for (const [key, pos] of places) all[key]!.tabPos = pos;
  if (places.size) saveConfig();
}

/**
 * The places (`tabPos`) that put `key` at the front of the pinned tabs, or null when the tab bar would not
 * exist at all: no pinned tab other than `key` means nothing to put in front of, so the caller must not pin.
 * Otherwise `key` comes first (pinned or not – the caller pins it), then every other pinned tab in its current
 * order (tabPos first, then the meta entry order, via orderTabKeys), renumbered densely 1..n. When `key` is
 * already pinned, already first and the places are already dense, an empty Map: nothing to change. Pure – the
 * input is only read.
 */
export function frontPinPlan(
  metas: Record<string, { tabPin?: boolean; tabPos?: number; name?: string; tabName?: string }>,
  key: string,
): Map<string, number> | null {
  const pinned = Object.keys(metas).filter((k) => k !== key && metas[k]?.tabPin);
  if (!pinned.length) return null;
  const ordered = orderTabKeys(pinned, Object.keys(metas), (k) => metas[k]?.tabPos);
  const all = [key, ...ordered];
  if (metas[key]?.tabPin && all.every((k, i) => metas[k]?.tabPos === i + 1)) return new Map();
  return new Map(all.map((k, i) => [k, i + 1]));
}

/**
 * Pin `key` and move it to the front of the tab bar, but only when other pinned tabs exist (see frontPinPlan).
 * The tab may close, change key or be replaced while queued or during IPC. A competing unpin, drag or deletion
 * also cancels the whole ordering. Other changes (even a replacement meta with a new name) survive the merge.
 */
export async function applyFrontPin(key: string, owner = state.tabs.get(key)): Promise<boolean> {
  if (!owner) return false;
  const config = state.config;
  const current = () => state.config === config && currentDayTab(key, owner);
  const guard = (k: string) => {
    const before = config.sessionMeta?.[k];
    const { tabPin, tabPos } = before ?? {};
    return () => {
      const live = config.sessionMeta?.[k];
      return !(before && !live) && live?.tabPin === tabPin && live?.tabPos === tabPos;
    };
  };
  const targetUnchanged = guard(key);
  const saved = await saveConfigChange((draft) => {
    if (!current() || !targetUnchanged()) return null;
    const plan = frontPinPlan(draft.sessionMeta ?? {}, key);
    if (!plan?.size) return null;
    const unchanged = [...plan.keys()].map(guard);
    const apply = (metas: typeof config.sessionMeta) => {
      for (const [k, pos] of plan) {
        const m = (metas[k] ??= {});
        m.tabPos = pos;
        if (k === key) m.tabPin = true;
      }
    };
    apply(draft.sessionMeta);
    return () => {
      if (!current() || !unchanged.every((check) => check())) return false;
      if (Object.keys(config.sessionMeta).some((k) => !plan.has(k) && isTabPinned(k))) return false;
      apply(config.sessionMeta);
      return true;
    };
  });
  if (saved) renderSessionTabs();
  return saved;
}

/** Move `key` so that it stands before the key at `to` of the original list (`to` = length: at the end). Pure. */
export function moveKey(keys: string[], key: string, to: number): string[] {
  const from = keys.indexOf(key);
  if (from < 0) return [...keys];
  const out = keys.filter((k) => k !== key);
  const at = Math.max(0, Math.min(out.length, to > from ? to - 1 : to));
  out.splice(at, 0, key);
  return out;
}

// ---------- Frozen tabs (pinned through SessionMeta.tabPin, but not open) ----------

/** A pinned session that is not open: shown in the bar, a click opens the session normally */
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

/** The frozen tabs of the last render (pinned, not open); keys currently open are never in here */
let restoredTabs = new Map<string, RestoredTab>();

/**
 * The frozen entries of the bar: for every pinned session (`tabPin`) that is not open, an entry with
 * the host, folder and name from the settings and the loaded session lists. Pure – `findCwd` looks the folder of a
 * session file up (the session lists, then the host's default folder). Tested in sessionTabs.test.ts.
 */
export function restorableTabs(
  metas: Record<string, { tabPin?: boolean; cwd?: string; name?: string; tabName?: string }>,
  openKeys: Iterable<string>,
  findCwd: (hostId: string, path: string) => string,
): RestoredTab[] {
  const open = new Set(openKeys);
  const out: RestoredTab[] = [];
  for (const [key, meta] of Object.entries(metas ?? {})) {
    if (!meta?.tabPin || open.has(key)) continue;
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

/** Work out the frozen tabs (pinned, not open) from the settings and the loaded session lists */
function refreshFrozen(): void {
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
}

/** After PiBar started (index.ts, next to restoreLastSession): the pinned tabs show up (frozen until clicked) */
export function restoreOpenTabs(): void {
  placeTabs();
  renderSessionTabs();
}

/** Whether a session is pinned as a tab (SessionMeta.tabPin) */
export function isTabPinned(key: string): boolean {
  return !!meta(key).tabPin;
}

/** Click a frozen tab: open its session normally (openSession), then it is a real tab like any other */
function openRestoredTab(r: RestoredTab): void {
  void import("./sessions").then(async (m) => {
    try {
      await m.openSession(
        r.hostId,
        r.pending ? null : r.path,
        r.cwd,
        r.name || t("New session"),
        undefined,
        meta(r.key).subproject as string | undefined,
        pendingIdOf(r.key), // without it the click would start a second session
      );
    } finally {
      renderSessionTabs();
    }
  });
}

// ---------- The bar (keyed, in place) ----------

/** The elements of one tab; created once per key, updated in place */
interface TabNodes {
  root: HTMLElement;
  name: HTMLElement;
  mark: HTMLElement;
  close: HTMLElement;
  /** what the elements show right now (skip the update when nothing changed) */
  sig: string;
}

const nodes = new Map<string, TabNodes>();
let closeAllBtn: HTMLElement | null = null;
let wired = false;
/** key of the tab whose name is being edited (its name element is not touched meanwhile) */
let renamingKey: string | null = null;
/** a pointer drag in progress: the key, where it started, whether it moved far enough, the drop index */
let drag: { key: string; x0: number; moving: boolean; to: number; pointerId: number } | null = null;
/** the click after a drag must not activate the tab it ended on */
let swallowClick = false;
/** the keys in the order they stand in the bar (live and frozen), for drag & drop */
let shownKeys: string[] = [];

function keyOf(target: EventTarget | null): string | null {
  const root = (target as HTMLElement | null)?.closest?.<HTMLElement>(".session-tab");
  return root?.dataset.key ?? null;
}

function createNodes(key: string): TabNodes {
  const name = h("span", { class: "session-tab-name" });
  const mark = h("span", { class: "sess-state", hidden: true });
  const close = h(
    "button",
    { class: "icon-btn session-tab-close", title: t("Unpin tab"), "aria-label": t("Unpin tab") },
    "×",
  );
  const root = h(
    "div",
    { class: "session-tab", role: "tab", "data-key": key },
    h("span", { class: "cdot session-tab-dot" }),
    name,
    mark,
    close,
  );
  return { root, name, mark, close, sig: "" };
}

function updateNodes(n: TabNodes, desc: TabDescription, color: string, restored: boolean): void {
  const sig = [desc.title, desc.active, desc.busy, desc.failed, desc.unseen, color, restored, desc.tooltip].join(
    "\u0001",
  );
  if (n.sig === sig) return;
  n.sig = sig;
  n.root.className = `session-tab${desc.active ? " active" : ""}${color ? ` colored c-${color}` : ""}${
    restored ? " restored" : ""
  }`;
  n.root.setAttribute("aria-selected", desc.active ? "true" : "false");
  n.root.title = `${desc.tooltip}${restored ? ` · ${t("Not open – click to open")}` : ""}`;
  (n.root.firstElementChild as HTMLElement).hidden = !color;
  if (renamingKey !== desc.key) n.name.textContent = desc.title;
  const [cls, title] = desc.busy
    ? ["busy", t("Pi is working …")]
    : desc.failed
      ? ["failed", t("Pi stopped with an error")]
      : desc.unseen
        ? ["done", t("Not read yet")]
        : ["", ""];
  n.mark.className = `sess-state ${cls}`;
  n.mark.hidden = !cls;
  n.mark.title = title;
}

/**
 * Redraw the tab bar from state.tabs and the restored tabs of the last run (called by renderToolbar after every
 * change of the open sessions, and when a session changes its key). In place: only what changed is touched. The
 * bar stays hidden while no session is open; the close-all button sits at the far right.
 */
export function renderSessionTabs(): void {
  const el = $("session-tabs");
  if (!wired) wireBar(el);
  // only pinned sessions: the open ones live, the others frozen
  refreshFrozen();
  const all = orderTabKeys(
    [...[...state.tabs.keys()].filter(isTabPinned), ...restoredTabs.keys()],
    Object.keys(state.config.sessionMeta ?? {}),
    (key) => meta(key).tabPos as number | undefined,
  );
  el.hidden = all.length === 0;
  const descs = tabDescriptions(
    all.map((key) => {
      const tab = state.tabs.get(key);
      const r = restoredTabs.get(key);
      const m = meta(key);
      return tab
        ? {
            key,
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
    state.active?.key ?? null,
    hostNameOf,
    t("New session"),
  );
  const projects = state.config.projects ?? [];
  const wanted: HTMLElement[] = [];
  for (const desc of descs) {
    let n = nodes.get(desc.key);
    if (!n) nodes.set(desc.key, (n = createNodes(desc.key)));
    // the colour of the (sub)project the session lies in; a session with its own colour (session menu) keeps it
    const m = meta(desc.key);
    const proj = sessionProject(projects, desc.hostId, desc.cwd, { subproject: m.subproject as string | undefined });
    updateNodes(n, desc, proj?.color || (m.color as string) || "", !state.tabs.has(desc.key));
    wanted.push(n.root);
  }
  // tabs that are gone lose their elements
  for (const [key, n] of nodes)
    if (!all.includes(key)) {
      n.root.remove();
      nodes.delete(key);
      if (renamingKey === key) renamingKey = null;
    }
  closeAllBtn ??= h(
    "button",
    {
      class: "icon-btn session-tabs-close-all",
      title: t("Unpin all tabs"),
      "aria-label": t("Unpin all tabs"),
    },
    "××",
  );
  closeAllBtn.hidden = all.length === 0;
  wanted.push(closeAllBtn);
  // put the elements in order without recreating them (a node that is already in place is not moved)
  wanted.forEach((node, i) => {
    if (el.children[i] !== node) el.insertBefore(node, el.children[i] ?? null);
  });
  while (el.children.length > wanted.length) el.lastElementChild?.remove();
  shownKeys = all;
}

/** Unpin one tab: it leaves the bar, an open session stays open */
function closeKey(key: string): void {
  void import("./sessionGroups").then((m) => {
    m.setMeta(key, { tabPin: false, tabPos: 0 });
    renderSessionTabs();
  });
}

/** Click a tab: activate the live session, or open the frozen one */
function clickKey(key: string): void {
  const tab = state.tabs.get(key);
  if (tab) {
    if (tab !== state.active) void import("./sessions").then((m) => m.activate(tab));
    return;
  }
  const r = restoredTabs.get(key);
  if (r) openRestoredTab(r);
}

/** Save the bar order after a drop: every tab of the bar gets its place (SessionMeta.tabPos), one save */
function applyTabOrder(keys: string[]): void {
  const all = (state.config.sessionMeta ??= {});
  keys.forEach((key, i) => {
    const m = (all[key] ??= {});
    (m as Record<string, unknown>).tabPos = i + 1;
  });
  saveConfig();
  renderSessionTabs();
}

function clearDropMarks(el: HTMLElement): void {
  el.querySelectorAll<HTMLElement>("[data-drop],[data-dragging]").forEach((x) => {
    delete x.dataset.drop;
    delete x.dataset.dragging;
  });
}

/** The events of the bar, delegated and wired once (the tab elements stay, so nothing is lost on a render) */
function wireBar(el: HTMLElement): void {
  wired = true;
  el.addEventListener("click", (e) => {
    if (swallowClick) {
      swallowClick = false;
      return;
    }
    const target = e.target as HTMLElement;
    if (target.closest(".session-tabs-close-all")) return void closeAllSessionTabs();
    const key = keyOf(target);
    if (!key || target.closest(".session-tab-rename")) return;
    if (target.closest(".session-tab-close")) {
      e.stopPropagation();
      return closeKey(key);
    }
    clickKey(key);
  });
  // middle click closes a tab, like in a browser
  el.addEventListener("auxclick", (e) => {
    if (e.button !== 1) return;
    const key = keyOf(e.target);
    if (key) {
      e.preventDefault();
      closeKey(key);
    }
  });
  el.addEventListener("dblclick", (e) => {
    const target = e.target as HTMLElement;
    if (target.closest(".session-tab-close, .session-tab-rename")) return;
    const key = keyOf(target);
    if (key && state.tabs.has(key)) startRenaming(key);
  });
  // drag & drop with the pointer: past 5 px the tab follows, a marker shows where it lands
  el.addEventListener("pointerdown", (e) => {
    const target = e.target as HTMLElement;
    if (e.button !== 0 || target.closest(".session-tab-close, .session-tab-rename, .session-tabs-close-all")) return;
    const key = keyOf(target);
    if (key) drag = { key, x0: e.clientX, moving: false, to: -1, pointerId: e.pointerId };
  });
  el.addEventListener("pointermove", (e) => {
    if (!drag || e.pointerId !== drag.pointerId) return;
    if (!drag.moving) {
      if (Math.abs(e.clientX - drag.x0) < 5) return;
      drag.moving = true;
      try {
        el.setPointerCapture(e.pointerId);
      } catch {
        /* capture is a nicety */
      }
      const n = nodes.get(drag.key);
      if (n) n.root.dataset.dragging = "1";
    }
    // the drop index: before the first tab whose middle lies right of the pointer
    let to = shownKeys.length;
    for (let i = 0; i < shownKeys.length; i++) {
      const r = nodes.get(shownKeys[i])?.root.getBoundingClientRect();
      if (r && e.clientX < r.left + r.width / 2) {
        to = i;
        break;
      }
    }
    if (to === drag.to) return;
    drag.to = to;
    el.querySelectorAll<HTMLElement>("[data-drop]").forEach((x) => delete x.dataset.drop);
    const mark = to < shownKeys.length ? nodes.get(shownKeys[to]) : nodes.get(shownKeys[shownKeys.length - 1]);
    if (mark) mark.root.dataset.drop = to < shownKeys.length ? "before" : "after";
  });
  const end = (e: PointerEvent, drop: boolean) => {
    if (!drag || e.pointerId !== drag.pointerId) return;
    const d = drag;
    drag = null;
    clearDropMarks(el);
    if (!d.moving) return;
    swallowClick = true;
    // a click that does not come (pointer left the window) must not swallow the next real one
    setTimeout(() => (swallowClick = false), 0);
    if (drop && d.to >= 0) {
      const next = moveKey(shownKeys, d.key, d.to);
      if (next.join("\n") !== shownKeys.join("\n")) applyTabOrder(next);
    }
  };
  el.addEventListener("pointerup", (e) => end(e, true));
  el.addEventListener("pointercancel", (e) => end(e, false));
}

/** The temporary tab name (double-click): inline input, Enter = save, Esc = cancel; empty removes the name */
function startRenaming(key: string): void {
  const n = nodes.get(key);
  if (!n || renamingKey) return;
  renamingKey = key;
  const input = h("input", {
    class: "session-tab-rename",
    value: (meta(key).tabName as string) || n.name.textContent || "",
    "aria-label": t("Rename tab"),
  }) as HTMLInputElement;
  n.name.hidden = true;
  n.name.after(input);
  input.focus();
  input.select();
  let done = false;
  const finish = (save: boolean) => {
    if (done) return;
    done = true;
    input.remove();
    n.name.hidden = false;
    renamingKey = null;
    n.sig = ""; // show the new name on the next render
    if (save) {
      // setMeta drops an empty value, so an empty input removes the temporary name again; it is loaded on demand
      // because its import chain reaches the chat view (see the module head)
      void import("./sessionGroups").then((m) => {
        m.setMeta(key, { tabName: input.value.trim() });
        renderSessionTabs();
      });
    }
    renderSessionTabs();
  };
  input.addEventListener("keydown", (e: KeyboardEvent) => {
    e.stopPropagation();
    if (e.key === "Enter") finish(true);
    else if (e.key === "Escape") finish(false);
  });
  input.addEventListener("blur", () => finish(true));
}

/** "Unpin all tabs": every tab leaves the bar, the sessions stay open */
export async function closeAllSessionTabs(): Promise<void> {
  const keys = Object.keys(state.config.sessionMeta ?? {}).filter(isTabPinned);
  if (!keys.length) return;
  const { setMetaMany } = await import("./sessionGroups");
  setMetaMany(keys, { tabPin: false, tabPos: 0 });
  renderSessionTabs();
}
