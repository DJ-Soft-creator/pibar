// Project folders in the webapp's session list (like src/main/projectFolders.ts): a named container that files
// main projects together. A folder is the `folder` field of its projects (@shared/projects projectUnits), so it
// syncs with the desktop through them. Open/closed is a list setting ("f:<name>"), like the other blocks.
import type { Project } from "@shared/api";
import { h, openModal, toast } from "@shared/dom";
import { t } from "@shared/i18n";
import { fileInFolder, folderOf, projectFolders, renameFolder, type ProjectUnit } from "@shared/projects";
import { button } from "../ui";
import { folderGrip, stepFolderBy } from "./sessionsArrange";
import { isCollapsed, projects, saveProjects, toggleCollapsed } from "./sessionsData";
import { actionSheet, run, type SheetItem } from "./sessionsUi";

const save = (changed: Project[]) => run(() => saveProjects(changed));

const taken = (name: string, keep = "") => name !== keep && projectFolders(projects()).includes(name);

/** Ask for a name; `then` gets the trimmed, free name */
function nameDialog(title: string, value: string, then: (name: string) => void, keep = "") {
  const input = h("input", { type: "text", value, placeholder: t("e.g. Customers or Private") });
  const done = () => {
    const name = input.value.trim();
    if (!name) return input.focus();
    if (taken(name, keep)) return toast(t("A project folder with this name exists already."), "err");
    close();
    then(name);
  };
  input.addEventListener("keydown", (e) => e.key === "Enter" && done());
  const close = openModal(
    title,
    h("div", { class: "form" }, h("label", { class: "field" }, h("span", { class: "field-label" }, t("Name")), input)),
    [button(t("Cancel"), () => close()), button(t("Save"), done, "primary")],
  );
  setTimeout(() => input.focus(), 0);
}

/** New folder: a name and the projects to file in it */
export function newFolderDialog(first?: Project) {
  const mains = projects().filter((p) => !p.parentId);
  if (!mains.length) return toast(t("Create a project first."), "err");
  const input = h("input", { type: "text", placeholder: t("e.g. Customers or Private") });
  const boxes = mains.map((p) => {
    const box = h("input", { type: "checkbox" });
    box.checked = p === first;
    const where = folderOf(p);
    return { p, box, row: h("label", { class: "check" }, box, ` ${p.name}`, where ? h("small", {}, ` · ${where}`) : null) };
  });
  const done = () => {
    const name = input.value.trim();
    if (!name) return input.focus();
    if (taken(name)) return toast(t("A project folder with this name exists already."), "err");
    const ids = boxes.filter((b) => b.box.checked).map((b) => b.p.id);
    if (!ids.length) return toast(t("Choose at least one project for the folder."), "err");
    close();
    save(fileInFolder(projects(), ids, name));
  };
  const close = openModal(
    t("New project folder"),
    h(
      "div",
      { class: "form" },
      h("label", { class: "field" }, h("span", { class: "field-label" }, t("Name")), input),
      h("div", { class: "field" }, h("span", { class: "field-label" }, t("Projects in the folder")), h("div", { class: "sl-folder-pick" }, ...boxes.map((b) => b.row))),
      h("p", { class: "hint" }, t("A folder exists as long as a project is in it.")),
    ),
    [button(t("Cancel"), () => close()), button(t("Save"), done, "primary")],
  );
}

/** Sheet entries of a main project: into another folder, a new one, out of its folder */
export function folderItems(p: Project): SheetItem[] {
  const current = folderOf(p);
  return [
    ...projectFolders(projects())
      .filter((f) => f !== current)
      .map((f) => ({ label: t("Into folder {folder}", { folder: f }), onSelect: () => save(fileInFolder(projects(), [p.id], f)) })),
    { label: t("New project folder …"), onSelect: () => newFolderDialog(p) },
    ...(current
      ? [{ label: t("Out of folder {folder}", { folder: current }), onSelect: () => save(fileInFolder(projects(), [p.id], "")) }]
      : []),
  ];
}

function folderSheet(name: string) {
  actionSheet(name, [
    {
      label: t("Rename …"),
      onSelect: () =>
        nameDialog(t("Rename project folder"), name, (v) => save(renameFolder(projects(), name, v)), name),
    },
    { label: t("Move up"), onSelect: () => stepFolderBy(name, -1) },
    { label: t("Move down"), onSelect: () => stepFolderBy(name, 1) },
    {
      label: t("Dissolve folder"),
      desc: t("The projects stay, only without a folder."),
      danger: true,
      onSelect: () => save(renameFolder(projects(), name, "")),
    },
  ]);
}

/** A folder block with its project blocks inside (none while it is closed) */
export function folderBlock(u: ProjectUnit, blocks: HTMLElement[]): HTMLElement {
  const id = `f:${u.folder}`;
  const closed = isCollapsed(id);
  const box = h("section", { class: `sl-folder ${closed ? "collapsed" : ""}` });
  box.append(
    h(
      "div",
      { class: "sl-folder-row" },
      folderGrip(box, u.folder),
      h(
        "button",
        { type: "button", class: "sl-folder-head", "aria-expanded": closed ? "false" : "true", onclick: () => toggleCollapsed(id) },
        h("span", { class: "sl-chev" }, "▾"),
        h("span", { class: "sl-folder-icon", "aria-hidden": "true" }, "📁"),
        h("span", { class: "sl-folder-name" }, u.folder),
        h("span", { class: "sl-count", title: t("Projects") }, String(u.projects.length)),
      ),
      h(
        "button",
        { type: "button", class: "icon-btn sl-add", title: t("More …"), "aria-label": `${t("More …")} ${u.folder}`, onclick: () => folderSheet(u.folder) },
        "⋯",
      ),
    ),
    closed ? "" : h("div", { class: "sl-folder-body" }, ...blocks),
  );
  return box;
}
