import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../src/server/app.js";
import { Store } from "../src/server/store.js";
import { defaults, type AdminView, type Room, type RoomView } from "../src/server/access.js";
import type { RoomRuntime } from "../src/server/rooms.js";
import type { DelegatedRuntime, Profile, GrantView } from "../src/server/delegationTypes.js";
import type { WorkspaceView } from "../src/server/workspaceTypes.js";
import { conversation } from "../src/server/conversation.js";
import { NativeHosts } from "../src/server/nativeHosts.js";
import { HostExec } from "../src/server/host/hostexec.js";
import { userHostRuntime } from "../src/server/userHosts.js";

import { pushover, type Notify } from "../src/server/pushover.js";

async function setup(t: TestContext, notify?: Notify) {
  const dir = mkdtempSync(join(tmpdir(), "pibar-shared-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const store = new Store(dir);
  for (const id of ["admin", "one", "two", "three"]) {
    store.saveUser({
      id,
      username: `sample-${id}`,
      role: id === "admin" ? "admin" : "user",
      hash: "",
      salt: "",
      hostIds: [],
      settings: {},
    });
    store.addToken(id, id);
  }
  const calls: Parameters<RoomRuntime["answer"]>[0][] = [];
  const runtime: RoomRuntime = {
    dev: "code3-test",
    userHostPath: dir,
    answer: async (turn) => {
      calls.push(turn);
      return `reply-${calls.length}`;
    },
  };
  const profile: Profile = {
    id: "one-login",
    name: "Personal host",
    address: "pi.example",
    login: "pibar_one",
    uid: 1701,
    port: 22,
    provision: true,
    fingerprint: "fixed",
  };
  const second: Profile = { ...profile, id: "two-login", uid: 1702, login: "pibar_two", fingerprint: "second" };
  const delegated: DelegatedRuntime = {
    profiles: () => [profile, second],
    test: async () => {},
    provision: async () => "create home",
    files: async () => ({ files: [] }),
    answer: async (_p, turn, signal) =>
      runtime.answer(
        { ...turn, tools: [], speaker: "pi", history: turn.history.map((l) => ({ ...l, author: "" })) },
        signal,
      ),
  };
  runtime.delegated = delegated;
  const nativeHosts = new NativeHosts(store, {
    profiles: delegated.profiles,
    spawnNative: () => { throw Error("No static native hosts in this fixture"); },
  }, userHostRuntime(store.hostRequests, dir));
  const server = createServer(createApp(store, { clientDir: join(dir, "client"), rooms: runtime, notify, nativeHosts }));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const addr = server.address();
  assert.ok(addr && typeof addr === "object");
  const { port } = addr;
  async function api<T = unknown>(user: string, path: string, body?: unknown, status = 200): Promise<T> {
    const result = await fetch(`http://127.0.0.1:${port}/api/rooms${path}`, {
      headers: { authorization: `Bearer ${user}`, "content-type": "application/json" },
      method: body ? "POST" : "GET",
      body: JSON.stringify(body),
    });
    assert.equal(result.status, status, `${user} ${path}`);
    return (status >= 400 ? await result.text() : await result.json()) as T;
  }
  const create = (options: Partial<Room> = {}) =>
    api<Room>("admin", "/access/rooms", {
      name: "group",
      members: ["one", "two"],
      policy: { ...defaults(), ai: "mention" },
      ...options,
    });
  async function assign(userId = "one", p = profile, files: GrantView["files"] = "none") {
    await api("admin", "/delegation", { action: "assign", userId, profile: p.id, fingerprint: p.fingerprint, files });
    return store.grants.active(userId)[0]!.id;
  }
  const hosts = async (user: string) => {
    const result = await fetch(`http://127.0.0.1:${port}/api/hosts`, { headers: { authorization: `Bearer ${user}` } });
    assert.equal(result.status, 200);
    return await result.json() as { id: string; name: string }[];
  };
  return { api, create, store, calls, dir, runtime, assign, profile, second, delegated, hosts, nativeHosts };
}

test("host setup is admin-only and binds a one-use plan to user, profile and approval", async (t) => {
  const { api, profile, delegated, store } = await setup(t);
  const path = "/delegation",
    target = { userId: "one", profile: profile.id, fingerprint: profile.fingerprint };
  let changes = 0;
  delegated.provision = async (_p, apply) => {
    if (apply) changes++;
    return "Create account";
  };
  await api("one", path, undefined, 403);
  await api("one", path, { action: "plan", ...target }, 403);
  await api("admin", path, { action: "plan", ...target, login: "other" }, 400);
  await api("admin", path, { action: "apply", ...target }, 409);
  await api("admin", path, { action: "plan", ...target, fingerprint: "old" }, 403);
  const request = "/host-requests";
  await api("one", request, {
    action: "submit",
    name: "My server",
    address: profile.address,
    port: profile.port,
  });
  const id = store.hostRequests.list()[0]!.id;
  const link = { ...target, requestId: id };
  await api("admin", path, { action: "plan", ...link }, 403);
  await api("admin", request, { action: "approve", id });
  await api("admin", path, { action: "plan", ...link, userId: "two" }, 403);
  const { confirmation } = await api<{ confirmation: string }>("admin", path, { action: "plan", ...link });
  assert.equal(changes, 0);
  const apply = { action: "apply", ...link, confirmation };
  await api("admin", path, apply);
  await api("admin", path, apply, 409);
  assert.equal(changes, 1);
  assert.equal(store.grants.active().length, 0);
  const assign = { action: "assign", ...link, files: "read" };
  delegated.test = async () => {
    throw Error();
  };
  await api("admin", path, assign, 503);
  assert.equal(store.grants.active().length, 0);
  delegated.test = async () => {};
  await api("admin", path, assign);
  await api("one", request, { action: "withdraw", id });
  // Withdrawal retires every grant bound to this request, including the operator-profile one above.
  assert.deepEqual(store.grants.active(), []);
});

test("same host, independent logins, file roles, stale credentials and account retirement", async (t) => {
  const { api, assign, profile, second, store, dir, delegated } = await setup(t);
  const ws = "/workspace",
    file = "/host-files";
  await api("one", ws, { action: "journal", day: "2026-12-01" }, 400);
  await api("one", ws, { action: "create", kind: "session", name: "bad", grantId: "legacy" }, 403);
  const one = await assign("one", profile, "read"),
    two = await assign("two", second, "write");
  const view = await api<WorkspaceView>("one", ws);
  assert.deepEqual(view.grants, [{ id: one, name: profile.name, files: "read" }]);
  assert.equal(new Store(dir).grants.active("two")[0]?.id, two);
  const called: string[] = [];
  delegated.files = async (p) => {
    called.push(p.login);
    return { ok: true };
  };
  await api("one", file, { action: "list", grantId: two }, 403);
  await api("admin", file, { action: "list", grantId: one }, 403);
  await api("one", file, { action: "delete", name: "x", grantId: one }, 403);
  await api("two", file, { action: "download", name: "../x", grantId: two }, 400);
  await api("two", file, { action: "upload", name: "x", data: "eA==", grantId: two });
  await api("one", file, { action: "list", grantId: one });
  assert.deepEqual(called, ["pibar_two", "pibar_one"]);
  delegated.profiles = () => [{ ...profile, fingerprint: "changed" }, second];
  await api("one", file, { action: "list", grantId: one }, 403);
  assert.deepEqual((await api<WorkspaceView>("one", ws)).grants, []);
  store.deleteUser("two");
  assert.deepEqual(new Store(dir).grants.active("two"), []);
  await api(
    "admin",
    "/delegation",
    { action: "assign", userId: "three", profile: second.id, fingerprint: second.fingerprint, files: "write" },
    409,
  );
});

test("revocation interrupts remote turns and files, preventing late data and stale grant reuse", async (t) => {
  const { api, assign, profile, delegated } = await setup(t);
  const grantId = await assign("one", profile, "read");
  const { id } = await api<{ id: string }>("one", "/workspace", { action: "journal", grantId, day: "2026-12-01" });
  const read = () => api<RoomView>("one", "/" + id);
  const { audience } = (await read()).workspace!;
  let ready!: () => void, done!: () => void;
  const started = new Promise<void>((r) => {
      ready = r;
    }),
    finish = new Promise<void>((r) => {
      done = r;
    });
  const signals: AbortSignal[] = [];
  const wait = async (s: AbortSignal) => {
    signals.push(s);
    if (signals.length === 2) ready();
    await finish;
  };
  delegated.answer = async (_p, _t, s) => {
    await wait(s);
    return "late";
  };
  delegated.files = async (_p, _f, s) => {
    await wait(s);
    return { files: [] };
  };
  const send = () => api("one", "/" + id + "/send", { text: "question", audience }, 403);
  const pending = Promise.all([send(), api("one", "/host-files", { action: "list", grantId }, 403)]);
  await started;
  await api("admin", "/delegation", { action: "revoke", id: grantId });
  done();
  await pending;
  assert.ok(signals.every((s) => s.aborted));
  assert.deepEqual((await read()).lines, []);
  const replacement = await assign();
  assert.notEqual(replacement, grantId);
  assert.ok((await read()).workspace?.readOnly);
  await send();
  await api("one", "/workspace", { action: "migrate", id, grantId: replacement, confirm: true }, 409);
  await api("one", "/workspace", { action: "migrate", id, grantId: replacement, replace: grantId, confirm: true });
  assert.equal((await read()).workspace?.readOnly, false);
  await api("one", "/" + id + "/send", { text: "stale draft", audience }, 409);
});

test("host proposals are private, require admin review and never grant operator access", async (t) => {
  const { api, store, dir } = await setup(t);
  const path = "/host-requests";
  const proposal = {
    action: "submit",
    name: "My Mac",
    address: "mac.example",
    port: 22,
  };
  await api("unknown", path, undefined, 401);
  for (const patch of [
    { userId: "two" },
    { login: "root" },
    { sshUser: "root" },
    { address: "-bad" },
    { address: "user@mac" },
    { port: 0 },
    { port: 1.5 },
    { status: "approved" },
  ])
    await api("one", path, { ...proposal, ...patch }, 400);
  await api("one", path, proposal);
  await api("one", path, proposal, 409);
  const row = store.hostRequests.list("one")[0]!;
  assert.equal(row.status, "pending");
  assert.deepEqual(await api("two", path), []);
  assert.deepEqual((await api<AdminView>("admin", "/access")).hostRequests, [row]);
  const decision = { id: row.id, action: "approve" };
  await api("two", path, { ...decision, action: "withdraw" }, 404);
  await api("one", path, decision, 403);
  await api("admin", path, { ...decision, address: "other" }, 400);
  await api("admin", path, decision);
  await api("admin", path, decision, 409);
  const saved = new Store(dir);
  assert.equal(saved.hostRequests.list("one")[0]?.status, "approved");
  assert.equal(saved.hosts.size, 0);
  assert.deepEqual(saved.users.get("one")?.hostIds, []);
  assert.equal(statSync(join(dir, "host-requests.json")).mode & 0o777, 0o600);
  await api("one", path, { action: "withdraw", id: row.id });
  await api("one", path, proposal);
  await api("admin", path, { action: "decline", id: store.hostRequests.list()[0]?.id });
  assert.equal(store.hostRequests.list()[0]?.status, "declined");
  store.deleteUser("one");
  assert.deepEqual(new Store(dir).hostRequests.list(), []);
});

const pin =
  "ssh-ed25519 " +
  Buffer.concat([Buffer.from("0000000b7373682d6564323535313900000020", "hex"), Buffer.alloc(32, 7)]).toString("base64");

test("personal host: approval verifies SSH, owner chat and files use it, edits preserve the grant", async (t) => {
  const { api, store, dir, calls } = await setup(t);
  writeFileSync(
    join(dir, "ssh"),
    `#!${process.execPath}
const fs = require('node:fs');
const args = process.argv.slice(2);
const pin = args.find(arg => arg.startsWith('UserKnownHostsFile=')).split('=')[1];
const req = JSON.parse(fs.readFileSync(0, 'utf8'));
if (fs.readFileSync(pin, 'utf8') !== ${JSON.stringify(`[host.example]:2222 ${pin}\n`)} ||
    !args.includes('StrictHostKeyChecking=yes') || !args.includes('IdentityAgent=none') ||
    !args.includes('ClearAllForwardings=yes') || args.at(-1) !== '/usr/local/libexec/pibar-host' ||
    req.login !== 'alice' || req.uid !== 1701) process.exit(1);
const key = args.indexOf('-i');
const credential = key >= 0 ? fs.readFileSync(args[key+1], 'utf8').trim() :
  require('node:child_process').execFileSync(process.env.SSH_ASKPASS, [], {encoding:'utf8'});
fs.appendFileSync(${JSON.stringify(join(dir, "ssh-calls"))}, req.action + (key >= 0 ? ':key' : ':password') + '\\n');
if (!credential.includes('Zm9v') && credential !== "new-'pass") process.exit(2);
console.log(JSON.stringify({ok:true, answer:'personal worker reply', files:[{name:'note.txt', size:5}]}));`,
    { mode: 0o700 },
  );
  const path = "/host-requests";
  const proposal = {
    action: "submit",
    name: "My host",
    address: "host.example",
    port: 2222,
    login: "alice",
    uid: 1701,
    hostKey: pin,
    authType: "password",
    secret: "bad password",
  };
  await api("one", path, { ...proposal, hostKey: "" }, 400);
  await api("one", path, proposal);
  const { id } = store.hostRequests.list("one")[0]!;
  const log = join(dir, "ssh-calls");
  assert.equal(existsSync(log), false);
  assert.doesNotMatch(JSON.stringify(await api("admin", "/access")), /bad password|sealed/);
  assert.doesNotMatch(readFileSync(join(dir, "host-requests.json"), "utf8"), /bad password/);
  await api("one", path, { action: "approve", id }, 403);
  await api("admin", path, { action: "approve", id }, 503);
  assert.equal(store.hostRequests.byId(id)?.status, "pending");
  assert.deepEqual(store.grants.active(), []);
  const key = "-----BEGIN OPENSSH PRIVATE KEY-----\nZm9v\n-----END OPENSSH PRIVATE KEY-----";
  await api("one", path, { action: "replace-secret", id, authType: "key", secret: key });
  await api("admin", path, { action: "approve", id });
  const grantId = (await api<WorkspaceView>("one", "/workspace")).grants[0]!.id;
  assert.deepEqual((await api<WorkspaceView>("two", "/workspace")).grants, []);
  const session = await api<{ id: string }>("one", "/workspace", {
    action: "create",
    kind: "session",
    name: "Session",
    grantId,
  });
  const chat = `/${session.id}`;
  const { workspace } = await api<RoomView>("one", chat);
  await api("one", chat + "/send", { audience: workspace!.audience, text: "hello" });
  assert.match(JSON.stringify(await api("one", chat)), /personal worker reply/);
  assert.equal(calls.length, 0);
  await api("two", path, { action: "configure-files", id, files: "write" }, 404);
  await api("one", path, { action: "configure-files", id, files: "write" });
  assert.deepEqual(await api("one", "/host-files", { action: "list", grantId }), {
    files: [{ name: "note.txt", size: 5 }],
  });
  await api("one", path, { action: "rename", id, name: "Renamed" });
  await api("one", path, { action: "replace-secret", id, authType: "password", secret: "new-'pass" });
  await api("one", path, { action: "test", id });
  assert.match(readFileSync(log, "utf8"), /answer:key\nfiles:key\ntest:password/);
  assert.deepEqual((await api<WorkspaceView>("one", "/workspace")).grants, [
    { id: grantId, name: "Renamed", files: "write" },
  ]);
  const restarted = new Store(dir);
  assert.equal(restarted.hostRequests.secretFor(restarted.hostRequests.byId(id)!), "new-'pass");
  await api("one", path, { action: "withdraw", id });
  assert.deepEqual(store.grants.active(), []);
  assert.doesNotMatch(readFileSync(join(dir, "host-requests.json"), "utf8"), /sealed/);
  await api("one", "/host-files", { action: "list", grantId }, 403);
  for (const action of ["decline", "revoke", "delete"]) {
    await api("one", path, { ...proposal, secret: "new-'pass" });
    const request = store.hostRequests.list("one").at(-1)!;
    if (action === "decline") await api("admin", path, { action, id: request.id });
    if (action === "revoke") {
      await api("admin", path, { action: "approve", id: request.id });
      await api("admin", "/delegation", { action: "revoke", id: store.grants.active("one")[0]!.id });
    }
    if (action === "delete") store.deleteUser("one");
    assert.doesNotMatch(readFileSync(join(dir, "host-requests.json"), "utf8"), /sealed/);
  }
});

test("an approved workspace request can be verified and enabled for native Pi without submitting another request", async (t) => {
  const { api, store, dir, hosts, nativeHosts } = await setup(t);
  const permit = join(dir, "native-pi-installed");
  writeFileSync(join(dir, "ssh"), `#!${process.execPath}
const fs = require('node:fs');
const args = process.argv.slice(2);
const command = args.at(-1);
const pin = args.find(arg => arg.startsWith('UserKnownHostsFile=')).split('=')[1];
if (fs.readFileSync(pin, 'utf8') !== ${JSON.stringify(`[host.example]:2222 ${pin}\n`)} ||
    !args.includes('IdentityAgent=none') || args[args.indexOf('-l')+1] !== 'alice' ||
    require('node:child_process').execFileSync(process.env.SSH_ASKPASS, [], {encoding:'utf8'}) !== 'test credential') process.exit(1);
if(command === '/usr/local/libexec/pibar-host') {
  JSON.parse(fs.readFileSync(0,'utf8'));
  console.log('{"ok":true}');
} else if (fs.existsSync(${JSON.stringify(permit)}) && command.startsWith('bash -lc ') &&
    command.includes('/usr/bin/id -u') && command.includes('/usr/bin/id -un') && command.includes('1701')) {
  if(command.includes('command -v pi')) process.stdout.write('pibar-native-ok');
  else process.stdout.write('native Pi');
} else process.exit(2);`, { mode: 0o700 });
  const path = "/host-requests";
  const proposal = {
    action: "submit", name: "My host", address: "host.example", port: 2222, login: "alice",
    uid: 1701, hostKey: pin, authType: "password", secret: "test credential",
  };
  await api("one", path, { ...proposal, native: true }, 400);
  await api("one", path, proposal);
  const { id } = store.hostRequests.list("one")[0]!;
  await api("admin", path, { action: "approve", id });
  const [grant] = store.grants.active("one");
  assert.ok(grant);
  const legacySession = await api<{ id: string }>("one", "/workspace", { action: "create", grantId: grant.id, kind: "session", name: "Old data" });
  assert.deepEqual(await hosts("one"), []);
  await api("one", path, { action: "approve-native", id }, 403);
  await api("admin", path, { action: "approve-native", id }, 503);
  assert.deepEqual(await hosts("one"), []);
  assert.equal(store.hostRequests.byId(id)?.status, "approved");
  writeFileSync(permit, "");
  await api("admin", path, { action: "approve-native", id });
  await api("one", path, { action: "test", id });
  assert.equal(new Store(dir).hostRequests.byId(id)?.native, true);
  const [host] = await hosts("one");
  assert.ok(host);
  assert.equal(host.name, "My host");
  assert.equal(host.id, `native:${grant.id}`);
  assert.deepEqual(await hosts("two"), []);
  const exec = new HostExec(nativeHosts.runner({ spawnShell: () => { throw Error("operator fallback"); } }));
  const target = nativeHosts.target(host.id);
  assert.ok(target);
  assert.equal(await exec.runShell(target, "pi --version"), "native Pi");
  assert.deepEqual((await api<WorkspaceView>("one", "/workspace")).grants, []);
  assert.equal((await api<RoomView>("one", `/${legacySession.id}`)).workspace?.readOnly, true);
  await api("one", path, { action: "withdraw", id });
  assert.deepEqual(await hosts("one"), []);
  assert.equal(nativeHosts.target(host.id), null);
  await api("one", path, proposal);
  const next = store.hostRequests.list("one")[0]!;
  await api("admin", path, { action: "approve-native", id: next.id });
  assert.equal((await hosts("one"))[0]?.name, "My host");
});

test("startup preserves legacy proposals and discards obsolete plaintext credential records", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "pibar-host-upgrade-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const old = { id: "old", userId: "one", address: "host.example", port: 22, name: "Legacy", status: "approved" };
  writeFileSync(
    join(dir, "host-requests.json"),
    JSON.stringify([old, { ...old, id: "unsafe", login: "alice", authType: "password" }]),
  );
  writeFileSync(join(dir, "host-secrets.json"), JSON.stringify({ unsafe: "old password" }));
  const store = new Store(dir);
  assert.deepEqual(store.hostRequests.byId("old"), old);
  assert.equal(store.hostRequests.byId("unsafe")?.status, "declined");
  assert.equal(existsSync(join(dir, "host-secrets.json")), false);
});

test("personal sessions are not operator rooms; sharing rechecks access, audience, model limits and private records", async (t) => {
  const { api, create, store, calls, dir, assign } = await setup(t);
  const grantId = await assign();
  const ws = "/workspace";
  await api("unknown", ws, undefined, 401);
  await api("one", ws, { action: "create", kind: "session", owner: "two", name: "bad" }, 400);
  const { id: parent } = await api<{ id: string }>("one", ws, {
    action: "create",
    grantId,
    kind: "folder",
    name: "mine",
  });
  const { id } = await api<{ id: string }>("one", ws, {
    action: "create",
    grantId,
    kind: "session",
    parent,
    name: "personal",
  });
  const path = "/" + id;
  const read = (user = "one") => api<RoomView>(user, path);
  const list = async (user: string) => (await api<WorkspaceView>(user, ws)).items;
  assert.equal((await list("one")).length, 2);
  const audience = (await read()).workspace!.audience;
  assert.deepEqual(await api("one", ""), []);
  assert.deepEqual((await api<AdminView>("admin", "/access")).rooms, []);
  for (const other of ["two", "admin"]) {
    assert.deepEqual(await list(other), []);
    await api(other, path, undefined, 404);
    await api(other, path + "/send", { text: "bad", audience }, 404);
  }
  await api("one", "/profile", {
    ...store.profiles.get("one"),
    active: 0,
    assistants: [{ name: "profile", text: "personal preferences" }],
  });
  await api("one", path + "/send", { audience, text: "first" });
  assert.equal(calls[0]?.instructions, "personal preferences");
  await api("one", path + "/send", { audience, text: "/privat secret" });
  await api("one", path + "/todo", { audience, action: "create", text: "personal todo", private: true });
  const share = (role: string | null, status = 200) =>
    api("one", ws, { action: "share", id: parent, userId: "two", role }, status);
  await share("write", 403);
  await create({ dm: true });
  await share("read");
  assert.equal((await list("two")).length, 2);
  const shared = await read("two");
  assert.ok(shared.workspace?.readOnly && shared.workspace.shared);
  assert.doesNotMatch(JSON.stringify(shared), /secret|preferences|personal todo|reply-2/);
  assert.equal(shared.lines.length, 2);
  const now = shared.workspace.audience;
  for (const action of ["send", "ai", "voice", "todo", "publish", "thread"])
    await api("two", path + "/" + action, { audience: now }, 403);
  await api("one", path + "/send", { audience, text: "stale draft" }, 409);
  store.access.save({
    ...store.access.state,
    identities: [{ userId: "two", policy: { ...defaults(), ai: "mention" } }],
  });
  await share("write");
  assert.equal((await read()).ai, "mention");
  await api("two", path + "/ai", { audience: now, mode: "always" }, 403);
  await api("two", path + "/send", { audience: now, text: "@pi ask" });
  assert.doesNotMatch(JSON.stringify(calls[2]), /secret|preferences|personal todo|reply-2/);
  await api("two", path + "/ai", { audience: now, mode: "off" });
  assert.equal(new Store(dir).workspaces.resolve("one", id, store.access.state)?.room.aiMode, "off");
  assert.deepEqual(calls[2]?.history, []);
  assert.ok(!JSON.stringify(shared).includes(grantId));
  await share(null);
  await api("one", path + "/ai", { audience, mode: "always" });
  await api("one", path + "/send", { audience, text: "private again" });
  assert.deepEqual(
    calls[3]?.history.map((l) => l.text),
    ["first", "reply-1"],
  );
  await api("two", path, undefined, 404);
  await share("read");
  store.access.save({ ...store.access.state, rooms: [] });
  await create({ dm: true });
  assert.deepEqual(await list("two"), []);
  store.deleteUser("one");
  const restored = new Store(dir);
  assert.equal(restored.workspaces.resolve("one", id, restored.access.state), undefined);
  assert.equal(restored.profiles.instructions("one"), "");
});

test("private host supports notes with AI off; thread context requires explicit shared text", async (t) => {
  const { api, runtime, calls, assign } = await setup(t);
  const grantId = await assign();
  runtime.configured = false;
  const { id } = await api<{ id: string }>("one", "/workspace", {
    action: "create",
    kind: "session",
    name: "My notes",
    grantId,
  });
  const path = "/" + id;
  const read = () => api<RoomView>("one", path);
  const view = await read();
  assert.equal(view.ai, "always");
  assert.equal(view.workspace?.offline, false);
  const { audience } = view.workspace;
  await api("one", path + "/ai", { audience, mode: "off" });
  await api("one", path + "/send", { audience, text: "no AI" });
  const body = { action: "create", mode: "project", title: "test", anchor: (await read()).lines[0]!.id, audience };
  await api("one", path + "/thread", body, 400);
  const { id: thread } = await api<{ id: string }>("one", path + "/thread", { ...body, project: "explicit note" });
  await api("one", path + "/ai", { audience, mode: "always" });
  await api("one", path + "/send", { audience, thread, text: "new question" });
  assert.equal(calls.length, 1);
  assert.deepEqual(
    calls[0]?.history.map((l) => l.text),
    ["explicit note"],
  );
});

test("isolated turns never fall back, and changing readers cancels an outstanding private turn even if reverted", async (t) => {
  const { api, create, delegated, calls, assign, second } = await setup(t);
  const grantId = await assign();
  const other = await assign("two", second);
  await create({ dm: true });
  const { id } = await api<{ id: string }>("one", "/workspace", {
    action: "create",
    grantId,
    kind: "session",
    name: "session",
  });
  const path = "/" + id;
  const read = () => api<RoomView>("one", path);
  const audience = (await read()).workspace!.audience;
  const send = (status: number) => api("one", path + "/send", { text: "private draft", audience }, status);
  delegated.answer = async () => {
    throw Error();
  };
  await send(503);
  let started!: (signal: AbortSignal) => void, complete!: (text: string) => void;
  const start = new Promise<AbortSignal>((resolve) => {
    started = resolve;
  });
  delegated.answer = async (p, _turn, signal) => {
    assert.equal(p.login, "pibar_one");
    started(signal);
    return new Promise<string>((resolve) => {
      complete = resolve;
    });
  };
  const response = send(403);
  const signal = await start;
  await api("two", "/workspace", { action: "journal", grantId: other, day: "2026-01-03" });
  assert.equal(signal.aborted, false);
  for (const role of ["read", null]) await api("one", "/workspace", { action: "share", id, userId: "two", role });
  assert.equal(signal.aborted, true);
  complete("late reply");
  await response;
  assert.deepEqual((await read()).lines, []);
  assert.equal(calls.length, 0);
});

test("blind contact requests require approval; no admin read-through or DM reassignment", async (t) => {
  const { api, store, dir, calls } = await setup(t);
  const request = (username: string) => api("one", "/contacts", { username }, 202);
  assert.deepEqual(await request("absent"), await request("sample-two"));
  await request("sample-two");
  const pending = async () => (await api<AdminView>("admin", "/access")).requests;
  assert.equal((await pending()).length, 1);
  assert.deepEqual(await api("one", ""), []);
  assert.deepEqual(await api("two", ""), []);
  const id = (await pending())[0]!.id;
  await api("one", "/access/contacts", { id, approve: true }, 403);
  await api("admin", "/access/contacts", { id, approve: false });
  assert.deepEqual(await api("one", ""), []);
  await request("sample-two");
  await api("admin", "/access/contacts", { id: (await pending())[0]!.id, approve: true });
  assert.deepEqual(await pending(), []);
  const dm = new Store(dir).access.state.rooms[0]!;
  assert.equal(dm.dm, true);
  assert.equal((await api<RoomView[]>("two", ""))[0]!.name, "sample-one");
  const path = "/" + dm.id;
  await api("one", path + "/send", { text: "@pi hello" });
  await api("two", path + "/send", { text: "hi" });
  await api("one", path + "/send", { text: "/privat do not post" }, 403);
  assert.equal(calls.length, 0);
  assert.deepEqual(
    (await api<RoomView>("two", path)).lines.map((l) => [l.mine, l.text]),
    [
      [false, "@pi hello"],
      [true, "hi"],
    ],
  );
  for (const outsider of ["admin", "three"]) {
    await api(outsider, path, undefined, 404);
    await api(outsider, path + "/todo", { action: "create", text: "x", private: false }, 404);
  }
  await api("admin", "/access/rooms", { ...dm, members: ["one", "three"] }, 409);
  await api("admin", "/access/rooms", { ...dm, members: ["one", "two", "three"] }, 400);
  store.deleteUser("two");
  assert.deepEqual(await api("one", ""), []);
  assert.deepEqual(new Store(dir).access.history(dm), []);
});

test("members choose a persistent shared AI mode within the limits; off history stays out of AI", async (t) => {
  const { api, create, calls, dir } = await setup(t);
  const dm = await create({ dm: true });
  const path = "/" + dm.id;
  const ai = (user: string, mode: string, status = 200) => api(user, path + "/ai", { mode }, status);
  const get = () => api<RoomView>("two", path);
  assert.equal((await get()).ai, "off");
  assert.equal((await get()).aiLimit, "mention");
  await api("two", path + "/send", { text: "not for AI @pi", expectedAi: "off" });
  await ai("admin", "mention", 404);
  await ai("three", "mention", 404);
  await ai("one", "invalid", 400);
  await ai("one", "always", 403);
  await ai("one", "mention");
  assert.equal(new Store(dir).access.state.rooms[0]?.aiMode, "mention");
  assert.equal((await get()).ai, "mention");
  await api("two", path + "/send", { text: "stale @pi", expectedAi: "off" }, 409);
  await api("two", path + "/send", { text: "ordinary" });
  assert.equal(calls.length, 0);
  await api("two", path + "/send", { text: "@pi answer" });
  assert.deepEqual(
    calls[0]?.history.map((l) => l.text),
    ["ordinary"],
  );
  await ai("two", "off");
  await create({ ...dm, policy: defaults() });
  assert.equal((await get()).ai, "off");
  await ai("one", "always");
  await api("one", path + "/send", { text: "no mention" });
  assert.equal(calls.length, 2);
  await ai("two", "off");
  await api("one", path + "/send", { text: "/privat test" }, 403);
  await create({ ...dm, policy: { ...defaults(), ai: "off" } });
  await ai("two", "mention", 403);
});

test("Pushover is write-only, independent of browser push and limited to the other DM member", async (t) => {
  const token = "a".repeat(30),
    key = "b".repeat(30),
    other = "c".repeat(30);
  const sent: URLSearchParams[] = [];
  const notify = pushover(token, async (url, params) => {
    assert.equal(url, "https://api.pushover.net/1/messages.json");
    assert.equal(params?.redirect, "error");
    assert.ok(params.body instanceof URLSearchParams);
    sent.push(params.body);
    return new Response(JSON.stringify({ status: 1 }));
  });
  const { api, create, store, dir } = await setup(t, notify);
  const config = "/access/pushover/two";
  await api("two", config, { action: "save", key }, 403);
  await api("admin", config, { action: "save", key: "bad" }, 400);
  await api("admin", config, { action: "save", key });
  await api("admin", "/access/pushover/one", { action: "save", key: other });
  assert.ok(new Store(dir).pushover.has("two"));
  assert.equal(statSync(join(dir, "pushover.json")).mode & 0o777, 0o600);
  const access = await api<AdminView>("admin", "/access");
  assert.equal(access.users.find((u) => u.id === "two")?.pushover, true);
  for (const secret of [key, token, other]) assert.ok(!JSON.stringify(access).includes(secret));
  await api("admin", config, { action: "test" });
  assert.match(sent[0]!.get("message")!, /Test/);
  const dm = await create({ dm: true });
  const path = "/" + dm.id;
  await api("one", path + "/ai", { mode: "mention" });
  await api("one", path + "/send", { text: "/privat private" });
  await api("three", path + "/send", { text: "denied" }, 404);
  await api("one", path + "/todo", { action: "create", text: "x", private: false });
  await api("one", "/" + (await create()).id + "/send", { text: "group" });
  assert.equal(sent.length, 1);
  await api("one", path + "/send", { text: "@pi confidential" });
  assert.equal(sent.length, 2);
  assert.equal(sent[1]?.get("user"), key);
  assert.equal(sent[1]?.get("token"), token);
  assert.doesNotMatch(sent[1]!.toString(), /confidential|sample-|private|reply-/);
  await api("two", path + "/send", { text: "return" });
  assert.equal(sent[2]?.get("user"), other);
  await api("admin", config, { action: "remove" });
  await api("one", path + "/send", { text: "no notification" });
  assert.equal(sent.length, 3);
  store.deleteUser("one");
  assert.equal(new Store(dir).pushover.has("one"), false);
});

test("failed Pushover does not roll back a delivered DM or report test success", async (t) => {
  assert.equal(pushover(undefined), undefined);
  const { api, create } = await setup(t, async () => {
    throw Error("offline");
  });
  const config = "/access/pushover/two";
  await api("admin", config, { action: "save", key: "b".repeat(30) });
  await api("admin", config, { action: "test" }, 502);
  const path = "/" + (await create({ dm: true })).id;
  await api("one", path + "/send", { text: "persisted" });
  assert.equal((await api<RoomView>("two", path)).lines[0]?.text, "persisted");
});

test("private turns, topic context boundaries, merge, explicit publication and persistence", async (t) => {
  const { api, create, dir, calls } = await setup(t);
  const room = await create({ folder: "shared-folder", project: "allowed note", experts: ["coach"] });
  const path = "/" + room.id;
  const send = (text: string, thread?: string, status = 200) => api("one", path + "/send", { text, thread }, status);
  const get = (user = "one") => api<RoomView>(user, path);
  const topic = async (mode: string, anchor: string) =>
    (await api<{ id: string }>("one", path + "/thread", { action: "create", mode, title: mode, anchor })).id;
  assert.deepEqual(await api("three", ""), []);
  assert.equal((await get()).folder, "shared-folder");
  await send("unrelated");
  await send("seed");
  const anchor = (await get()).lines[1]!.id;
  await send("later");
  await send("@experte not allowed", undefined, 403);
  assert.equal(calls.length, 0);
  const isolated = await topic("isolated", anchor);
  await api("two", path + "/thread", { action: "pin", id: isolated, pinned: true });
  await send("@coach detail", isolated);
  assert.equal(calls[0]?.speaker, "coach");
  assert.deepEqual(calls[0]?.history, [{ role: "user", author: "", text: "seed" }]);
  await send("/privat sensitive", isolated);
  const secret = (await get()).lines.at(-1)!;
  assert.ok(secret.private);
  assert.doesNotMatch(JSON.stringify(await get("two")), /sensitive|reply-2/);
  await api("two", path + "/publish", { id: secret.id }, 404);
  await send("/pi again", isolated);
  assert.doesNotMatch(JSON.stringify(calls[2]), /sensitive|reply-2|unrelated|later/);
  await send("@pi check", await topic("history", anchor));
  assert.deepEqual(
    calls[3]?.history.map((l) => l.text),
    ["unrelated", "seed"],
  );
  await send("@pi check", await topic("project", anchor));
  assert.deepEqual(
    calls[4]?.history.map((l) => l.text),
    ["allowed note", "seed"],
  );
  await send("@pi main");
  assert.deepEqual(
    calls[5]?.history.map((l) => l.text),
    ["unrelated", "seed", "later"],
  );
  assert.ok(new Store(dir).access.read(room).threads[0]!.pinned);
  await api("one", path + "/thread", { action: "merge", id: isolated });
  await send("closed", isolated, 404);
  const shared = (await get("two")).lines.filter((l) => !l.thread);
  assert.ok(shared.some((l) => l.text === "@coach detail"));
  assert.doesNotMatch(JSON.stringify(shared), /sensitive|reply-2/);
  await send("/privat another secret");
  const answer = (await get()).lines.at(-1)!;
  await api("one", path + "/publish", { id: answer.id });
  await api("one", path + "/publish", { id: answer.id }, 404);
  assert.equal((await get("two")).lines.at(-1)!.text, answer.text);
  assert.doesNotMatch(JSON.stringify(await get("two")), /another secret/);
});

test("upgrade from a 2.3 array; personal and shared inline todos, parking, summary and archive", async (t) => {
  const { api, create, dir } = await setup(t);
  const room = await create();
  writeFileSync(join(dir, `room-${room.id}.json`), JSON.stringify([{ role: "user", author: "one", text: "start" }]));
  const path = "/" + room.id;
  const get = (user = "one") => api<RoomView>(user, path);
  const anchor = (await get()).lines[0]!.id;
  const createTopic = () =>
    api<{ id: string }>("one", path + "/thread", { action: "create", title: "idea", mode: "isolated", anchor });
  const { id } = await createTopic();
  await api("one", path + "/todo", { action: "create", text: "personal", private: true, thread: id });
  await api("one", path + "/todo", { action: "create", text: "shared", private: false });
  const [personal, shared] = (await get()).todos;
  assert.equal((await get("two")).todos.length, 1);
  await api("two", path + "/todo", { id: personal!.id, status: "done" }, 404);
  for (const status of ["minimized", "done", "open"]) {
    await api("two", path + "/todo", { id: shared!.id, status });
    assert.equal((await get()).todos[1]?.status, status);
  }
  const due = Date.now() + 60000;
  await api("one", path + "/todo", { id: personal!.id, status: "parked", due });
  const saved = new Store(dir).access.read(room);
  assert.equal(saved.todos[0]?.status, "parked");
  saved.todos[0]!.due = Date.now() - 1;
  assert.equal(conversation(saved, "one", () => undefined).todos[0]?.status, "open");
  await api("one", path + "/thread", { action: "summary", text: "short", id });
  await api("one", path + "/thread", { action: "archive", id: (await createTopic()).id });
  const view = await get();
  assert.equal(view.lines[0]!.id, anchor);
  assert.equal(view.lines.length, 2);
  assert.match(view.lines[1]!.text, /short/);
  assert.ok(view.threads.every((t) => t.archived));
});
