import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../src/server/app.js";
import { Store } from "../src/server/store.js";
import { createUser } from "../src/server/auth.js";
import { defaults, effective, validPolicy, type Room, type Policy } from "../src/server/access.js";
import { roomRuntime, type RoomRuntime } from "../src/server/rooms.js";

const wide: Policy = {
  models: ["prod", "dev"],
  tools: ["clock", "lookup"],
  ai: "always",
  mcp: true,
  voice: true,
  attachments: true,
};
test("strict policies intersect even across speakers; empty model set never falls back", () => {
  const room = { name: "A", id: "A", members: ["one", "two"], policy: wide };
  const p = effective(room, [
    { userId: "one", policy: { ...wide, models: ["dev"], ai: "mention" } },
    { userId: "two", policy: defaults() },
  ]);
  assert.deepEqual(p, { ...defaults(), models: [], ai: "mention" });
  assert.equal(validPolicy({ ...wide, models: ["qs"] }), false);
  assert.equal(validPolicy({ ...wide, tools: ["bash"] }), false);
  assert.equal(validPolicy({ ...wide, voice: "false" }), false);
});

test("one public session only; no privilege via host, model, tools, room ID, voice, file, admin or stale grants", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "pibar-room-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const store = new Store(dir);
  const admin = await createUser("operator", "pass-test", "admin");
  const guest = await createUser("guest", "pass-test", "user", ["private-host"]);
  for (const u of [admin, guest]) {
    store.saveUser(u);
    store.addToken(u.role, u.id);
  }
  const calls: Parameters<RoomRuntime["answer"]>[0][] = [];
  const runtime: RoomRuntime = {
    dev: "code3-test",
    lookup: { [admin.id]: "https://example.invalid" },
    answer: async (turn) => {
      calls.push(turn);
      return "OK";
    },
    transcribe: async () => "text",
  };
  const server = createServer(createApp(store, { clientDir: dir + "/client", rooms: runtime }));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  async function call(path: string, body?: unknown, admin = false, method = body ? "POST" : "GET") {
    return fetch(base + path, {
      method,
      headers: { Authorization: `Bearer ${admin ? "admin" : "user"}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  }
  const setPolicy = (userId: string, policy: Policy) =>
    call(`/rooms/access/users/${userId}`, { userId, policy }, true, "PUT");
  const put = (room: Partial<Room>) => call("/rooms/access/rooms", room, true);
  assert.deepEqual(await (await call("/rooms")).json(), []);
  assert.ok(!JSON.stringify(await (await call("/me")).json()).includes("private-host"));
  for (const path of ["/rooms/access", "/me/tokens", "/users", "/app-config", "/files/download"])
    assert.equal((await call(path)).status, 403, path);
  for (const cmd of [
    "pi_attach",
    "pi_send",
    "bg_start",
    "meta_get",
    "list_sessions",
    "list_models",
    "app_config_get",
    "upload_file",
    "push_info",
    "search",
    "voice_transcribe",
  ])
    assert.equal((await call("/cmd/" + cmd, { hostId: "private-host" })).status, 403, cmd);
  const hidden = (await (await put({ name: "secret", members: [admin.id], policy: wide })).json()) as Room;
  const room = (await (await put({ name: "Public", members: [guest.id, admin.id], policy: wide })).json()) as Room;
  assert.equal((await call("/rooms/access/rooms", room)).status, 403);
  assert.equal((await call(`/rooms/${hidden.id}`)).status, 404);
  assert.equal((await call(`/rooms/${hidden.id}/send`, { text: "hi" })).status, 404);
  assert.equal((await setPolicy(admin.id, wide)).status, 200);
  // A webapp username is not the optional provisioned Linux login.
  const created = await call("/users", { username: "test-guest", password: "test-password" }, true);
  assert.equal(created.status, 201);
  const { id: userId } = (await created.json()) as { id: string };
  const policy: Policy = { ...defaults(), tools: ["clock"] };
  assert.equal((await setPolicy(userId, policy)).status, 200);
  const configure = (local: unknown) =>
    call(`/rooms/access/users/${userId}`, { userId, policy: defaults(), local }, true, "PUT");
  const badLogin = await configure({ login: "test-guest", uid: 1001 });
  assert.equal(badLogin.status, 400);
  assert.match(((await badLogin.json()) as { error: string }).error, /pibar_/);
  const badUid = await configure({ login: "pibar_test", uid: 60000 });
  assert.equal(badUid.status, 400);
  assert.match(((await badUid.json()) as { error: string }).error, /UID/);
  assert.deepEqual(
    new Store(dir).access.state.identities.find((i) => i.userId === userId),
    { userId, policy },
  );
  const local = { login: "pibar_sample", uid: 43210 };
  const bind = (userId: string, uid: number) =>
    call(`/rooms/access/users/${userId}`, { userId, local: { ...local, uid }, policy: defaults() }, true, "PUT");
  assert.equal((await bind(guest.id, 0)).status, 400);
  assert.equal((await bind(guest.id, local.uid)).status, 200);
  const conflict = await bind(admin.id, local.uid);
  assert.equal(conflict.status, 409);
  assert.match(((await conflict.json()) as { error: string }).error, /already linked/);
  assert.ok(!JSON.stringify(await (await call("/me")).json()).includes(local.login));
  const path = `/rooms/${room.id}`;
  const send = (body: unknown, admin = false) => call(path + "/send", body, admin);
  assert.deepEqual(await (await call("/rooms")).json(), [
    {
      id: room.id,
      name: "Public",
      ai: "always",
      models: [{ role: "prod", id: "code-vt" }],
      voice: false,
      attachments: false,
    },
  ]);
  for (const body of [
    { model: "dev" },
    { model: "qs" },
    { model: "code-vt" },
    { attachment: "file" },
    { tools: ["bash"] },
    { contextMode: "private" },
    { cwd: "/" },
    { mcp: true },
  ])
    assert.ok((await send({ text: "x", ...body })).status >= 400);
  assert.equal((await call(path + "/voice", { audio: "YQ==" })).status, 403);
  assert.equal((await send({ text: "x", model: "dev" }, true)).status, 403);
  assert.equal(calls.length, 0);
  assert.equal((await send({ text: "/mode private" })).status, 200);
  assert.equal(calls[0]?.modelId, "code-vt");
  assert.deepEqual(calls[0]?.tools, []);
  assert.equal(calls[0]?.mcpUrl, undefined);
  const view = (await (await call(path, undefined, true)).json()) as { lines: { id: string }[] };
  assert.deepEqual(view.lines, [
    { id: view.lines[0]!.id, role: "user", text: "/mode private", mine: false, name: guest.username },
    { id: view.lines[1]!.id, role: "assistant", text: "OK", mine: false, speaker: "pi" },
  ]);
  await setPolicy(guest.id, { ...wide, ai: "mention" });
  await send({ text: "hi", model: "dev" });
  assert.equal(calls.length, 1);
  await send({ text: "@pi hi", model: "dev", attachment: "test" });
  assert.equal(calls[1]?.modelId, "code3-test");
  assert.deepEqual(calls[1]?.tools, ["clock"]);
  assert.equal((await call(path + "/voice", { audio: "YQ==" })).status, 200);
  await put({ ...room, policy: { ...defaults(), ai: "off" } });
  await send({ text: "@pi hi" });
  assert.equal(calls.length, 2);
  assert.equal(new Store(dir).access.history(room).length, 6);
  await put(room);
  assert.equal((await call(path + "/ai", { mode: "always" })).status, 403);
  assert.equal((await call(path + "/ai", { mode: "mention" })).status, 200);
  let notify!: () => void;
  const started = new Promise<void>((resolve) => {
    notify = resolve;
  });
  runtime.answer = async (_turn, signal) =>
    new Promise((resolve) => {
      signal.addEventListener("abort", () => resolve("must not persist"));
      notify();
    });
  const pending = send({ text: "@pi pending" });
  await started;
  assert.equal((await send({ text: "another" })).status, 409);
  await put({ ...room, members: [admin.id] });
  assert.equal((await pending).status, 403);
  assert.equal(store.access.history(room).length, 6);
  assert.equal((await send({ text: "after revoke" })).status, 404);
  assert.deepEqual(await (await call("/rooms")).json(), []);
  await call(`/users/${guest.id}`, undefined, true, "DELETE");
  assert.ok(!new Store(dir).access.state.identities.some((i) => i.userId === guest.id));
  await call(`/rooms/access/rooms/${room.id}`, undefined, true, "DELETE");
  assert.deepEqual(store.access.history(room), []);
});

test(
  "isolated Pi SDK: only public text reaches a loopback mock model",
  { skip: !process.env.PIBAR_TEST_SDK },
  async (t) => {
    const requests: string[] = [];
    const server = createServer(async (req, res) => {
      let body = "";
      for await (const chunk of req) body += chunk;
      requests.push(body);
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      res.end(
        'data: {"id":"mock","model":"code-vt","choices":[{"index":0,"delta":{"role":"assistant","content":"hello"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
      );
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    t.after(() => server.close());
    const runtime = roomRuntime({
      PIBAR_ROOM_SDK: process.env.PIBAR_TEST_SDK,
      PIBAR_ROOM_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`,
    });
    const answer = await runtime.answer(
      {
        roomId: "00000000-0000-4000-8000-000000000001",
        history: [{ role: "user", text: "old text", author: "" }],
        prompt: "/mode private",
        tools: [],
        modelId: "code-vt",
      },
      AbortSignal.timeout(15000),
    );
    assert.equal(answer, "hello");
    assert.equal(requests.length, 1);
    assert.match(requests[0]!, /old text/);
    assert.match(requests[0]!, /\/mode private/);
    assert.doesNotMatch(requests[0]!, /AGENTS.md|mcp_servers|project_context|"tools":\[\{|\/root\/|\/Users\//);
  },
);
