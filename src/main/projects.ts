// "Projects" rubric in the left column, below the hosts: named folders whose sessions are grouped under the project.
// A new session started from a project always runs in the project's folder; the project's preset is pre-selected.
// Subprojects (src/shared/subprojects.ts) are drawn nested inside their parent's card, named with dots
// ("PiBar.Webapp"); dropping sessions on a heading puts them there. Stored in AppConfig.projects.
import { type Project } from "../shared/api";
import { VIEWS } from "../shared/chatViews";
import { h } from "../shared/dom";
import { shortPath } from "../shared/format";
import { icon } from "../shared/icons";
import { t } from "../shared/i18n";
import { moveProject as moveIn, projectAt, projectUnits, sortProjects } from "../shared/projects";
import { systemPromptMode } from "../shared/projectPrompt";
import {
  childrenOf,
  descendants,
  mainOf,
  ownsSetting,
  pathName,
  resolveProject,
  type ProjectSetting,
} from "../shared/subprojects";
import { activityOfRows, marks } from "./activity";
import { blockDrop, blockGrip, type BlockKind } from "./blockDrag";
import { openMenu, type MenuEntry } from "./menu";
import { projectDialog, systemPromptName } from "./projectDialog";
import { folderBlock, folderMenuEntries, moveFolderTo, newFolderDialog } from "./projectFolders";
import { colorName } from "./sessionGroups";
import { metaOf, refKey } from "./sessionGroups";
import { dropTarget } from "./sessionSelect";
import { deleteProject, familyRoot, moveToProject } from "./subprojects";
import {
  hostStatusDot,
  hostStatusTitle,
  type ListRow,
  newSessionDialog,
  renderHosts,
  sessionSections,
} from "./sessions";
import { saveConfig, state } from "./state";

/** User-defined projects (AppConfig.projects) */
export function projects(): Project[] {
  return sortProjects((state.config.projects ??= []));
}

/** Project a session belongs to (matching by host and folder, see projectAt); undefined = no project */
export function projectOf(hostId: string, cwd: string): Project | undefined {
  return projectAt(projects(), hostId, cwd);
}

/** Move a project before or after another one (drag by the grip; subprojects only among their siblings; a main
 * project dropped on one in another folder moves into that folder) */
function moveProject(fromId: string, toId: string, after: boolean) {
  if (!moveIn(projects(), fromId, toId, after).length) return;
  saveConfig();
  renderHosts();
}

/** Open or close a project in the left column */
export function toggleProject(p: Project) {
  p.collapsed = !p.collapsed;
  saveConfig();
  renderHosts();
}

/**
 * New session in a project: host and folder (of the main project) are fixed, the project's preset is pre-selected
 * (changeable); started from a subproject, the session goes into it
 */
export function newSessionInProject(p: Project) {
  const main = mainOf(projects(), p) ?? p;
  newSessionDialog(main.hostId, {
    dir: main.dir,
    title: t("New session in {project}", { project: pathName(projects(), p) }),
    locked: true,
    projectId: p.id,
  });
}

/** Name of the preset fixed for a project; empty if none is set or the preset was deleted in the settings */
function presetName(p: Project): string {
  return (state.config.presets ?? []).find((x) => x.id === p.preset)?.name ?? "";
}

/** Label of the chat view fixed for a project; empty if none is set (then the settings decide) */
function viewName(p: Project): string {
  const found = VIEWS.find(([m]) => m === p.view);
  return found ? t(found[1]) : "";
}

/** Label of the context mode fixed for a project; empty if none is set (then the settings decide) */
function modeName(p: Project): string {
  return p.contextMode === "private"
    ? t("Private – full context")
    : p.contextMode === "public"
      ? t("Public – reduced context")
      : "";
}

/** Short label of the mode fixed for a project, for the heading of the project */
function modeShort(p: Project): string {
  return p.contextMode === "private" ? t("Private") : p.contextMode === "public" ? t("Public") : "";
}

/** Shown value of a setting in the menu; a subproject that inherits it says so */
function menuValue(p: Project, s: ProjectSetting, value: string): string {
  return ownsSetting(p, s) ? value : `${value} (${t("inherited")})`;
}

/** Right click or "⋯" on a (sub)project: new session or subproject in it, its settings, delete */
export function projectMenu(anchor: HTMLElement, p: Project, at?: { x: number; y: number }) {
  const list = projects();
  const sub = !!p.parentId;
  const r = resolveProject(list, p);
  const name = pathName(list, p);
  const settings: MenuEntry[] = [
    {
      label: `${t("Inference preset")}: ${menuValue(p, "preset", presetName(r) || t("Default of the settings"))}`,
      onSelect: () => projectDialog(p, undefined, "preset"),
    },
    {
      label: `${t("View")}: ${menuValue(p, "view", viewName(r) || t("Default of the settings"))}`,
      desc: t("Chat view its sessions start with"),
      onSelect: () => projectDialog(p, undefined, "view"),
    },
    {
      label: `${t("Context mode")}: ${menuValue(p, "contextMode", modeName(r) || t("Default of the settings"))}`,
      desc: t("Context mode its sessions start with"),
      onSelect: () => projectDialog(p, undefined, "mode"),
    },
    {
      label: `${t("Pi system prompt")}: ${menuValue(p, "systemPrompt", systemPromptName(r))}`,
      desc: t("System prompt Pi starts with"),
      onSelect: () => projectDialog(p, undefined, "system"),
    },
    {
      label: `${t("Project specification")} …`,
      desc: r.specs.length ? t("Set – part of the system prompt") : t("Not set"),
      onSelect: () => projectDialog(p, undefined, "spec"),
    },
    {
      label: `${t("Colour names")} …`,
      desc: t("Own names of the session colours in this project"),
      onSelect: () => projectDialog(p, undefined, "colors"),
    },
  ];
  openMenu(
    anchor,
    [
      { label: t("New session in {project}", { project: name }), onSelect: () => newSessionInProject(p) },
      {
        label: `${t("New subproject …")}`,
        desc: t("A drawer inside {project}", { project: name }),
        onSelect: () => projectDialog(undefined, undefined, "name", p),
      },
      { separator: true },
      {
        colors: true,
        current: p.color ?? "",
        title: (c: string) => (c ? colorName(c) : t("No colour")),
        onPick: (c: string) => {
          p.color = c || undefined;
          saveConfig();
          renderHosts();
        },
      },
      ...(sub ? [] : folderMenuEntries(p)),
      { label: t("Rename …"), onSelect: () => projectDialog(p, undefined, "name") },
      ...(sub ? [] : [{ label: t("Change folder …"), onSelect: () => projectDialog(p, undefined, "dir") }]),
      ...settings,
      { separator: true },
      {
        label: sub ? t("Delete subproject") : t("Delete project"),
        desc: sub
          ? t("Its sessions and subprojects move one level up.")
          : descendants(list, p.id).length
            ? t("The sessions stay, only without a project; its subprojects are deleted too.")
            : t("The sessions stay, only without a project."),
        danger: true,
        onSelect: () => deleteProject(p),
      },
    ],
    "right",
    at,
  );
}

// ---------- Rendering ----------

/** Badge at the heading when the project replaces Pi's default system prompt (own one or none) */
function promptBadge(p: Project): HTMLElement | null {
  const mode = systemPromptMode(p);
  if (mode === "default") return null;
  const label = mode === "custom" ? t("Own prompt") : t("No Pi prompt");
  return h("span", { class: "host-preset", title: `${t("Pi system prompt")}: ${systemPromptName(p)}` }, label);
}

/** Badges at a heading: only the settings the (sub)project keeps for itself (inherited ones stand at the parent) */
function badges(p: Project): (HTMLElement | null)[] {
  const own = (s: ProjectSetting) => ownsSetting(p, s);
  return [
    own("preset") && presetName(p)
      ? h("span", { class: "host-preset", title: t("Inference preset") }, presetName(p))
      : null,
    own("view") && viewName(p) ? h("span", { class: "host-preset view", title: t("View") }, viewName(p)) : null,
    own("contextMode") && modeShort(p)
      ? h("span", { class: "host-preset mode", title: t("Context mode its sessions start with") }, modeShort(p))
      : null,
    own("systemPrompt") ? promptBadge(p) : null,
    p.spec?.trim() ? h("span", { class: "host-preset", title: t("Project specification") }, t("Spec")) : null,
  ];
}

/**
 * Sessions of a main project split by subproject: a session counts where its meta puts it (a subagent session where
 * its family's top session is); an unknown or foreign subproject id means the main project
 */
function rowsBySubproject(main: Project, rows: ListRow[]): Map<string, ListRow[]> {
  const ids = new Set([main.id, ...descendants(projects(), main.id).map((d) => d.project.id)]);
  const byKey = new Map(rows.map((r) => [refKey(r.ref), r]));
  const out = new Map<string, ListRow[]>();
  for (const r of rows) {
    // the family's top row in this list (header link of a subsession run, or PiBar's child session)
    let top = r;
    for (let i = 0; i < 8 && top.parentKey && byKey.has(top.parentKey); i++) top = byKey.get(top.parentKey)!;
    const sub = metaOf(familyRoot(refKey(top.ref))).subproject ?? "";
    const id = ids.has(sub) ? sub : main.id;
    out.set(id, [...(out.get(id) ?? []), r]);
  }
  return out;
}

/** A (sub)project card: header with name, folder, count and actions, then its sessions and its subprojects */
function projectBlock(p: Project, split: Map<string, ListRow[]>, trimmed: boolean, depth = 0): HTMLElement | null {
  const list = projects();
  const sub = depth > 0;
  const own = split.get(p.id) ?? [];
  const tree = [p, ...descendants(list, p.id).map((d) => d.project)];
  const all = tree.flatMap((x) => split.get(x.id) ?? []);
  // while the list is trimmed (search, view), a subproject without a match is left out
  if (sub && trimmed && !all.length) return null;
  const host = state.config.hosts.find((x) => x.id === p.hostId);
  const st = state.hostStatus.get(p.hostId);
  const menu = (e: MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    projectMenu(
      e.currentTarget as HTMLElement,
      p,
      e.type === "contextmenu" ? { x: e.clientX, y: e.clientY } : undefined,
    );
  };
  // "All" shows projects of every host: the host name tells where the folder lives
  const where = sub
    ? ""
    : [shortPath(p.dir) || "~", state.config.ui.selectedHost === "all" ? host?.name : ""].filter(Boolean).join(" · ");
  // a subproject shows its whole dotted name: the parents' part muted
  const parents = sub ? pathName(list, p).slice(0, -p.name.length) : "";
  // the whole tree counts at the heading, also with the card closed
  const act = activityOfRows(all);
  const children = p.collapsed
    ? []
    : childrenOf(list, p.id)
        .map((c) => projectBlock(c, split, trimmed, depth + 1))
        .filter((x): x is HTMLElement => !!x);
  const head = h(
    "div",
    { class: "block-head host-head", oncontextmenu: menu },
    blockGrip(sub ? "subproject" : "project", p.id, pathName(list, p)),
    h(
      "button",
      { class: "chev", title: p.collapsed ? t("Expand") : t("Collapse"), onclick: () => toggleProject(p) },
      "▾",
    ),
    sub ? null : hostStatusDot(st),
    h(
      "span",
      { class: "host-name", title: sub ? pathName(list, p) : hostStatusTitle(st), onclick: () => toggleProject(p) },
      parents ? h("span", { class: "proj-parents" }, parents) : null,
      p.name,
      ...badges(p),
      where ? h("span", { class: "host-where" }, where) : null,
    ),
    ...marks(act),
    h("span", { class: "count" }, String(all.length)),
    h(
      "button",
      {
        class: "icon-btn",
        title: t("New session in {project}", { project: pathName(list, p) }),
        onclick: () => newSessionInProject(p),
      },
      icon("plus", 14),
    ),
    h("button", { class: "icon-btn", title: t("More …"), onclick: menu }, icon("more", 13)),
  );
  // dropping sessions on the heading puts them into this (sub)project
  dropTarget(head, (keys) => moveToProject(keys, p));
  const box = h(
    "div",
    {
      class: `block proj ${sub ? "sub" : ""} ${p.collapsed ? "collapsed" : ""} ${act.working ? "working" : ""} ${
        p.color ? `pc pc-${p.color}` : ""
      }`,
    },
    head,
    p.collapsed
      ? null
      : h(
          "div",
          { class: "block-body" },
          own.length
            ? h("div", {}, ...sessionSections(own, `p:${p.id}|`, `p:${p.id}`))
            : children.length
              ? null
              : h("div", { class: "hint-line" }, t("No sessions yet")),
          ...children,
        ),
  );
  // a loose main project also takes a dragged folder (it moves before or after the project)
  const kinds: BlockKind[] = sub ? ["subproject"] : p.folder?.trim() ? ["project"] : ["project", "folder"];
  blockDrop(box, kinds, p.id, (fromId, after, kind) =>
    kind === "folder" ? moveFolderTo(fromId, { projectId: p.id }, after) : moveProject(fromId, p.id, after),
  );
  return box;
}

/**
 * The "Projects" rubric under the hosts: heading, one block per main project of the shown hosts (with its subprojects
 * inside) and "New project". `rowsOf` gives the sessions of a main project; sessions.ts knows the session lists.
 */
export function renderProjects(shown: Project[], rowsOf: (p: Project) => ListRow[], trimmed = false): HTMLElement[] {
  // with a single host chosen, the dialog starts on that host; in the "All" view on the usual default
  const sel = state.config.ui.selectedHost;
  const add = h(
    "button",
    {
      class: "new-proj",
      title: t("New project …"),
      onclick: () => projectDialog(undefined, sel === "all" ? undefined : sel),
    },
    icon("plus", 12),
    ` ${t("New project …")}`,
  );
  const addFolder = h(
    "button",
    { class: "new-proj", title: t("New project folder …"), onclick: () => newFolderDialog() },
    icon("plus", 12),
    ` ${t("New project folder …")}`,
  );
  const block = (p: Project) => projectBlock(p, rowsBySubproject(p, rowsOf(p)), trimmed);
  // loose projects and project folders in the saved order (src/shared/projects.ts projectUnits)
  const shownIds = new Set(shown.map((p) => p.id));
  const units = projectUnits(projects())
    .map((u) => ({ ...u, projects: u.projects.filter((p) => shownIds.has(p.id)) }))
    .filter((u) => u.projects.length);
  return [
    h(
      "div",
      { class: "proj-rubric" },
      h("div", { class: "sec-head proj-head" }, t("Projects")),
      ...units.map((u) => (u.folder ? folderBlock(u, block, rowsOf, trimmed) : block(u.projects[0]!))),
      h("div", { class: "new-proj-row" }, add, addFolder),
    ),
  ];
}
