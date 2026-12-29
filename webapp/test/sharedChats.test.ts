import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../src/server/app.js";
import { Store } from "../src/server/store.js";
import { defaults, type AdminView, type Room, type RoomView } from "../src/server/access.js";
import type { RoomRuntime } from "../src/server/rooms.js";
import { conversation } from "../src/server/conversation.js";

async function setup(t: TestContext) {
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
    answer: async (turn) => {
      calls.push(turn);
      return `reply-${calls.length}`;
    },
  };
  const server = createServer(createApp(store, { clientDir: join(dir, "client"), rooms: runtime }));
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
  return { api, create, store, calls, dir };
}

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
