// The server-side notification rule (webapp/src/server/notifyRule.ts, spec 2.7 of JOURNAL_BAR_TASKS): the session's
// own `notify`, else the project it lies in – folder prefix like projectAt (src/shared/projects.ts), "move to
// project" (meta.project) and the subproject (meta.subproject) – with the setting inherited over `parentId` unless
// the subproject keeps it (Project.own, like PROJECT_SETTINGS in src/shared/subprojects.ts). The webapp server
// rebuilds these few pure helpers itself (like slotGate.ts); this test keeps it in step with src/shared.
import { test } from "node:test";
import assert from "node:assert/strict";
import { inFolder, normFolder, notifyFor, notifyOwnerOf, projectAt, sessionProject, type NotifyProject } from "../src/server/notifyRule.js";

const main = (over: Partial<NotifyProject> = {}): NotifyProject => ({ id: "p1", hostId: "h1", dir: "/w/proj", ...over });
const child = (over: Partial<NotifyProject> = {}): NotifyProject => ({ id: "p2", hostId: "h1", dir: "/w/proj", parentId: "p1", ...over });

test("normFolder/inFolder: home as ~, nested folders, ~ itself does not swallow its folders", () => {
  assert.equal(normFolder("/Users/me/x//"), "~/x");
  assert.ok(inFolder("/w/proj/deep/a.txt", "/w/proj"));
  assert.ok(inFolder("/w/proj", "/w/proj"));
  assert.ok(!inFolder("/w/project", "/w/proj"));
  assert.ok(!inFolder("/home/me/x", "~")); // "~" stands for the home folder itself, not for folders inside it
  assert.ok(inFolder("~/x", "/home/me/x")); // the same folder in both forms
  assert.ok(!inFolder("/other", "/w/proj"));
});

test("projectAt: same host, the innermost folder wins; subprojects never match", () => {
  const list = [main(), { id: "p3", hostId: "h1", dir: "/w" }, child({ dir: "/w/proj/deep" }), main({ id: "px", hostId: "h2" })];
  assert.equal(projectAt(list, "h1", "/w/proj/deep/a")?.id, "p1", "longest folder wins over /w");
  assert.equal(projectAt(list, "h1", "/w/else")?.id, "p3");
  assert.equal(projectAt(list, "h9", "/w/proj"), undefined, "another host never matches");
  assert.equal(projectAt([], "h1", "/w"), undefined);
});

test("sessionProject: folder prefix, meta.project (same host) first, subproject only below its main project", () => {
  const list = [main({ notify: "off" }), child(), main({ id: "px", hostId: "h2", dir: "/x" })];
  assert.equal(sessionProject(list, undefined, "h1", "/w/proj/deep")?.id, "p1");
  // "Move to project" counts even outside the folder – but only on the session's own host
  assert.equal(sessionProject(list, { project: "px" }, "h1", "/y")?.id, undefined);
  assert.equal(sessionProject(list, { project: "px" }, "h2", "/y")?.id, "px");
  // the subproject of the session's meta, as long as it lies below the same main project
  assert.equal(sessionProject(list, { subproject: "p2" }, "h1", "/w/proj")?.id, "p2");
  assert.equal(sessionProject(list, { subproject: "p2", project: "px" }, "h2", "/y")?.id, "px", "a subproject of another family is ignored");
  assert.equal(sessionProject(list, { subproject: "gone" }, "h1", "/w/proj")?.id, "p1");
});

test("notifyOwnerOf: inherited over parentId unless the subproject keeps notify for itself", () => {
  const list = [main({ notify: "on" }), child(), child({ id: "p3", parentId: "p2" })];
  assert.equal(notifyOwnerOf(list, child())?.id, "p1", "a subproject without own inherits");
  assert.equal(notifyOwnerOf(list, list[2]!)?.id, "p1", "two levels deep");
  const own = child({ own: ["preset", "notify"] });
  assert.equal(notifyOwnerOf(list, own)?.id, "p2", "own with notify keeps it for itself");
  assert.equal(notifyOwnerOf(list, child({ own: ["preset"] }))?.id, "p1");
  // a broken chain (cycle) ends, it does not hang
  const loop = [child({ id: "a", parentId: "b" }), child({ id: "b", parentId: "a" })];
  assert.notEqual(notifyOwnerOf(loop, loop[0]!), undefined);
});

test("notifyFor: own value first, then the project's, garbage counts as unset, fallback when nothing is set", () => {
  const list = [main({ notify: "off" }), child()];
  assert.equal(notifyFor({ notify: "on" }, list, "h1", "/w/proj"), "on", "the session's own value wins");
  assert.equal(notifyFor({ notify: "yes" }, list, "h1", "/w/proj"), "off", "a broken value is unset, not an error");
  assert.equal(notifyFor(undefined, list, "h1", "/w/proj"), "off", "empty inherits from the project");
  assert.equal(notifyFor(undefined, list, "h1", "/w/proj", "on"), "off");
  assert.equal(notifyFor(undefined, [], "h1", "/w"), null, "no project, no setting, no fallback");
  assert.equal(notifyFor(undefined, [], "h1", "/w", "on"), "on");
  // the fallback only counts when nothing is set at all
  assert.equal(notifyFor({ notify: "off" }, [], "h1", "/w", "on"), "off");
});

test("notifyFor through the webapp's project fields: meta.project and an inherited subproject", () => {
  const list = [main({ notify: "off", dir: "/w/proj" }), child({ dir: "/w/proj" })];
  assert.equal(notifyFor({ project: "p1" }, list, "h1", "/elsewhere"), "off", "moved into the project");
  assert.equal(notifyFor({ subproject: "p2" }, list, "h1", "/w/proj"), "off", "the subproject inherits the main project");
  const keeps = child({ id: "p2", own: ["notify"], notify: "on" });
  assert.equal(notifyFor({ subproject: "p2" }, [main({ notify: "off" }), keeps], "h1", "/w/proj"), "on");
});