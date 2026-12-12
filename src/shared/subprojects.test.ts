// Tests for subprojects.ts: chains, dotted names, inherited settings, the project of a session, deleting.
import { describe, expect, it } from "vitest";
import type { Project } from "./api";
import {
  childrenOf,
  descendants,
  mainOf,
  pathName,
  PROJECT_SETTINGS,
  projectChain,
  removeProject,
  resolveProject,
  sessionProject,
} from "./subprojects";

const main: Project = {
  id: "m",
  name: "PiBar",
  hostId: "h",
  dir: "~/pibar",
  collapsed: false,
  preset: "fast",
  view: "technical",
  spec: "Use Rust.",
  systemPrompt: "custom",
  customPrompt: "Be terse.",
};
const web: Project = { id: "w", name: "Webapp", hostId: "h", dir: "~/pibar", collapsed: false, parentId: "m" };
const login: Project = {
  id: "l",
  name: "Login Flow",
  hostId: "h",
  dir: "~/pibar",
  collapsed: false,
  parentId: "w",
  own: ["view", "spec"],
  view: "natural",
  spec: "Only the login.",
};
const list = [main, web, login];

describe("chains and names", () => {
  it("walks from the main project down", () => {
    expect(projectChain(list, login).map((p) => p.id)).toEqual(["m", "w", "l"]);
    expect(pathName(list, login)).toBe("PiBar.Webapp.Login Flow");
    expect(mainOf(list, login)?.id).toBe("m");
    expect(childrenOf(list, "m").map((p) => p.id)).toEqual(["w"]);
    expect(descendants(list, "m").map((d) => `${d.project.id}${d.depth}`)).toEqual(["w1", "l2"]);
  });
  it("survives a missing parent and a cycle", () => {
    const orphan: Project = { ...web, id: "o", parentId: "gone" };
    expect(mainOf([orphan], orphan)).toBeUndefined();
    const a: Project = { ...web, id: "a", parentId: "b" };
    const b: Project = { ...web, id: "b", parentId: "a" };
    expect(projectChain([a, b], a).length).toBe(2);
    expect(mainOf([a, b], a)).toBeUndefined();
  });
});

describe("resolveProject", () => {
  it("inherits every setting by default, the parents' specification included", () => {
    const r = resolveProject(list, web);
    expect([r.name, r.preset, r.view, r.systemPrompt, r.customPrompt]).toEqual([
      "PiBar.Webapp",
      "fast",
      "technical",
      "custom",
      "Be terse.",
    ]);
    expect(r.specs).toEqual([{ name: "PiBar", spec: "Use Rust." }]);
  });
  it("keeps own settings and only its own specification when spec is its own", () => {
    const r = resolveProject(list, login);
    expect([r.view, r.preset]).toEqual(["natural", "fast"]);
    expect(r.specs).toEqual([{ name: "PiBar.Webapp.Login Flow", spec: "Only the login." }]);
  });
  it("appends an own specification after the inherited ones", () => {
    const sub: Project = { ...web, spec: "Mobile first." };
    expect(resolveProject([main, sub], sub).specs.map((s) => s.name)).toEqual(["PiBar", "PiBar.Webapp"]);
  });
  it("inherits the colour names unless the subproject has its own", () => {
    const m: Project = { ...main, colorLabels: { red: "Bug" } };
    const own: Project = { ...web, own: ["colors"], colorLabels: { red: "Blocker" } };
    expect(resolveProject([m, web], web).colorLabels).toEqual({ red: "Bug" });
    expect(resolveProject([m, own], own).colorLabels).toEqual({ red: "Blocker" });
  });
  it("leaves a main project as it is", () => {
    expect(resolveProject(list, main).specs).toEqual([{ name: "PiBar", spec: "Use Rust." }]);
  });
});

describe("notify and daily", () => {
  const quiet: Project = {
    ...main,
    id: "q",
    notify: "on",
    daily: { pattern: "YYYY-MM-DD_Journal", switchAt: "06:00", night: "keep" },
  };
  const child: Project = { ...web, id: "qc", parentId: "q" };
  const own: Project = { ...web, id: "qo", parentId: "q", own: ["notify"], notify: "off" };
  const ownEmpty: Project = { ...web, id: "qe", parentId: "q", own: ["notify"] };
  const l = [quiet, child, own, ownEmpty];

  it("notify is an inheritable setting", () => {
    expect(PROJECT_SETTINGS).toContain("notify");
  });
  it("a subproject inherits notify unless it keeps its own", () => {
    expect(resolveProject(l, quiet).notify).toBe("on");
    expect(resolveProject(l, child).notify).toBe("on");
    expect(resolveProject(l, own).notify).toBe("off");
    expect(resolveProject(l, ownEmpty).notify).toBeUndefined();
  });
  it("daily is never inherited", () => {
    expect(resolveProject(l, quiet).daily).toEqual(quiet.daily);
    expect(resolveProject(l, child).daily).toBeUndefined();
  });
});

describe("sessionProject", () => {
  it("finds the main project by folder, the subproject by the meta", () => {
    expect(sessionProject(list, "h", "~/pibar/src")?.id).toBe("m");
    expect(sessionProject(list, "h", "~/pibar", { subproject: "l" })?.id).toBe("l");
    expect(sessionProject(list, "h", "~/other", { subproject: "l" })).toBeUndefined();
  });
  it("ignores a subproject of another main project or a deleted one", () => {
    const other: Project = { ...main, id: "m2", dir: "~/other" };
    const sub2: Project = { ...web, id: "s2", parentId: "m2", dir: "~/other" };
    expect(sessionProject([...list, other, sub2], "h", "~/pibar", { subproject: "s2" })?.id).toBe("m");
    expect(sessionProject(list, "h", "~/pibar", { subproject: "gone" })?.id).toBe("m");
  });
});

describe("removeProject", () => {
  it("takes the subprojects along with a main project", () => {
    const r = removeProject(list, "m");
    expect(r.list).toEqual([]);
    expect(r.removed).toEqual(["m", "w", "l"]);
  });
  it("moves the subprojects of a deleted subproject one level up", () => {
    const r = removeProject(list, "w");
    expect(r.removed).toEqual(["w"]);
    expect(r.parentId).toBe("m");
    expect(r.list.find((p) => p.id === "l")?.parentId).toBe("m");
  });
});
