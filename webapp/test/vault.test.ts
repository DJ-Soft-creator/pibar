import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, readdirSync, rmSync, statSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import express from "express";
import { isRecord } from "../src/server/validation.js";
import { Vault, vaultRoutes } from "../src/server/vault.js";

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(process.cwd(), ".test-vault-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return { dir, vault: new Vault(dir) };
}
const alice = "../alice/β";
const upload = { action: "upload", name: "notizen ü.txt", data: Buffer.from([0, 255, 1, 128]).toString("base64") };

test("same username, different authenticated IDs: no read or write across accounts, even for admin", async (t) => {
  const { vault, dir } = fixture(t);
  const app = express();
  app.use(express.json());
  app.use(
    "/api/rooms/vault",
    (req, _res, next) => {
      const role = req.get("test-role");
      if (role === "admin" || role === "user")
        req.authUser = {
          id: role === "user" ? alice : "admin",
          username: "same",
          role,
          settings: {},
          salt: "",
          hash: "",
          hostIds: [],
        };
      next();
    },
    vaultRoutes(vault),
  );
  const server = app.listen(0, "127.0.0.1");
  t.after(() => {
    server.close();
  });
  await once(server, "listening");
  const addr = server.address();
  assert.ok(addr && typeof addr !== "string");
  const url = `http://127.0.0.1:${addr.port}/api/rooms/vault`;
  async function call(role: string, body?: unknown, status = 200, suffix = "", method = body ? "POST" : "GET") {
    const response = await fetch(url + suffix, {
      method,
      headers: { "test-role": role, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    assert.equal(response.status, status);
    assert.match(response.headers.get("cache-control")!, /no-store/);
    if (status !== 200) {
      await response.text();
      return {} as Record<string, unknown>;
    }
    const result = await response.json();
    assert.ok(isRecord(result));
    return result;
  }
  await call("none", undefined, 401);
  await call("admin", undefined, 404, "/extra");
  await call("admin", undefined, 404, "?userId=alice");
  for (const method of ["HEAD", "DELETE", "PUT"]) await call("user", undefined, 404, "", method);
  const { id } = await call("user", upload);
  assert.ok(typeof id === "string");
  assert.match(id, /^[a-f0-9-]{36}$/);
  assert.deepEqual((await call("admin")).files, []);
  const download = { action: "download", id };
  const rename = { action: "rename", id, name: "new.bin" };
  const remove = { action: "delete", id };
  for (const body of [download, rename, remove]) {
    await call("admin", body, 404);
    await call("admin", { ...body, userId: alice }, 400);
  }
  await call("user", rename);
  const entry = { id, name: rename.name, size: 4 };
  assert.deepEqual((await call("user")).files, [entry]);
  assert.deepEqual(await call("user", download), { ...entry, data: upload.data });
  assert.deepEqual(new Vault(dir).list(alice).files, [entry]);
  await call("user", remove);
  await call("user", download, 404);
});

test("private permissions, no host paths, fail closed for symbolic links and remove only the deleted account", (t) => {
  const { vault, dir } = fixture(t);
  const { id } = vault.mutate(alice, upload);
  const root = join(dir, "vault");
  const folder = join(root, readdirSync(root)[0]!);
  assert.equal(statSync(root).mode & 0o777, 0o700);
  assert.equal(statSync(folder).mode & 0o777, 0o700);
  const names = readdirSync(folder);
  assert.equal(names.length, 1);
  const file = join(folder, names[0]!);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  vault.mutate("alice", upload);
  const other = join(
    root,
    readdirSync(root).find((k) => join(root, k) !== folder)!,
  );
  const target = join(other, readdirSync(other)[0]!);
  rmSync(file);
  symlinkSync(target, file);
  assert.throws(() => vault.mutate(alice, { action: "download", id }));
  vault.removeUser(alice);
  vault.removeUser(alice);
  assert.equal(vault.list("alice").files.length, 1);
  assert.deepEqual(vault.list(alice).files, []);
  symlinkSync(other, folder);
  assert.throws(() => vault.list(alice));
  assert.throws(() => vault.removeUser(alice));
});

test("strict actions, names, UUIDs and canonical base64; failed changes preserve data", (t) => {
  const { vault } = fixture(t);
  const send = (body: unknown) => vault.mutate(alice, body);
  const { id } = send(upload);
  const before = vault.list(alice);
  for (const name of [
    "",
    "..",
    "a/b",
    "a\\b",
    "C:foo",
    ".hidden",
    "<html>",
    "ab\u202eexe",
    "aux.txt",
    "a\0b",
    "abc.",
    "é".repeat(76),
    true,
  ]) {
    assert.throws(() => send({ ...upload, name }), { status: 400 });
    assert.throws(() => send({ action: "rename", id, name }), { status: 400 });
  }
  for (const data of [0, null, "A", "YQ", "YQ==\n", "YQ= ", "YR==", "!!!!", "AAAA===="])
    assert.throws(() => send({ ...upload, name: "x", data }), { status: 400 });
  for (const body of [
    null,
    [],
    {},
    { ...upload, owner: "me" },
    { action: "share", id },
    { action: "download", id, path: "/" },
    { action: "rename", id },
    { action: "delete", id: "../alice" },
    { action: "delete", id: "0".repeat(36) },
  ])
    assert.throws(() => send(body), { status: 400 });
  assert.throws(() => send(upload), { status: 409 });
  assert.deepEqual(vault.list(alice), before);
});

test("per-file, aggregate byte and count quotas apply per account, including empty files", (t) => {
  const { vault } = fixture(t);
  const { limits } = vault.list(alice);
  function put(n: number, data: string) {
    return vault.mutate(alice, { ...upload, name: `f${n}`, data });
  }
  assert.throws(() => put(1, Buffer.alloc(limits.file + 1).toString("base64")), { status: 413 });
  const full = Buffer.alloc(limits.file).toString("base64");
  let count = 0;
  while (count * limits.file < limits.total) put(++count, full);
  assert.throws(() => put(0, "AQ=="), { status: 413 });
  while (count < limits.count) put(++count, "");
  assert.throws(() => put(0, ""), { status: 413 });
  vault.mutate("admin", upload);
  const id = vault.list(alice).files.find((f) => f.size)!.id;
  vault.mutate(alice, { action: "delete", id });
  put(0, full);
});
