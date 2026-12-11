import { describe, expect, it } from "vitest";
import type { Project } from "./api";
import {
  fileInFolder,
  moveFolder,
  moveProject,
  projectFolders,
  projectUnits,
  renameFolder,
  sortProjects,
  stepFolder,
  stepProject,
} from "./projects";

const p = (id: string, extra: Partial<Project> = {}): Project => ({
  id,
  name: id,
  hostId: "h",
  dir: `~/${id}`,
  collapsed: false,
  ...extra,
});
const ids = (list: Project[]) => sortProjects([...list]).map((x) => x.id);
const units = (list: Project[]) =>
  projectUnits(list).map((u) =>
    u.folder ? `${u.folder}:${u.projects.map((x) => x.id).join(",")}` : u.projects[0]!.id,
  );

describe("project order and folders", () => {
  it("sorts by order, unarranged ones after in list order", () => {
    expect(ids([p("a"), p("b", { order: 20 }), p("c", { order: 10 })])).toEqual(["c", "b", "a"]);
  });

  it("puts a folder where its first project is", () => {
    const list = [p("a"), p("b", { folder: "F" }), p("c"), p("d", { folder: "F" })];
    expect(units(list)).toEqual(["a", "F:b,d", "c"]);
    expect(projectFolders(list)).toEqual(["F"]);
  });

  it("moves a project and into the target's folder", () => {
    const list = [p("a"), p("b", { folder: "F" }), p("c")];
    const changed = moveProject(list, "a", "b", true);
    expect(units(list)).toEqual(["F:b,a", "c"]);
    expect(changed.map((x) => x.id)).toContain("a");
  });

  it("steps a loose project past a whole folder", () => {
    const list = [p("a"), p("b", { folder: "F" }), p("c", { folder: "F" }), p("d")];
    stepProject(list, "a", 1);
    expect(units(list)).toEqual(["F:b,c", "a", "d"]);
    stepProject(list, "c", -1);
    expect(units(list)).toEqual(["F:c,b", "a", "d"]);
  });

  it("steps folders and subprojects among siblings", () => {
    const list = [p("a"), p("b", { folder: "F" }), p("s1", { parentId: "a" }), p("s2", { parentId: "a" })];
    stepFolder(list, "F", -1);
    expect(units(list)).toEqual(["F:b", "a"]);
    stepProject(list, "s2", -1);
    expect(ids(list).filter((x) => x.startsWith("s"))).toEqual(["s2", "s1"]);
  });

  it("files projects in a folder, takes them out and renames", () => {
    const list = [p("a"), p("b"), p("c")];
    fileInFolder(list, ["b", "c"], "New");
    expect(units(list)).toEqual(["a", "New:b,c"]);
    fileInFolder(list, ["b"], "");
    expect(units(list)).toEqual(["a", "New:c", "b"]);
    renameFolder(list, "New", "Old");
    expect(projectFolders(list)).toEqual(["Old"]);
    moveFolder(list, "Old", { projectId: "a" }, false);
    expect(units(list)).toEqual(["Old:c", "a", "b"]);
    renameFolder(list, "Old", "");
    expect(projectFolders(list)).toEqual([]);
  });
});
