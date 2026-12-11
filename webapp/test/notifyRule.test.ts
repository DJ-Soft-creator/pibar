// The notification rule of the webapp push (spec 2.7): the copy in webapp/src/server/notifyRule.ts – the session
// meta wins, else the project's notify (folder prefix like projectAt, a subproject inherits over parentId, "own"
// keeps it for itself), else null = nothing chosen. Like slotGate.test.ts, this tests the copy of src/shared.
import { test } from "node:test";
import assert from "node:assert/strict";
import { notifyOf, notifyRule, projectAt, sessionProject, toProjectLike, type ProjectLike } from "../src/server/notifyRule.js";

const proj = (id: string, extra: Partial<ProjectLike> = {}): ProjectLike => ({ id, hostId: "fake", dir: `/w/${id}`, ...extra });

test("notifyRule: the session meta wins over the project", () => {
  const projects = [proj("m", { dir: "/w/p", notify: "off" })];
  assert.equal(notifyRule({ notify: "on" }, projects, "fake", "/w/p"), "on");
  assert.equal(notifyRule({ notify: "off" }, projects, "fake", "/w/p"), "off");
  // a broken value in the meta is ignored like an absent one
  assert.equal(notifyRule({ notify: "yes" }, projects, "fake", "/w/p"), "off");
});

test("notifyRule: the project matches by folder prefix, the innermost wins", () => {
  const projects = [proj("outer", { dir: "/w", notify: "off" }), proj("inner", { dir: "/w/p", notify: "on" })];
  assert.equal(notifyRule(null, projects, "fake", "/w/p/s"), "on");
  assert.equal(notifyRule(undefined, projects, "fake", "/w/other"), "off");
  // another host's project does not count
  assert.equal(notifyRule(null, [proj("m", { dir: "/w/p", notify: "on", hostId: "other" })], "fake", "/w/p"), null);
  // nothing chosen anywhere: null = the default rule
  assert.equal(notifyRule(null, [], "fake", "/w"), null);
});

test("notifyRule: home folders compare as ~ (shortPath/inFolder copy)", () => {
  const projects = [proj("m", { dir: "/Users/me/proj", notify: "on" })];
  assert.equal(notifyRule(null, projects, "fake", "/Users/me/proj/deep"), "on");
  // "~" itself does not take the folders inside it (inFolder)
  const home = [proj("h", { dir: "~", notify: "on" })];
  assert.equal(notifyRule(null, home, "fake", "~"), "on");
  assert.equal(notifyRule(null, home, "fake", "~/x"), null);
});

test("notifyRule: a subproject inherits the notify of its parents", () => {
  const projects = [proj("m", { dir: "/w/p", notify: "on" }), proj("s", { parentId: "m", dir: "/w/p" })];
  assert.equal(notifyRule({ subproject: "s" }, projects, "fake", "/w/p"), "on");
  // the subproject keeps its own only when "own" names it
  const keeps = [proj("m", { dir: "/w/p", notify: "on" }), proj("s", { parentId: "m", dir: "/w/p", own: ["notify"], notify: "off" })];
  assert.equal(notifyRule({ subproject: "s" }, keeps, "fake", "/w/p"), "off");
  // a subproject of another main project does not take the session
  const other = [proj("m", { dir: "/w/p", notify: "on" }), proj("x", { dir: "/w/x", notify: "off" }), proj("s", { parentId: "x", dir: "/w/x" })];
  assert.equal(notifyRule({ subproject: "s" }, other, "fake", "/w/p"), "on");
});

test('notifyRule: meta.project (webapp "Move to project") is the main project of the session', () => {
  const projects = [proj("a", { dir: "/w/a" }), proj("b", { dir: "/w/b", notify: "on" })];
  assert.equal(notifyRule({ project: "b" }, projects, "fake", "/w/a"), "on");
  // an id of no project falls back to the folder match
  assert.equal(notifyRule({ project: "gone" }, projects, "fake", "/w/a"), null);
});

test("projectAt/sessionProject/notifyOf/toProjectLike: the pieces on their own", () => {
  const projects = [proj("m", { dir: "/w", notify: "on" }), proj("s", { parentId: "m", dir: "/w" })];
  assert.equal(projectAt(projects, "fake", "/w/x")?.id, "m");
  assert.equal(projectAt(projects, "other", "/w/x"), undefined);
  assert.equal(sessionProject(projects, "fake", "/w/x", { subproject: "s" })?.id, "s");
  assert.equal(sessionProject(projects, "fake", "/w/x", { subproject: "gone" })?.id, "m");
  assert.equal(notifyOf(projects, projects[1]!), "on"); // the subproject inherits
  assert.equal(toProjectLike({ id: "p", hostId: "fake", dir: "/w", parentId: "m", notify: "on" })?.parentId, "m");
  assert.equal(toProjectLike({ id: "p", hostId: "fake" }), null); // no dir
  assert.equal(toProjectLike(null), null);
});