import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { once } from "node:events";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import express from "express";
import { createStoreUserHelpers } from "../src/server/helpers.js";
import { Store } from "../src/server/store.js";
import { profileRoutes, WorkspaceProfiles } from "../src/server/workspaceProfile.js";

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "pibar-profile-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return { dir, profiles: new WorkspaceProfiles(dir) };
}
const profile = {
  model: "dev",
  theme: "dark",
  textSize: "large",
  language: "de",
  active: 1,
  assistants: [
    { name: "A", text: "Inactive" },
    { name: "B", text: "Be brief.\nUse examples." },
  ],
  quickActions: [{ name: "Translate", text: "Translate this to German:" }],
};

test("private file per exact account ID, persistent settings and selected instructions only", (t) => {
  const { dir, profiles } = fixture(t);
  const a = "../bob",
    b = "bob";
  assert.equal(profiles.instructions(a), "");
  assert.ok(profiles.save(a, profile));
  assert.ok(profiles.save(b, { ...profile, active: 0 }));
  const restarted = new WorkspaceProfiles(dir);
  assert.deepEqual(restarted.get(a), profile);
  assert.equal(restarted.instructions(a), "Be brief.\nUse examples.");
  assert.equal(restarted.instructions(b), "Inactive");
  assert.ok(restarted.save(a, { ...profile, active: -1 }));
  assert.equal(restarted.instructions(a), "");
  assert.deepEqual(readdirSync(dir), ["workspace-profiles"]);
  const folder = join(dir, "workspace-profiles");
  const files = readdirSync(folder);
  assert.equal(files.length, 2);
  for (const file of files) {
    assert.match(file, /^[a-f0-9]{64}\.json$/);
    assert.equal(statSync(join(folder, file)).mode & 0o777, 0o600);
  }
  restarted.removeUser(a);
  restarted.removeUser(a);
  assert.deepEqual(profiles.get(a), profiles.get("new"));
  assert.equal(profiles.instructions(b), "Inactive");
});

test("rejects extra fields, invalid choices and excessive or non-text content without overwriting", (t) => {
  const { profiles } = fixture(t);
  const id = "__proto__";
  assert.ok(profiles.save(id, profile));
  for (const patch of [
    { userId: "other" },
    { model: "other" },
    { theme: "url(evil)" },
    { language: "xx" },
    { textSize: 99 },
    { active: 2 },
    { active: -2 },
    { active: 0.5 },
    { active: "0" },
    { assistants: Array(9).fill(profile.assistants[0]) },
    { quickActions: Array(13).fill(profile.quickActions[0]) },
    { quickActions: [{ name: " ", text: "x" }] },
    { quickActions: [{ name: "x", text: "x".repeat(2001) }] },
    { quickActions: [{ name: "x", text: "x", command: "run" }] },
    { assistants: [{ name: "x", text: {} }], active: 0 },
    { assistants: [{ name: "x", text: "x".repeat(4001) }], active: 0 },
  ])
    assert.equal(profiles.save(id, { ...profile, ...patch }), false);
  assert.deepEqual(profiles.get(id), profile);
});

test("profile routes use authentication, not role, query or body; operator settings remain separate", async (t) => {
  const { dir, profiles } = fixture(t);
  const store = new Store(dir);
  for (const role of ["user", "admin"] as const) {
    const id = `account-${role}`;
    store.users.set(id, { id, username: role, role, hostIds: [], settings: { theme: "light" }, salt: "", hash: "" });
    store.addToken(role, id);
  }
  const app = express();
  app.use("/api/rooms/profile", express.json(), createStoreUserHelpers(store).requireAuth, profileRoutes(profiles));
  const server = app.listen(0, "127.0.0.1");
  t.after(() => {
    server.close();
  });
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const url = `http://127.0.0.1:${address.port}/api/rooms/profile`;
  function call(token: string, body?: unknown, suffix = "") {
    return fetch(url + suffix, {
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      method: body ? "POST" : "GET",
      body: JSON.stringify(body),
    });
  }
  assert.equal((await call("missing")).status, 401);
  assert.equal((await call("admin", undefined, "/account-user")).status, 404);
  assert.equal((await call("user", profile, "?userId=account-admin")).status, 200);
  assert.equal((await call("admin", { ...profile, userId: "account-user" })).status, 400);
  const mine = await call("user");
  assert.match(mine.headers.get("cache-control") ?? "", /no-store/);
  assert.deepEqual(await mine.json(), profile);
  assert.deepEqual(await (await call("admin", undefined, "?userId=account-user")).json(), profiles.get("new"));
  assert.deepEqual(store.users.get("account-user")?.settings, { theme: "light" });
});
