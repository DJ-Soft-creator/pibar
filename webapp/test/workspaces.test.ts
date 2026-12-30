import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { AccessStore, validRoom } from "../src/server/access.js";
import type { GrantView } from "../src/server/delegationTypes.js";
import { defaults, type Access } from "../src/server/roomTypes.js";
import type { GrantRole, WorkspaceAction, WorkspaceKind } from "../src/server/workspaceTypes.js";
import { Workspaces } from "../src/server/workspaces.js";

const grantId = randomUUID(),
  otherGrant = randomUUID(),
  bobGrant = randomUUID();
function grants(user: string): GrantView[] {
  return (user === "alice" ? [grantId, otherGrant] : user === "bob" ? [bobGrant] : []).map((id) => ({
    id,
    name: "Host",
    files: "none",
  }));
}
function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "pibar-workspaces-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "workspaces.json");
  let ws = new Workspaces(dir);
  const reload = () => (ws = new Workspaces(dir));
  const users = new Map(
    ["alice", "bob", "carol", "dan", "eve", "admin"].map((id) => [
      id,
      { username: id.toUpperCase(), private: "not public" },
    ]),
  );
  const access: Access = { identities: [], requests: [], rooms: [] };
  function dm(a: string, b: string) {
    const id = randomUUID();
    access.rooms.push({ id, dm: true, name: "DM", members: [a, b], policy: defaults() });
    return id;
  }
  const view = (user: string) => ws.view(user, access, users, grants(user));
  const item = (user: string, id: string) => view(user).items.find((x) => x.id === id);
  const mutate = (user: string, body: unknown) => ws.mutate(user, body, access, users, grants(user));
  function ok(user: string, body: WorkspaceAction) {
    const result = mutate(user, body);
    assert.equal(result.status, 200, JSON.stringify(body));
    assert.ok(result.id);
    if ("id" in body) assert.equal(result.id, body.id);
    return result.id;
  }
  const create = (kind: WorkspaceKind, parent?: string, user = "alice") =>
    ok(user, { action: "create", name: ` ${kind} `, grantId: grants(user)[0]!.id, kind, parent, confirmShare: true });
  const share = (id: string, userId: string, role: GrantRole | null, user = "alice") =>
    ok(user, { action: "share", id, userId, role });
  return { dir, path, ws, reload, users, access, dm, view, item, mutate, ok, create, share };
}

test("account IDs isolate empty trees; synthetic sessions have a fresh fixed ceiling, durable ID and separate mode", (t) => {
  const { dir, path, ws, users, access, view, create, mutate } = fixture(t);
  assert.deepEqual(view("alice"), { username: "ALICE", items: [], grants: grants("alice") });
  const folder = create("project");
  const id = create("session", folder);
  assert.deepEqual(view("admin").items, []);
  assert.equal(ws.resolve("admin", id, access), undefined);
  assert.equal(ws.resolve("alice", folder, access), undefined);
  assert.deepEqual(mutate("bob", { action: "delete", id }), { status: 404 });
  assert.equal(mutate("ghost", { action: "create", kind: "session", name: "me" }).status, 403);
  users.get("alice")!.username = "RENAMED";
  users.get("bob")!.username = "ALICE";
  assert.deepEqual(view("bob").items, []);
  const resolved = ws.resolve("alice", id, access)!;
  assert.equal(resolved.grantId, grantId);
  assert.equal(resolved.owner, "alice");
  const { room, role } = resolved;
  assert.equal(role, "owner");
  assert.ok(validRoom(room));
  assert.deepEqual(room, {
    id,
    name: "session",
    members: ["alice"],
    experts: ["coach", "experte"],
    aiMode: "always",
    policy: {
      models: ["prod", "dev"],
      tools: ["clock", "lookup"],
      mcp: true,
      voice: true,
      attachments: true,
      ai: "always",
    },
  });
  room.members.push("bob");
  room.policy.tools.length = 0;
  assert.equal(ws.resolve("bob", id, access), undefined);
  assert.equal(ws.resolve("alice", id, access)?.room.policy.tools.length, 2);
  ws.setMode(id, "off");
  assert.throws(() => ws.setMode(folder, "mention"));
  assert.throws(() => ws.setMode(id, "host" as never));
  const reload = new Workspaces(dir);
  const saved = reload.resolve("alice", id, access)!.room;
  assert.equal(saved.aiMode, "off");
  assert.equal(saved.policy.ai, "always");
  assert.equal(reload.view("alice", access, users, grants("alice")).items[1]?.ownerName, "RENAMED");
  assert.deepEqual(access.rooms, []);
  assert.deepEqual(readdirSync(dir), ["workspaces.json"]);
  assert.equal(statSync(path).mode & 0o777, 0o600);
});

test("reject malformed actions, untrusted ownership, unsupported capabilities and invalid marks without writes", (t) => {
  const { path, create, mutate } = fixture(t);
  const id = create("session");
  const base = { action: "create", grantId, kind: "session", name: "one" };
  const before = readFileSync(path, "utf8");
  for (const body of [
    null,
    [],
    {},
    "create",
    { action: "unknown", id },
    ...[
      "id",
      "owner",
      "userId",
      "tools",
      "policy",
      "aiMode",
      "cmd",
      "host",
      "members",
      "day",
      "grants",
      "experts",
      "__proto__",
    ].map((key) => ({ ...base, [key]: "evil" })),
    { ...base, kind: "host" },
    { ...base, parent: null },
    { ...base, parent: "../etc" },
    { ...base, parent: id },
    ...[" ", "x".repeat(81), "nul\0", 123].map((name) => ({ ...base, name })),
    { action: "rename", id, name: " " },
    { action: "rename", id, name: "ok", parent: id },
    { action: "delete", id: "../../a" },
    { action: "delete", id, recursive: true },
    { action: "share", id, userId: "bob", role: "owner" },
    { action: "share", id, userId: "bob", role: "toString" },
    { action: "share", id, userId: "bob" },
    { action: "move", id, confirmShare: "true" },
    ...[
      {},
      { reminder: -1 },
      { reminder: 1.2 },
      { reminder: 8.65e15 },
      { reminder: "1" },
      { color: "red" },
      { color: "#fff" },
      { color: "#ffffff;" },
      { archived: 0 },
      { pinned: null },
      { pinned: true, userId: "bob" },
    ].map((m) => ({ action: "mark", id, ...m })),
  ])
    assert.equal(mutate("alice", body).status, 400, JSON.stringify(body));
  assert.equal(readFileSync(path, "utf8"), before);
});

test("effective role is the highest direct or inherited grant, including future children; hidden ancestry stays hidden", (t) => {
  const { ws, access, create, dm, share, item, view, mutate, ok } = fixture(t);
  dm("bob", "alice");
  dm("alice", "carol");
  const hidden = create("folder");
  ok("alice", { action: "rename", id: hidden, name: "confidential" });
  const project = create("project", hidden);
  const id = create("session", project);
  share(id, "bob", "read");
  assert.deepEqual(view("bob").items, [
    { id, kind: "session", name: "session", ownerName: "ALICE", role: "read", shared: true },
  ]);
  assert.equal(mutate("bob", { action: "rename", id, name: "no" }).status, 403);
  share(project, "bob", "write");
  assert.equal(item("bob", id)?.role, "write");
  assert.equal(item("bob", id)?.parent, project);
  assert.equal(item("bob", project)?.parent, undefined);
  assert.ok(!JSON.stringify(view("bob")).includes(hidden));
  assert.equal(mutate("bob", { action: "rename", id, name: "no" }).status, 403);
  share(id, "bob", "edit");
  ok("bob", { action: "rename", id, name: "revised" });
  assert.equal(item("alice", id)?.name, "revised");
  assert.equal(mutate("bob", { action: "share", id, userId: "carol", role: "read" }).status, 403);
  share(project, "carol", "read");
  assert.deepEqual(new Set(ws.resolve("bob", id, access)?.room.members), new Set(["alice", "bob", "carol"]));
  share(hidden, "bob", "manage");
  assert.equal(
    mutate("alice", { action: "create", kind: "session", name: "not confirmed", grantId, parent: project }).status,
    409,
  );
  const future = create("session", project);
  assert.equal(ws.resolve("carol", future, access)?.role, "read");
  assert.equal(ws.resolve("bob", id, access)?.role, "manage");
  assert.equal(item("bob", project)?.parent, hidden);
  assert.deepEqual(item("alice", id)?.grants, [{ userId: "bob", role: "edit" }]);
  share(hidden, "bob", null);
  assert.equal(ws.resolve("bob", id, access)?.role, "edit");
  share(id, "bob", null);
  assert.equal(ws.resolve("bob", id, access)?.role, "write");
  share(project, "bob", null);
  assert.deepEqual(view("bob").items, []);
  assert.equal(item("alice", project)?.shared, true);
  assert.equal(item("alice", hidden)?.shared, false);
});

test("delegation and contact metadata require mutual DMs, not requests, ordinary rooms or self; management is not ownership", (t) => {
  const { create, dm, share, mutate, access, item, view } = fixture(t);
  const folder = create("folder");
  const id = create("session", folder);
  dm("alice", "bob");
  dm("alice", "carol");
  dm("bob", "carol");
  dm("alice", "dan");
  dm("eve", "bob");
  access.requests.push({ id: "request", from: "alice", to: "eve" });
  access.rooms.push({ id: randomUUID(), name: "not DM", members: ["alice", "eve"], policy: defaults() });
  share(folder, "bob", "manage");
  share(id, "dan", "read");
  assert.deepEqual(item("bob", id)?.contacts, [{ id: "carol", username: "CAROL" }]);
  assert.deepEqual(item("bob", id)?.grants, []);
  assert.doesNotMatch(JSON.stringify(view("bob")), /dan|DAN|eve|EVE|not public/);
  for (const userId of ["bob", "alice", "dan", "eve", "admin", "unknown"]) {
    for (const role of ["manage", null]) assert.equal(mutate("bob", { action: "share", id, userId, role }).status, 403);
  }
  for (const body of [
    { action: "delete", id },
    { action: "move", id, confirmShare: true },
    { action: "create", kind: "session", name: "inside", grantId: bobGrant, parent: folder },
  ])
    assert.ok(mutate("bob", body).status >= 400);
  assert.equal(mutate("alice", { action: "share", id, userId: "alice", role: "read" }).status, 403);
  share(id, "carol", "manage", "bob");
  assert.deepEqual(item("bob", id)?.grants, [{ userId: "carol", role: "manage" }]);
  assert.equal(item("carol", id)?.role, "manage");
  share(id, "carol", null, "bob");
  assert.equal(item("carol", id), undefined);
  assert.equal(item("dan", id)?.role, "read");
});

test("personal marks are isolated, partially editable by a reader, durable, clearable and removed on loss of access", (t) => {
  const { dir, access, users, dm, share, ok, create, item } = fixture(t);
  const folder = create("folder");
  const id = create("session", folder);
  dm("alice", "bob");
  share(folder, "bob", "read");
  ok("alice", { action: "mark", id, archived: true, color: "#aaBBcc" });
  ok("bob", { action: "mark", id, pinned: true, reminder: 123 });
  ok("bob", { action: "mark", id, color: "#012345" });
  assert.equal(item("alice", id)?.color, "#aaBBcc");
  assert.equal(item("alice", id)?.reminder, undefined);
  assert.equal(item("alice", id)?.pinned, undefined);
  const saved = new Workspaces(dir).view("bob", access, users, grants("bob")).items.find((e) => e.id === id)!;
  assert.deepEqual(saved, {
    id,
    parent: folder,
    kind: "session",
    name: "session",
    role: "read",
    shared: true,
    ownerName: "ALICE",
    pinned: true,
    reminder: 123,
    color: "#012345",
  });
  ok("bob", { action: "mark", id, reminder: 0, color: "" });
  assert.equal(item("bob", id)?.reminder, undefined);
  assert.equal(item("bob", id)?.color, undefined);
  assert.equal(item("bob", id)?.pinned, true);
  share(folder, "bob", null);
  share(folder, "bob", "read");
  assert.equal(item("bob", id)?.pinned, undefined);
  assert.equal(item("alice", id)?.archived, true);
});

test("only confirmed moves can broaden access; prevent cycles, invalid destinations, foreign trees and recursive deletion", (t) => {
  const { create, dm, share, ok, mutate, item } = fixture(t);
  const folder = create("folder");
  const child = create("project", folder);
  const session = create("session", child);
  const destination = create("project");
  const shared = create("folder", destination);
  const foreign = create("folder", undefined, "bob");
  dm("alice", "bob");
  share(destination, "bob", "edit");
  share(foreign, "alice", "manage", "bob");
  for (const parent of [folder, child, session, foreign, randomUUID()])
    assert.ok(mutate("alice", { action: "move", id: folder, parent, confirmShare: true }).status >= 400);
  assert.equal(mutate("alice", { action: "delete", id: folder }).status, 409);
  const move = { action: "move", id: folder, parent: shared } as const;
  assert.deepEqual(mutate("alice", move), { status: 409 });
  assert.equal(mutate("alice", Object.assign(Object.create({ confirmShare: true }), move)).status, 400);
  assert.equal(item("bob", session), undefined);
  share(folder, "bob", "read");
  assert.equal(mutate("alice", { ...move, confirmShare: false }).status, 409);
  assert.equal(item("bob", session)?.role, "read");
  ok("alice", { ...move, confirmShare: true });
  assert.equal(item("bob", session)?.role, "edit");
  assert.equal(item("bob", folder)?.parent, shared);
  ok("alice", { action: "move", id: folder });
  assert.equal(item("bob", session)?.role, "read");
  assert.equal(item("bob", folder)?.parent, undefined);
  for (const id of [session, child, folder]) ok("alice", { action: "delete", id });
  assert.equal(item("alice", folder), undefined);
});

test("daily journals are real calendar days, unique per owner and grant and always private at root", (t) => {
  const { dir, access, users, ok, dm, create, item, mutate } = fixture(t);
  dm("alice", "bob");
  const parent = create("folder");
  const journal = { action: "journal", grantId, day: "2028-02-29" } as const;
  const id = ok("alice", journal);
  assert.equal(ok("alice", journal), id);
  assert.notEqual(ok("bob", { ...journal, grantId: bobGrant }), id);
  assert.notEqual(ok("alice", { ...journal, grantId: otherGrant }), id);
  assert.equal(new Workspaces(dir).mutate("alice", journal, access, users, grants("alice")).id, id);
  assert.equal(item("alice", id)?.day, journal.day);
  assert.equal(item("alice", id)?.kind, "session");
  assert.equal(item("alice", id)?.parent, undefined);
  assert.equal(item("alice", id)?.shared, false);
  assert.equal(item("bob", id), undefined);
  for (const day of ["0000-01-01", "2027-02-29", "2028-04-31", "2028-00-01", "2028-1-01", "today", 1, null])
    assert.equal(mutate("alice", { ...journal, day }).status, 400);
  assert.equal(mutate("alice", { ...journal, parent }).status, 400);
  assert.equal(mutate("alice", { action: "move", id, parent, confirmShare: true }).status, 403);
  assert.equal(mutate("alice", { action: "share", id, userId: "bob", role: "read" }).status, 403);
});

test("DM removal is effective even before prune, a new DM cannot resurrect grants, and prune persists", (t) => {
  const { dir, ws, access, users, ok, dm, create, share, view, item } = fixture(t);
  const old = dm("alice", "bob");
  dm("carol", "alice");
  const folder = create("folder");
  const id = create("session", folder);
  share(folder, "bob", "write");
  share(id, "bob", "read");
  share(id, "carol", "read");
  ok("bob", { action: "mark", id, pinned: true });
  const original = { ...access, rooms: [...access.rooms] };
  access.rooms = access.rooms.filter((r) => r.id !== old);
  assert.equal(ws.resolve("bob", id, access), undefined);
  assert.deepEqual(view("bob").items, []);
  assert.deepEqual(item("alice", folder)?.grants, []);
  dm("alice", "bob");
  assert.equal(new Workspaces(dir).resolve("bob", id, access), undefined);
  ws.prune(access);
  const reload = new Workspaces(dir);
  assert.deepEqual(reload.view("bob", original, users, grants("bob")).items, []);
  assert.deepEqual(reload.resolve("carol", id, access)?.room.members, ["alice", "carol"]);
});

test("item and account deletion remove just the owned transcripts, grants and marks", (t) => {
  const { dir, ws, access, users, dm, ok, create, share } = fixture(t);
  const store = new AccessStore(dir);
  const folder = create("project");
  const one = create("session", folder),
    two = create("session", folder),
    other = create("session", undefined, "bob");
  dm("alice", "bob");
  share(folder, "bob", "edit");
  share(other, "alice", "write", "bob");
  ok("alice", { action: "mark", id: other, color: "#123456" });
  for (const id of [one, two, other]) {
    const { room } = ws.resolve("alice", id, access)!;
    store.store(room, { lines: [{ author: "bob", role: "user", text: "hello" }], threads: [], todos: [] });
  }
  const exists = (id: string) => existsSync(join(dir, `room-${id}.json`));
  ok("alice", { action: "delete", id: one });
  assert.equal(exists(one), false);
  assert.ok(exists(two));
  ws.removeUser("alice");
  assert.equal(exists(two), false);
  assert.ok(exists(other));
  assert.doesNotMatch(readFileSync(join(dir, "workspaces.json"), "utf8"), /alice|#123456/);
  const reload = new Workspaces(dir);
  assert.deepEqual(reload.view("alice", access, users, []).items, []);
  assert.deepEqual(
    reload.view("bob", access, users, grants("bob")).items.map((x) => x.id),
    [other],
  );
  const { room } = reload.resolve("bob", other, access)!;
  assert.deepEqual(room.members, ["bob"]);
  assert.equal(store.history(room)[0]?.text, "hello");
});

test("depth and room participant limits are checked across the entire affected subtree", (t) => {
  const { create, dm, users, share, mutate, item } = fixture(t);
  let parent = create("folder");
  for (let i = 1; i < 15; i++) parent = create("folder", parent);
  const folder = create("folder");
  const id = create("session", folder);
  assert.equal(mutate("alice", { action: "move", id: folder, parent }).status, 400);
  assert.equal(item("alice", folder)?.parent, undefined);
  for (let i = 0; i < 100; i++) {
    const user = `user${i}`;
    users.set(user, { username: user, private: "" });
    dm("alice", user);
    if (i < 99) share(id, user, "read");
  }
  assert.equal(mutate("alice", { action: "share", id: folder, userId: "user99", role: "read" }).status, 400);
  assert.equal(item("user99", folder), undefined);
});

test("missing, foreign, stale and cross-host grants cannot create or change bindings", (t) => {
  const { ws, access, users, create, mutate, share, dm, view, item, ok } = fixture(t);
  const folder = create("folder");
  const id = create("session", folder);
  dm("alice", "bob");
  share(folder, "bob", "manage");
  assert.equal(item("alice", id)?.grantId, grantId);
  assert.ok(!JSON.stringify(view("bob")).includes(grantId));
  const resolved = ws.resolve("bob", id, access)!;
  assert.equal(resolved.owner, "alice");
  assert.equal(resolved.grantId, grantId);
  const add = { action: "create", name: "next", kind: "project" } as const;
  const journal = { action: "journal", day: "2028-01-01" } as const;
  const other = ok("alice", { ...add, grantId: otherGrant });
  for (const body of [add, journal]) {
    assert.equal(mutate("alice", body).status, 400);
    for (const invalid of [bobGrant, randomUUID()])
      assert.equal(mutate("alice", { ...body, grantId: invalid }).status, 403);
  }
  assert.equal(mutate("alice", { ...add, grantId: otherGrant, parent: folder, confirmShare: true }).status, 400);
  assert.equal(mutate("alice", { action: "move", id, parent: other, confirmShare: true }).status, 400);
  ok("alice", { ...journal, grantId });
  const stale = (body: unknown) => ws.mutate("alice", body, access, users, []).status;
  for (const body of [
    { ...journal, grantId },
    { action: "rename", id, name: "new" },
    { action: "move", id },
    { action: "share", id, userId: "bob", role: "read" },
  ])
    assert.equal(stale(body), 403);
  assert.equal(stale({ action: "share", id: folder, userId: "bob", role: null }), 200);
  assert.equal(stale({ action: "delete", id }), 200);
});

test("legacy migration requires owner confirmation, top-down same-grant binding and no journal collision", (t) => {
  const { path, reload, access, create, dm, share, mutate, item, ok } = fixture(t);
  dm("alice", "bob");
  dm("alice", "carol");
  const folder = create("folder");
  const id = create("session", folder);
  share(folder, "bob", "manage");
  const journal = { action: "journal", grantId, day: "2028-01-01" } as const;
  const legacy = ok("alice", journal);
  writeFileSync(
    path,
    JSON.stringify(JSON.parse(readFileSync(path, "utf8")), (key, value) => (key === "grantId" ? undefined : value)),
  );
  const ws = reload();
  assert.equal(ws.resolve("bob", id, access)?.role, "manage");
  assert.throws(() => ws.setMode(id, "off"));
  ok("bob", { action: "mark", id, pinned: true });
  const migrate = { action: "migrate", grantId, confirm: true, id } as const;
  for (const body of [
    migrate,
    { ...migrate, id: folder, confirm: false },
    { ...migrate, id: folder, grantId: bobGrant },
    { action: "rename", id, name: "new" },
    { action: "share", id, userId: "carol", role: "read" },
  ])
    assert.ok(mutate("alice", body).status >= 400);
  assert.equal(mutate("bob", { ...migrate, id: folder, grantId: bobGrant }).status, 403);
  share(folder, "bob", null);
  ok("alice", { ...migrate, id: folder });
  reload();
  assert.equal(item("alice", id)?.grantId, undefined);
  assert.ok(mutate("alice", { action: "share", id: folder, userId: "carol", role: "read" }).status >= 400);
  assert.equal(mutate("alice", { ...migrate, grantId: otherGrant }).status, 409);
  ok("alice", migrate);
  assert.equal(mutate("alice", { ...migrate, id: folder, grantId: otherGrant }).status, 409);
  assert.equal(reload().resolve("alice", id, access)?.grantId, grantId);
  assert.notEqual(ok("alice", journal), legacy);
  assert.equal(mutate("alice", { ...migrate, id: legacy }).status, 409);
  ok("alice", { ...migrate, id: legacy, grantId: otherGrant });
  assert.equal(ok("alice", { ...journal, grantId: otherGrant }), legacy);
});

test("malformed persisted entries and invalid graphs fail closed", (t) => {
  const { dir, path, create } = fixture(t);
  const folder = create("folder");
  create("session", folder);
  const [a, b] = JSON.parse(readFileSync(path, "utf8"));
  for (const bad of [
    null,
    {},
    [a, a],
    [b],
    [{ ...a, parent: folder }],
    [a, { ...b, owner: "bob" }],
    [a, { ...b, grantId: otherGrant }],
    [{ ...a, grantId: undefined }, b],
    [{ ...a, grantId: null }],
    [{ ...a, kind: "session" }, b],
    [{ ...a, id: "../bad" }],
    [{ ...a, host: "local" }],
    [{ ...a, grants: [{ userId: "bob", role: "owner", dm: "dm" }] }],
    [{ ...a, marks: [{ userId: "alice", owner: "bob" }] }],
    [a, { ...b, day: "2028-01-01" }],
  ]) {
    writeFileSync(path, JSON.stringify(bad));
    assert.throws(() => new Workspaces(dir), /Invalid workspaces/);
  }
});

test("a failed atomic rename does not publish an in-memory change or leave a temporary file", (t) => {
  const { dir, path, view, mutate } = fixture(t);
  mkdirSync(path);
  assert.throws(() => mutate("alice", { action: "create", kind: "folder", grantId, name: "secret" }));
  assert.deepEqual(view("alice").items, []);
  assert.deepEqual(readdirSync(dir), ["workspaces.json"]);
});
