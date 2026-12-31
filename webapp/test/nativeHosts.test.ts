import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WebSocket } from "ws";
import { createApp } from "../src/server/app.js";
import { AppConfigStore } from "../src/server/appConfig.js";
import { createRegistry } from "../src/server/cmd/index.js";
import type { Profile } from "../src/server/delegationTypes.js";
import { canUseHost } from "../src/server/helpers.js";
import { HostExec, sq } from "../src/server/host/hostexec.js";
import { PiManager } from "../src/server/host/pi.js";
import { toTarget, type HostRecord } from "../src/server/hosts.js";
import { MetaStore, UserMetaStores } from "../src/server/meta.js";
import { NativeHosts } from "../src/server/nativeHosts.js";
import { Store, type UserRecord } from "../src/server/store.js";
import { createSocketHub } from "../src/server/ws.js";
import { fakeHost, FAKE_PI } from "./fakeHost.js";

async function until(predicate: () => boolean) {
  const end = Date.now() + 7000;
  while (!predicate()) {
    if (Date.now() > end) throw new Error("timed out waiting for native Pi events");
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

test("native host sessions, files and Pi events stay within the verified, currently granted SSH account", async (t) => {
  const data = mkdtempSync(join(tmpdir(), "pibar-native-test-"));
  t.after(() => rmSync(data, { force: true, recursive: true }));
  const store = new Store(data);
  const operator = fakeHost(t);
  const alice = fakeHost(t);
  const bob = fakeHost(t);
  const operatorId = "operator";
  const operatorRecord = { ...operator.host, id: operatorId, defaultDir: "", colorProfile: "" };
  store.saveHost(operatorRecord);
  for (const id of ["admin", "alice", "bob", "legacy"]) {
    const user: UserRecord = { id, username: id, hash: "", salt: "", role: id === "admin" ? "admin" : "user", hostIds: [operatorId], settings: {} };
    store.saveUser(user);
    store.addToken(id, id);
  }
  const profile = (id: string, index: number, native?: true): Profile => ({
    id, name: `${id} test host`, login: id, uid: 1200 + index, address: "lab.invalid", port: 22,
    fingerprint: `fingerprint-${id}`, provision: false, ...(native && { native }),
  });
  const a = profile("alice", 1, true), b = profile("bob", 2, true), restricted = profile("legacy", 3);
  for (const p of [a, b, restricted]) assert.ok(store.grants.assign(p, p.id, "write"));
  const writePi = (home: string) => {
    const bin = join(home, ".local", "bin");
    mkdirSync(bin, { recursive: true });
    writeFileSync(join(bin, "pi"), `#!/bin/sh\nexec ${sq(process.execPath)} ${sq(FAKE_PI)} "$@"\n`, { mode: 0o700 });
  };
  writePi(alice.home);
  writePi(bob.home);
  const hostFixture = { alice, bob };
  const spawns: string[] = [];
  const runtime = {
    profiles: () => [a, b, restricted],
    spawnNative(p: Profile, script: string) {
      spawns.push(p.id);
      const fixture = hostFixture[p.id as keyof typeof hostFixture];
      assert.ok(fixture);
      return fixture.exec.runner.spawnShell(fixture.host, script);
    },
  };
  const nativeHosts = new NativeHosts(store, runtime);
  const exec = new HostExec(nativeHosts.runner(operator.exec.runner));
  const pi = new PiManager(exec);
  const legacyMeta = new MetaStore(data);
  legacyMeta.setGroup("secret-operator-group", { id: "secret-operator-group", name: "Operator group", color: "", collapsed: false });
  const appConfig = new AppConfigStore(data);
  appConfig.save({ ...appConfig.settings, quickActions: [{ name: "operator-only" }] });
  const app = createApp(store, {
    clientDir: join(data, "client"), nativeHosts,
    commands: {
      registry: createRegistry({ pi, appConfig, metas: new UserMetaStores(data, legacyMeta), nativeMetas: new UserMetaStores(data, null, "native-meta") }),
      exec, resolveHost: (id) => id === operatorId ? toTarget(operatorRecord) : null, canUseHost,
    },
  });
  const server = createServer(app);
  const hub = createSocketHub(server, store, pi, nativeHosts);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    pi.closeAll();
    await hub.close();
    await new Promise<void>((done) => server.close(() => done()));
  });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const url = `http://127.0.0.1:${address.port}`;
  const get = (user: string, path: string) => fetch(url + path, { headers: { Authorization: `Bearer ${user}` } });
  const cmd = async <T = unknown>(user: string, name: string, body: object, account?: string) => {
    const r = await fetch(url + "/api/cmd/" + name, {
      method: "POST",
      headers: { Authorization: `Bearer ${user}`, "Content-Type": "application/json", ...(account && { "X-PiBar-Account": account }) },
      body: JSON.stringify(body),
    });
    const data = (r.headers.get("content-type")?.includes("json") ? await r.json() : null) as { result?: T } | null;
    return { status: r.status, result: data?.result };
  };
  const hosts = async (user: string) => (await (await get(user, "/api/hosts")).json()) as HostRecord[];
  const [aliceHost] = await hosts("alice");
  const [bobHost] = await hosts("bob");
  assert.ok(aliceHost && bobHost);
  const hostId = aliceHost.id;
  assert.equal(aliceHost.name, a.name);
  assert.equal(aliceHost.sshTarget, "");
  assert.notEqual(hostId, bobHost.id);
  assert.deepEqual(await (await get("legacy", "/api/hosts")).json(), []);
  assert.deepEqual((await hosts("admin")).map((h) => h.id), [operatorId]);
  assert.equal((await cmd("alice", "pi_attach", { hostId: operatorId })).status, 403);
  assert.equal((await cmd("bob", "list_sessions", { hostId })).status, 403);
  assert.equal((await cmd("admin", "list_sessions", { hostId })).status, 403);
  assert.equal((await cmd("legacy", "list_sessions", { hostId })).status, 403);
  assert.equal((await cmd("alice", "list_sessions", { hostId }, "bob")).status, 401);
  assert.equal((await get("alice", "/api/users")).status, 403);
  assert.equal((await cmd("alice", "llm_status", {})).status, 403);
  assert.equal((await cmd("alice", "transcribe_audio", {})).status, 403);
  assert.equal((await cmd("bob", "subsession_install", { hostId })).status, 403);
  assert.deepEqual(spawns, []);
  assert.deepEqual((await cmd<{ groups: unknown[] }>("alice", "meta_get", {})).result?.groups, []);
  assert.deepEqual((await cmd<{ quickActions: unknown[] }>("alice", "app_config_get", {})).result?.quickActions, []);
  const ws = async (user: string) => {
    const socket = new WebSocket(url.replace("http", "ws") + "/ws", { headers: { Authorization: `Bearer ${user}` } });
    const messages: { type?: string; event?: string; hostId?: string; handle?: number }[] = [];
    socket.on("message", (raw) => messages.push(JSON.parse(String(raw))));
    await once(socket, "open");
    return { socket, messages };
  };
  const mine = await ws("alice"), other = await ws("bob"), admin = await ws("admin");
  const attached = await cmd<{ handle: number }>("alice", "pi_attach", { hostId, cwd: "~" });
  assert.equal(attached.status, 200);
  assert.ok(attached.result);
  const handle = attached.result.handle;
  const subscribe = JSON.stringify({ type: "subscribe", handle, since: 0 });
  mine.socket.send(subscribe);
  other.socket.send(subscribe);
  admin.socket.send(subscribe);
  await until(() => mine.messages.some((m) => m.type === "pi/subscribed") && other.messages.some((m) => m.type === "pi/denied") && admin.messages.some((m) => m.type === "pi/denied"));
  assert.equal((await cmd("alice", "pi_send", { handle, cmd: { type: "prompt", message: "Hello from a regular account" } })).status, 200);
  await until(() => mine.messages.some((m) => m.event === "pi-event") && !!pi.info(handle)?.sessionPath);
  const listed = await cmd("alice", "list_sessions", { hostId });
  assert.equal(listed.status, 200);
  assert.ok(JSON.stringify(listed.result).includes(alice.sessionsDir));
  assert.deepEqual((await cmd("bob", "pi_list", {})).result, []);
  assert.equal((await cmd("bob", "pi_send", { handle, cmd: { type: "get_state" } })).status, 404);
  for (const foreign of [other, admin]) assert.equal(foreign.messages.some((m) => m.type === "activity" || m.event === "pi-event"), false);
  writeFileSync(join(alice.home, "note.txt"), "only Alice");
  const query = `/api/files/download?${new URLSearchParams({ hostId, path: join(alice.home, "note.txt") })}`;
  assert.equal(await (await get("alice", query)).text(), "only Alice");
  assert.equal((await get("bob", query)).status, 403);
  assert.ok(spawns.length > 0 && spawns.every((s) => s === "alice"));
  const [grant] = store.grants.active("alice");
  assert.ok(grant && store.grants.retire((g) => g.id === grant.id));
  await until(() => pi.info(handle)?.alive === false);
  assert.deepEqual(await (await get("alice", "/api/hosts")).json(), []);
  assert.equal((await cmd("alice", "pi_send", { handle, cmd: { type: "get_state" } })).status, 403);
  assert.equal((await get("alice", query)).status, 403);
});
