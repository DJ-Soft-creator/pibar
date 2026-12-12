// Notification setting of a session for web push: session over project, subproject inherits unless it owns the setting,
// folders match like projectAt of the desktop (home written as ~ or absolute, innermost project wins).
import { test } from "node:test";
import assert from "node:assert/strict";
import type { ProjectValue } from "../src/server/meta.js";
import { notifyOf, projectAt, sessionProjectOf } from "../src/server/notifyPolicy.js";

const P = (id: string, extra: Record<string, unknown> = {}): ProjectValue => ({
  id,
  name: id,
  hostId: "h",
  dir: "~/work",
  collapsed: false,
  ...extra,
});

test("projectAt: host and folder, innermost wins, ~ and absolute home are the same folder", () => {
  const list = [P("a"), P("b", { dir: "~/work/deep" }), P("c", { hostId: "other" }), P("s", { parentId: "a" })];
  assert.equal(projectAt(list, "h", "/home/me/work/x")?.id, "a");
  assert.equal(projectAt(list, "h", "~/work/deep/x/")?.id, "b");
  assert.equal(projectAt(list, "other", "~/work")?.id, "c");
  assert.equal(projectAt(list, "h", "~/else"), undefined);
  // a subproject never matches by folder; the home folder takes no folders inside it
  assert.equal(projectAt([P("s", { parentId: "a" })], "h", "~/work"), undefined);
  assert.equal(projectAt([P("home", { dir: "~" })], "h", "~/x"), undefined);
});

test("notifyOf: own choice, then the project's, else undefined", () => {
  const list = [P("a", { notify: "on" })];
  assert.equal(notifyOf(list, "h", "~/work", undefined), "on");
  assert.equal(notifyOf(list, "h", "~/work", { notify: "off" }), "off");
  assert.equal(notifyOf(list, "h", "~/work", { notify: "garbage" }), "on");
  assert.equal(notifyOf(list, "h", "~/else", {}), undefined);
  assert.equal(notifyOf([P("a")], "h", "~/work", null), undefined);
  assert.equal(notifyOf([], "h", "~/work", { notify: "on" }), "on");
});

test("notifyOf: a subproject inherits unless it owns the setting; a subproject of another project is ignored", () => {
  const list = [
    P("a", { notify: "off" }),
    P("s1", { parentId: "a" }),
    P("s2", { parentId: "a", own: ["notify"], notify: "on" }),
    P("s3", { parentId: "s2", own: [] }),
    P("z", { dir: "~/zzz" }),
  ];
  assert.equal(notifyOf(list, "h", "~/work", { subproject: "s1" }), "off");
  assert.equal(notifyOf(list, "h", "~/work", { subproject: "s2" }), "on");
  assert.equal(notifyOf(list, "h", "~/work", { subproject: "s3" }), "on");
  assert.equal(sessionProjectOf(list, "h", "~/zzz", { subproject: "s2" })?.id, "z");
  assert.equal(notifyOf(list, "h", "~/zzz", { subproject: "s2" }), undefined);
});

test("notifyOf: a broken parent chain or a cycle does not hang", () => {
  const list = [P("a"), P("x", { parentId: "y", own: [] }), P("y", { parentId: "x", own: [] })];
  assert.equal(notifyOf(list, "h", "~/work", { subproject: "x" }), undefined);
});
