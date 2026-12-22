// Projects and subprojects in the webapp's session list (like src/main/projects.ts and src/main/subprojects.ts):
// which (sub)project a row lies in (main project by meta.project or folder, subproject by meta.subproject of the
// family's top session), the colour names there, the project blocks with their subprojects nested inside, moving
// sessions into a subproject and deleting a (sub)project. Pure logic: @shared/subprojects.
import type { Project } from "@shared/api";
import { h } from "@shared/dom";
import { shortPath } from "@shared/format";
import { t } from "@shared/i18n";
import { mergedColorLabels } from "@shared/sessionColors";
import { childrenOf, descendants, mainOf, pathName, removeProject, resolveProject, type ResolvedProject } from "@shared/subprojects";
import { state } from "../state";
import {
  data,
  deleteProject,
  isCollapsed,
  metaOf,
  projects,
  saveProject,
  setMetaMany,
  splitKey,
  toggleCollapsed,
} from "./sessionsData";
import { projectGrip } from "./sessionsArrange";
import { marks, projectIdOf, sessionSections, type ListRow, type RowActions } from "./sessionsRows";

/** Steps up the chain of parent sessions (a subagent of a subagent …) */
const MAX_PARENTS = 8;

/** Key of the top session of a family: a subagent session goes where its parent goes */
export function familyKey(key: string): string {
  let k = key;
  for (let i = 0; i < MAX_PARENTS; i++) {
    const parent = metaOf(k).parentKey;
    if (!parent || parent === k) break;
    k = parent;
  }
  return k;
}

/** The (sub)project a row lies in: its main project (projectIdOf), then the subproject its family's meta names */
export function effectiveProjectOf(r: Pick<ListRow, "key" | "hostId" | "cwd">): Project | undefined {
  const list = projects();
  const main = list.find((p) => p.id === projectIdOf(r));
  if (!main) return undefined;
  const subId = metaOf(familyKey(r.key)).subproject;
  const sub = subId ? list.find((p) => p.id === subId) : undefined;
  return sub && sub.id !== main.id && mainOf(list, sub)?.id === main.id ? sub : main;
}

/** Settings that apply to a row's (sub)project, inherited ones filled in */
export function resolvedOf(r: Pick<ListRow, "key" | "hostId" | "cwd">): ResolvedProject | undefined {
  const p = effectiveProjectOf(r);
  return p ? resolveProject(projects(), p) : undefined;
}

/** Colour names of a row: those of its project over those of the settings */
export function labelsOf(r: Pick<ListRow, "key" | "hostId" | "cwd">): Record<string, string> {
  return mergedColorLabels(data.labels, resolvedOf(r)?.colorLabels);
}

/** Colour names for several rows: those of their project when they all lie in the same one */
export function labelsOfRows(rows: Pick<ListRow, "key" | "hostId" | "cwd">[]): Record<string, string> {
  const ids = new Set(rows.map((r) => effectiveProjectOf(r)?.id ?? ""));
  return ids.size === 1 && rows[0] ? labelsOf(rows[0]) : mergedColorLabels(data.labels, undefined);
}

/** Colour names for several sessions by key (host and folder from the loaded lists) */
export function labelsOfKeys(keys: string[]): Record<string, string> {
  const rows = keys.map((key) => {
    const { hostId, path } = splitKey(key);
    return { key, hostId, cwd: state.sessions.get(hostId)?.find((x) => x.path === path)?.cwd ?? "" };
  });
  return labelsOfRows(rows);
}

/**
 * Put sessions into a (sub)project: the family's top session carries the subproject. A row outside the main project
 * also gets meta.project, as "Move to project" does; a main project as target takes them out of their subproject.
 */
export async function moveToProject(rows: Pick<ListRow, "key" | "hostId" | "cwd">[], target: Project) {
  const main = mainOf(projects(), target);
  if (!main) return;
  const keys = [...new Set(rows.filter((r) => r.hostId === main.hostId).map((r) => familyKey(r.key)))];
  const outside = rows.filter((r) => r.hostId === main.hostId && projectIdOf(r) !== main.id).map((r) => r.key);
  if (outside.length) await setMetaMany(outside, { project: main.id });
  if (keys.length) await setMetaMany(keys, { subproject: target.parentId ? target.id : "" });
}

/**
 * Delete a project: a main project takes its subprojects along; a subproject hands its sessions and subprojects one
 * level up (@shared/subprojects removeProject)
 */
export async function deleteProjectTree(p: Project) {
  const { list, removed, parentId } = removeProject(projects(), p.id);
  // subprojects that moved up get their new parent
  for (const x of list) {
    const before = projects().find((y) => y.id === x.id);
    if (before && before.parentId !== x.parentId) await saveProject(x);
  }
  const parentIsSub = !!parentId && !!list.find((x) => x.id === parentId)?.parentId;
  const keys = Object.entries(data.meta.sessionMeta)
    .filter(([, m]) => m.subproject && removed.includes(m.subproject))
    .map(([k]) => k);
  if (keys.length) await setMetaMany(keys, { subproject: parentIsSub ? parentId : "" });
  for (const id of [...removed].reverse()) await deleteProject(id);
}

const iconBtn = (label: string, text: string | Node, onclick: () => void, cls = "") =>
  h("button", { type: "button", class: `icon-btn ${cls}`, title: label, "aria-label": label, onclick }, text);

/** What the project blocks need from the list view */
export interface ProjectBlockContext {
  actions: RowActions;
  searching: boolean;
  trimmed: boolean;
  newSession: (p: Project) => void;
  sheet: (p: Project) => void;
}

/** Rows of a main project split by (sub)project id */
function split(main: Project, rows: ListRow[]): Map<string, ListRow[]> {
  const out = new Map<string, ListRow[]>();
  for (const r of rows) {
    const id = effectiveProjectOf(r)?.id ?? main.id;
    out.set(id, [...(out.get(id) ?? []), r]);
  }
  return out;
}

/** A (sub)project block: heading with its whole dotted name, its sessions, then its subprojects nested inside */
function block(p: Project, byId: Map<string, ListRow[]>, ctx: ProjectBlockContext, depth: number): HTMLElement | null {
  const list = projects();
  const sub = depth > 0;
  const own = byId.get(p.id) ?? [];
  const all = [p, ...descendants(list, p.id).map((d) => d.project)].flatMap((x) => byId.get(x.id) ?? []);
  if (sub && ctx.trimmed && !all.length) return null;
  const id = `p:${p.id}`;
  const closed = isCollapsed(id);
  const name = pathName(list, p);
  const where = sub
    ? ""
    : [shortPath(p.dir) || "~", state.hosts.length > 1 ? state.hosts.find((x) => x.id === p.hostId)?.name : ""]
        .filter(Boolean)
        .join(" · ");
  const children = closed
    ? []
    : childrenOf(list, p.id)
        .map((c) => block(c, byId, ctx, depth + 1))
        .filter((x): x is HTMLElement => !!x);
  const box = h("section", {
    class: `sl-block sl-proj ${sub ? "sl-sub" : ""} ${closed ? "collapsed" : ""} ${p.color ? `sl-pc pc-${p.color}` : ""}`,
  });
  box.append(
    h(
      "div",
      { class: "sl-block-row" },
      ctx.searching ? null : projectGrip(box, p, name),
      h(
        "button",
        { type: "button", class: "sl-block-head", "aria-expanded": closed ? "false" : "true", onclick: () => toggleCollapsed(id) },
        h("span", { class: "sl-chev" }, "▾"),
        h(
          "span",
          { class: "sl-block-name" },
          sub ? h("span", { class: "sl-proj-parents" }, name.slice(0, -p.name.length)) : null,
          p.name,
          where ? h("small", {}, where) : null,
        ),
        ...marks(all),
        h("span", { class: "sl-count" }, String(all.length)),
      ),
      iconBtn(t("New session in {project}", { project: name }), "+", () => ctx.newSession(p), "sl-add"),
      iconBtn(`${t("More …")} ${name}`, "⋯", () => ctx.sheet(p), "sl-add"),
    ),
    closed
      ? ""
      : h(
          "div",
          { class: "sl-block-body" },
          ...sessionSections(own, id, ctx.actions, ctx.searching),
          own.length || children.length ? null : h("div", { class: "sl-hint" }, t("No sessions yet")),
          ...children,
        ),
  );
  return box;
}

/** The block of a main project with its subprojects; null while the list is trimmed and nothing in it matches */
export function projectBlock(main: Project, rows: ListRow[], ctx: ProjectBlockContext): HTMLElement | null {
  if (ctx.trimmed && !rows.length) return null;
  return block(main, split(main, rows), ctx, 0);
}
