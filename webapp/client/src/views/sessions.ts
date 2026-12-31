// Session list of the webapp – the desktop's left column (src/main/sessions.ts) adapted to the phone: every host the
// user may use as a collapsible block (a host filter narrows it), the projects below with the sessions of their
// folders, reminders and full-text hits at the top, search, view sheet, select mode and pull to refresh. Rows,
// groups and sections: sessionsRows.ts; data and own list settings: sessionsData.ts; sheets: sessionsSheet.ts,
// sessionsOrg.ts. Opening a session = openChat (state.ts); a new one = startNewSession (newSession.ts).
import "./sessions.css";
import type { Project } from "@shared/api";
import { h } from "@shared/dom";
import { icon } from "@shared/icons";
import { hostRequestButton } from "@shared/roomAccess";
import { t } from "@shared/i18n";
import { colorLabel } from "@shared/sessionColors";
import { isSearching, matchesQuery } from "@shared/search";
import { effectiveCollapsed, filterSet, passesFilter, scopedHosts } from "@shared/listFilter";
import { go, isAdmin, state } from "../state";
import { rest, type HostRecord } from "../rest";
import { button, empty, header } from "../ui";
import { sessionRooms, workspaceHostStatus } from "./rooms";
import { startNewSession } from "./newSession";
import { journalButtons } from "./journal";
import {
  data,
  isCollapsed,
  keyOf,
  loadActivity,
  loadHost,
  loadLabels,
  loadMeta,
  orderedHosts,
  prefs,
  projects,
  reloadAll,
  rerender,
  setPrefs,
  setRenderer,
  toggleCollapsed,
  wireData,
} from "./sessionsData";
import { groupSheet, viewSheet } from "./sessionsOrg";
import { newSessionInProject, projectDialog, projectSheet } from "./sessionsProjectDialog";
import { remindersBlock } from "./sessionsReminders";
import { projectBlock } from "./sessionsProjects";
import { folderBlock, newFolderDialog } from "./sessionsFolders";
import { hostBlocks, hostSheet } from "./sessionsHostFolders";
import { hostGrip } from "./sessionsArrange";
import { projectUnits } from "@shared/projects";
import { hostRows, marks, projectIdOf, sessionSections, type ListRow, type RowActions } from "./sessionsRows";
import { hitsBlock, researchHosts, search, setQuery } from "./sessionsSearch";
import { selection, selectionBar, setSelecting } from "./sessionsSelect";
import { archiveKeys, colorPicker, deleteDialog, groupPicker, pinKeys, sessionSheet } from "./sessionsSheet";
import { actionSheet, run } from "./sessionsUi";

/** The parts of the view that survive a redraw of the list (the search field keeps focus and keyboard) */
const view = {
  root: null as HTMLElement | null,
  body: null as HTMLElement | null,
  bar: null as HTMLElement | null,
  host: null as HTMLSelectElement | null,
  /** The journal buttons (📓 📞), shown while a project has day sessions (journal.ts) */
  journal: null as HTMLElement | null,
};

const actions: RowActions = { sheet: sessionSheet, groupSheet };

let started = false;
/** First visit: load what every list needs; the hosts' session lists load as their blocks appear */
function start() {
  if (started) return;
  started = true;
  wireData();
  void loadMeta();
  void loadLabels();
  void loadActivity();
  // due reminders turn red without a reload
  window.setInterval(() => rerender(), 30_000);
}

function newSession() {
  const host = prefs().host;
  const list = host ? state.hosts.filter((x) => x.id === host) : orderedHosts();
  if (list.length === 1 && list[0]) return startNewSession({ hostId: list[0].id, hostName: list[0].name });
  actionSheet(
    t("New session"),
    list.map((x) => ({ label: x.name, desc: x.defaultDir || "~", onSelect: () => startNewSession({ hostId: x.id, hostName: x.name }) })),
  );
}

const iconBtn = (label: string, text: string | Node, onclick: () => void, cls = "") =>
  h("button", { type: "button", class: `icon-btn ${cls}`, title: label, "aria-label": label, onclick }, text);

export function renderSessions(root: HTMLElement) {
  if (!state.hosts.length) {
    setRenderer(null);
    root.replaceChildren(
      header(t("Sessions")),
      isAdmin()
        ? empty(t("No hosts yet."), button(t("Add host"), () => go("admin/hosts"), "primary"))
        : empty(t("No host enabled for Pi sessions yet."), hostRequestButton(rest), button(t("Reload"), () => location.reload())),
      ...(isAdmin() ? [] : [workspaceHostStatus()]),
      sessionRooms(),
    );
    return;
  }
  start();
  const p = prefs();
  const input = h("input", {
    type: "search",
    class: "search",
    placeholder: t("Search"),
    "aria-label": t("Search"),
    value: search.query,
    enterkeyhint: "search",
    oninput: (e: Event) => setQuery((e.target as HTMLInputElement).value),
  });
  view.host =
    state.hosts.length > 1
      ? h(
          "select",
          {
            class: "host-picker",
            "aria-label": t("Host"),
            onchange: (e: Event) => {
              setPrefs({ host: (e.target as HTMLSelectElement).value });
              researchHosts();
            },
          },
          h("option", { value: "", selected: !p.host }, t("All hosts")),
          ...state.hosts.map((x) => h("option", { value: x.id, selected: x.id === p.host }, x.name)),
        )
      : null;
  view.body = h("div", { class: "sl-body" });
  view.bar = h("div", { class: "sl-bar-slot" });
  view.journal = h("span", { class: "sl-journal" });
  const head = header(t("Sessions"), [
    view.journal,
    iconBtn(t("Select sessions …"), icon("select", 20), () => setSelecting(!selection.on), "sl-head-btn"),
    iconBtn(t("View"), icon("sort", 20), viewSheet, "sl-head-btn"),
    iconBtn(t("Reload"), icon("refresh", 20), reloadAll, "sl-head-btn"),
    iconBtn(t("New session"), icon("plus", 20), newSession),
  ]);
  const container = h("div", { class: "sl" }, head, h("div", { class: "toolbar" }, input, view.host), view.body,
    isAdmin() ? null : workspaceHostStatus(), sessionRooms(), view.bar);
  root.replaceChildren(container);
  view.root = container;
  pullToRefresh(root, container);
  setRenderer(fill);
  fill();
}

/** Pull down at the top of the list: reload everything */
function pullToRefresh(scroller: HTMLElement, el: HTMLElement) {
  let y0 = -1;
  const hint = h("div", { class: "sl-pull", "aria-hidden": "true" }, "↓");
  el.prepend(hint);
  el.addEventListener(
    "touchstart",
    (e: TouchEvent) => {
      y0 = scroller.scrollTop <= 0 && e.touches[0] ? e.touches[0].clientY : -1;
    },
    { passive: true },
  );
  el.addEventListener(
    "touchmove",
    (e: TouchEvent) => {
      if (y0 < 0 || !e.touches[0]) return;
      const dy = e.touches[0].clientY - y0;
      hint.style.height = `${Math.max(0, Math.min(dy - 10, 70))}px`;
      hint.classList.toggle("ready", dy > 80);
    },
    { passive: true },
  );
  el.addEventListener("touchend", () => {
    if (hint.classList.contains("ready")) reloadAll();
    hint.classList.remove("ready");
    hint.style.height = "0";
    y0 = -1;
  });
}

/** What the filter chip says: "Only what I am working on · Red" */
function filterText(): string {
  const p = prefs();
  return [
    p.filter === "active" ? t("Only what I am working on") : "",
    p.colors.map((c) => (c === "none" ? t("No colour") : colorLabel(c, data.labels))).join(", "),
  ]
    .filter(Boolean)
    .join(" · ");
}

/** Draw the list part (blocks, hits, reminders, selection bar) */
function fill() {
  const body = view.body;
  if (!body || !view.root?.isConnected) return;
  const p = prefs();
  const searching = isSearching(search.query);
  const filtering = filterSet(p.filter, p.colors);
  const trimmed = searching || filtering;
  // a set filter reaches across all hosts and projects, whatever host is picked (src/shared/listFilter.ts)
  const hosts = scopedHosts(orderedHosts(), p.host, p.filter, p.colors);
  for (const x of hosts) if (!state.sessions.has(x.id) && !state.sessionErrors.has(x.id)) void loadHost(x.id);
  const open = state.chat?.path ? keyOf(state.chat.hostId, state.chat.path) : "";
  const keep = (r: ListRow) =>
    (!searching || matchesQuery([r.title, r.s.title, r.cwd], search.query)) &&
    (!filtering || passesFilter({ ...r, open: r.key === open }, p.filter, p.colors));
  const rowsByHost = new Map(hosts.map((x) => [x.id, hostRows(x.id).filter(keep)]));
  // subprojects are drawn inside their main project's block
  const shownProjects = projects().filter((pr) => !pr.parentId && rowsByHost.has(pr.hostId));
  const projectRows = (pr: Project) => (rowsByHost.get(pr.hostId) ?? []).filter((r) => projectIdOf(r) === pr.id);
  const inProject = new Set(shownProjects.flatMap((pr) => projectRows(pr).map((r) => r.key)));
  const visible: string[] = [];
  // a single chosen host stands alone: its folder (maybe closed) would only hide it
  const inFolders = hosts.length > 1;

  view.journal?.replaceChildren(...journalButtons());
  const out: (HTMLElement | null)[] = [];
  if (data.metaError) out.push(h("p", { class: "error banner" }, data.metaError));
  if (filtering)
    out.push(
      h(
        "div",
        { class: "sl-chip" },
        h("span", {}, h("strong", {}, `${t("Filter")}: `), filterText()),
        h(
          "button",
          { type: "button", class: "sl-chip-x", "aria-label": t("Clear filter"), onclick: () => setPrefs({ filter: "all", colors: [] }) },
          "×",
        ),
      ),
    );
  // while searching the hits take the top; the reminders come back with the whole list
  out.push(searching ? null : remindersBlock(), hitsBlock());

  const ownRows = (host: HostRecord) => (rowsByHost.get(host.id) ?? []).filter((r) => !inProject.has(r.key));
  const hostBlock = (host: HostRecord): HTMLElement | null => {
    const own = ownRows(host);
    const err = state.sessionErrors.get(host.id);
    const list = state.sessions.get(host.id);
    if (trimmed && !own.length && !err) return null;
    visible.push(...own.map((r) => r.key));
    const id = `h:${host.id}`;
    // a collapsed host with hits is shown open while a filter is set; the saved state stays
    const closed = effectiveCollapsed(isCollapsed(id), own.length > 0, p.filter, p.colors);
    const where = host.sshTarget ? `SSH · ${host.sshUser ? `${host.sshUser}@` : ""}${host.sshTarget}` : "SSH";
    const box = h("section", { class: `sl-block sl-host ${closed ? "collapsed" : ""}` });
    const folder = data.meta.places.find((x) => x.id === host.id)?.folder ?? "";
    box.append(
      h(
        "div",
        { class: "sl-block-row" },
        inFolders && !searching ? hostGrip(box, host.id, host.name, folder) : null,
        h(
          "button",
          { type: "button", class: "sl-block-head", "aria-expanded": closed ? "false" : "true", onclick: () => toggleCollapsed(id) },
          h("span", { class: "sl-chev" }, "▾"),
          h("span", { class: "sl-block-name" }, host.name, h("small", {}, where)),
          ...marks(own),
          data.loading.has(host.id) ? h("span", { class: "sl-spin", title: t("Loading …") }) : null,
          h("span", { class: "sl-count" }, list ? String(own.length) : "…"),
        ),
        iconBtn(t("New session on {host}", { host: host.name }), "+", () => startNewSession({ hostId: host.id, hostName: host.name }), "sl-add"),
        inFolders ? iconBtn(`${t("More …")} ${host.name}`, "⋯", () => hostSheet(host), "sl-add") : null,
      ),
      closed
        ? ""
        : h(
            "div",
            { class: "sl-block-body" },
            err ? h("div", { class: "sl-error" }, err, " ", button(t("Reload"), () => void loadHost(host.id))) : null,
            !list && !err ? h("div", { class: "sl-hint" }, t("Loading …")) : null,
            ...sessionSections(own, id, actions, searching),
            list && !own.length && !trimmed
              ? h("div", { class: "sl-hint" }, list.length ? t("All sessions are in projects") : t("No sessions yet"))
              : null,
          ),
    );
    return box;
  };
  out.push(...(inFolders ? hostBlocks(hosts, hostBlock, ownRows) : hosts.map(hostBlock)));

  // main projects with their subprojects nested inside (sessionsProjects.ts)
  const projBlock = (pr: Project) => {
    const rows = projectRows(pr);
    const el = projectBlock(pr, rows, { actions, searching, trimmed, newSession: newSessionInProject, sheet: projectSheet });
    if (el) visible.push(...rows.map((r) => r.key));
    return el;
  };
  // loose projects and project folders in the saved order (@shared/projects projectUnits, sessionsFolders.ts)
  const shownIds = new Set(shownProjects.map((pr) => pr.id));
  const projBlocks = projectUnits(projects())
    .map((u) => ({ ...u, projects: u.projects.filter((pr) => shownIds.has(pr.id)) }))
    .filter((u) => u.projects.length)
    .map((u) => {
      const blocks = u.projects.map(projBlock).filter((x): x is HTMLElement => !!x);
      if (!u.folder) return blocks[0] ?? null;
      if (trimmed && !blocks.length) return null;
      return folderBlock(u, blocks, u.projects.flatMap(projectRows));
    })
    .filter((x): x is HTMLElement => !!x);
  if (!trimmed || projBlocks.length) {
    out.push(
      h(
        "div",
        { class: "sl-projects" },
        h("h2", { class: "sl-rubric" }, t("Projects")),
        ...projBlocks,
        trimmed
          ? null
          : h(
              "div",
              { class: "sl-new-proj-row" },
              h("button", { type: "button", class: "sl-new-proj", onclick: () => projectDialog() }, icon("plus", 14), ` ${t("New project …")}`),
              h("button", { type: "button", class: "sl-new-proj", onclick: () => newFolderDialog() }, icon("plus", 14), ` ${t("New project folder …")}`),
            ),
      ),
    );
  }
  if (trimmed && !visible.length && !searching)
    out.push(empty(t("No session matches this filter."), button(t("Show everything"), () => setPrefs({ filter: "all", colors: [] }))));
  if (searching && !visible.length && search.done && !search.hits.size) out.push(empty(t("No session matches.")));

  body.replaceChildren(...out.filter((x): x is HTMLElement => !!x));
  // the selection only keeps what is still in the list
  for (const k of [...selection.keys]) if (!visible.includes(k)) selection.keys.delete(k);
  view.bar?.replaceChildren(
    ...(selection.on
      ? [
          selectionBar(visible, {
            group: groupPicker,
            color: colorPicker,
            pin: pinKeys,
            archive: (keys) => run(() => archiveKeys(keys)),
            remove: deleteDialog,
          }),
        ]
      : []),
  );
  view.root.classList.toggle("selecting", selection.on);
}
