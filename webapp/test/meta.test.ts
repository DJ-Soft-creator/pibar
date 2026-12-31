// Organisation of the session list (meta.ts) and shared settings (appConfig.ts): merge rules, host mapping, legacy
// import, persistence, commands with host rights, secrets never leave the server.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AppConfigStore, keepSecrets, validateSettings, withoutSecrets } from "../src/server/appConfig.js";
import { CommandRegistry } from "../src/server/commands.js";
import { registerMetaCommands } from "../src/server/cmd/meta.js";
import type { HostRecord } from "../src/server/hosts.js";
import type { UserRecord } from "../src/server/store.js";
import { emptyState, importLegacyConfig, mapDesktopHost, mergeState, MetaStore, sessionKey, UserMetaStores } from "../src/server/meta.js";

const tmp = (t: { after(fn: () => void): void }) => {
  const d = mkdtempSync(join(tmpdir(), "pibar-meta-test-"));
  t.after(() => rmSync(d, { recursive: true, force: true }));
  return d;
};

const host = (id: string, name: string, sshTarget: string, sshUser = "", sshPort: number | null = null): HostRecord => ({
  id,
  name,
  sshTarget,
  sshUser,
  sshPort,
  piCommand: "",
  defaultDir: "",
  colorProfile: "",
});

test("mergeState: newer wins, ties keep the base, tombstones travel", () => {
  const base = emptyState();
  base.sessions.a = { value: { color: "red" }, updatedAt: 10 };
  base.groups.g = { value: { id: "g", name: "G", color: "", collapsed: false }, updatedAt: 10 };
  const inc = emptyState();
  inc.sessions.a = { value: { color: "blue" }, updatedAt: 10 };
  inc.sessions.b = { value: null, updatedAt: 5 };
  inc.groups.g = { value: null, updatedAt: 11 };
  assert.equal(mergeState(base, inc), true);
  assert.deepEqual(base.sessions.a?.value, { color: "red" });
  assert.equal(base.sessions.b?.value, null);
  assert.equal(base.groups.g?.value, null);
  assert.equal(mergeState(base, inc), false);
});

test("mapDesktopHost: by name, then by SSH address", () => {
  const hosts = [host("w1", "Pi-VM", "pi-vm.lan", "root"), host("w2", "Mini", "mini.lan", "pi", 2222)];
  assert.equal(mapDesktopHost({ name: "pi-vm", address: "" }, hosts), "w1");
  assert.equal(mapDesktopHost({ name: "Other", address: "pi@mini.lan:2222" }, hosts), "w2");
  assert.equal(mapDesktopHost({ name: "Other", address: "mini.lan" }, hosts), "w2");
  assert.equal(mapDesktopHost({ name: "Local", address: "" }, hosts), null);
});

test("MetaStore: view filters by host, group delete clears sessions, persisted", (t) => {
  const dir = tmp(t);
  const m = new MetaStore(dir);
  let changes = 0;
  m.onChange(() => changes++);
  m.setSession(sessionKey("h1", "/s/a.jsonl"), { color: "red", group: "g1" });
  m.setSession(sessionKey("h2", "/s/b.jsonl"), { pinned: true });
  m.setGroup("g1", { id: "g1", name: "Work", color: "teal", collapsed: false });
  m.setProject("p1", { id: "p1", name: "PiBar", hostId: "h2", dir: "~/PiBar", collapsed: false });
  const v = m.view((h) => h === "h1");
  assert.deepEqual(Object.keys(v.sessionMeta), ["h1|/s/a.jsonl"]);
  assert.equal(v.groups.length, 1);
  assert.equal(v.projects.length, 0);
  m.setGroup("g1", null);
  assert.deepEqual(m.state.sessions["h1|/s/a.jsonl"]?.value, { color: "red" });
  m.setSession(sessionKey("h1", "/s/a.jsonl"), {});
  assert.equal(new MetaStore(dir).state.sessions["h1|/s/a.jsonl"]?.value, null);
  assert.equal(changes, 6);
});

test("importLegacyConfig: desktop ids mapped, unknown hosts skipped", (t) => {
  const m = new MetaStore(tmp(t));
  importLegacyConfig(
    m,
    {
      sessions: [
        { id: "d1|/s/a.jsonl", name: "A", color: "blue", pinned: true },
        { id: "d9|/s/x.jsonl", name: "X", color: "", pinned: false },
      ],
      groups: [{ id: "g", name: "G", color: "red", collapsed: true }],
      projects: [{ id: "p", name: "P", hostId: "d1", dir: "~/p" }],
      hosts: [
        { id: "d1", name: "pi-vm", address: "root@pi-vm.lan" },
        { id: "d9", name: "Laptop", address: "" },
      ],
    },
    "2026-11-01T00:00:00Z",
    [host("w1", "Pi-VM", "pi-vm.lan", "root")],
  );
  assert.deepEqual(m.state.sessions["w1|/s/a.jsonl"]?.value, { name: "A", color: "blue", pinned: true });
  assert.equal(Object.keys(m.state.sessions).length, 1);
  assert.equal(m.state.projects.p?.value?.hostId, "w1");
  assert.ok(m.exists);
});

test("app config: validation, secrets hidden and kept, file mode 0600", (t) => {
  const dir = tmp(t);
  assert.match(String(validateSettings({ presets: "x" })), /presets/);
  const s = new AppConfigStore(dir);
  s.save({ ...s.settings, voice: { stt: { provider: "api", apiKey: "sk-secret" } }, presets: [{ id: "p", name: "Fast" }] });
  const pub = s.publicConfig();
  assert.deepEqual(pub.voice, { stt: { provider: "api", apiKey: "", apiKeySet: true } });
  // the admin saves what he got: the key stays
  s.save({ ...pub, presets: [] });
  assert.equal((s.settings.voice.stt as { apiKey: string }).apiKey, "sk-secret");
  assert.equal(statSync(join(dir, "app-config.json")).mode & 0o777, 0o600);
  assert.equal(new AppConfigStore(dir).settings.presets.length, 0);
  assert.deepEqual(withoutSecrets([{ apiKey: "" }]), [{ apiKey: "", apiKeySet: false }]);
  assert.deepEqual(keepSecrets({ apiKey: "new", apiKeySet: true }, { apiKey: "old" }), { apiKey: "new" });
});

test("app config: LLM limits are validated, cleaned and survive a restart", (t) => {
  const dir = tmp(t);
  assert.match(String(validateSettings({ llmLimits: [{ provider: "pc", max: 0 }] })), /pc/);
  assert.match(String(validateSettings({ llmLimits: [{ provider: "pc", max: 1 }, { provider: "PC", max: 2 }] })), /twice/);
  const ok = validateSettings({ llmLimits: [{ provider: " macmini ", max: "1" }, { provider: "cloud", max: 4, perUser: 9 }] });
  assert.ok(typeof ok !== "string");
  assert.deepEqual(ok.llmLimits, [{ provider: "macmini", max: 1 }, { provider: "cloud", max: 4 }]);
  const s = new AppConfigStore(dir);
  s.save({ ...s.settings, llmLimits: [{ provider: "macmini", max: 1 }, { provider: "cloud", max: 4, perUser: 2 }] });
  assert.deepEqual(new AppConfigStore(dir).settings.llmLimits, [{ provider: "macmini", max: 1 }, { provider: "cloud", max: 4, perUser: 2 }]);
  // old files without the field load with no limits
  assert.deepEqual((validateSettings({ presets: [] }) as { llmLimits: unknown }).llmLimits, []);
});

test("meta commands: host rights on session keys and projects; every user has an own organisation", async (t) => {
  const dir = tmp(t);
  const metas = new UserMetaStores(dir);
  const reg = new CommandRegistry();
  registerMetaCommands(reg, metas, new AppConfigStore(dir), new UserMetaStores(dir, null, "native-meta"));
  const user = { id: "u1", role: "admin", hostIds: ["h1"] } as unknown as UserRecord;
  const other = { id: "u2", role: "user", hostIds: ["h1"] } as unknown as UserRecord;
  const ctx = { user, canUseHost: () => user.role === "admin" } as never;
  const run = (name: string, args: Record<string, unknown>) => reg.get(name)?.run(ctx, args);
  await run("meta_set_session", { key: "h1|/s/a.jsonl", meta: { color: "red" } });
  user.role = "user";
  assert.throws(() => run("meta_set_session", { key: "h1|/s/b.jsonl", meta: {} }), /No access/);
  assert.throws(() => run("meta_save_project", { project: { id: "p", name: "P", hostId: "h2", dir: "~" } }), /No access/);
  user.role = "admin";
  await run("meta_save_group", { group: { id: "g", name: "G" } });
  const view = (await run("meta_get", {})) as { sessionMeta: object; groups: unknown[] };
  assert.deepEqual(Object.keys(view.sessionMeta), ["h1|/s/a.jsonl"]);
  assert.equal(view.groups.length, 1);
  const otherView = (await reg.get("meta_get")?.run({ user: other, canUseHost: () => false } as never, {})) as { sessionMeta: object; groups: unknown[] };
  assert.deepEqual(otherView, { sessionMeta: {}, groups: [], projects: [], folders: [], places: [] });
  // folders belong to no host, the place of a host needs the right to it
  await run("meta_save_folder", { folder: { id: "h:Lab", color: "red" } });
  assert.throws(() => run("meta_save_folder", { folder: { id: "Lab" } }), /p:<name>/);
  await run("meta_save_places", { places: [{ id: "h1", folder: "Lab", order: 10 }] });
  user.role = "user";
  assert.throws(() => run("meta_save_places", { places: [{ id: "h1" }, { id: "h2" }] }), /No access/);
  user.role = "admin";
  const arranged = (await run("meta_get", {})) as { folders: unknown[]; places: unknown[] };
  assert.deepEqual(arranged.folders, [{ id: "h:Lab", color: "red" }]);
  assert.deepEqual(arranged.places, [{ id: "h1", folder: "Lab", order: 10 }]);
  await run("meta_delete_folder", { id: "h:Lab" });
  assert.deepEqual(((await run("meta_get", {})) as { folders: unknown[] }).folders, []);
  const cfg = (await run("app_config_get", {})) as { presets: unknown[] };
  assert.deepEqual(cfg.presets, []);
});

test("the journal fields of a project and of a session travel unchanged (P1 of the journal bar)", (t) => {
  const dir = tmp(t);
  const metas = new UserMetaStores(dir);
  const store = metas.of("u1");
  const daily = { pattern: "YYYY-MM-DD_Journal", switchAt: "05:30", night: "keep" };
  store.setProject("p1", { id: "p1", name: "P", hostId: "h1", dir: "~/p", collapsed: false, daily, notify: "on" }, 100);
  store.setSession(sessionKey("h1", "/s/a.jsonl"), { name: "2026-12-11_Journal", notify: "off" }, 100);
  // a restart reads the same file back
  const again = new UserMetaStores(dir).of("u1");
  const view = again.view(() => true);
  assert.deepEqual(view.projects[0]?.daily, daily);
  assert.equal(view.projects[0]?.notify, "on");
  assert.equal(view.sessionMeta["h1|/s/a.jsonl"]?.notify, "off");
  // an older entry does not overwrite them; a newer one wins as a whole entry (last writer wins), so a caller that
  // edits a project has to carry `daily` along – the desktop and the webapp dialog both do (P1 keeps the field)
  const older = emptyState();
  older.projects.p1 = { value: { id: "p1", name: "P", hostId: "h1", dir: "~/p", collapsed: false }, updatedAt: 50 };
  older.sessions["h1|/s/a.jsonl"] = { value: { name: "older" }, updatedAt: 50 };
  assert.equal(again.merge(older), false);
  const newer = emptyState();
  newer.projects.p1 = {
    value: { id: "p1", name: "P", hostId: "h1", dir: "~/p", collapsed: false, daily, notify: "off" },
    updatedAt: 500,
  };
  newer.sessions["h1|/s/a.jsonl"] = { value: { name: "2026-12-11_Journal", notify: "on" }, updatedAt: 500 };
  assert.equal(again.merge(newer), true);
  const moved = again.view(() => true);
  assert.equal(moved.projects[0]?.notify, "off");
  assert.deepEqual(moved.projects[0]?.daily, daily);
  assert.equal(moved.sessionMeta["h1|/s/a.jsonl"]?.notify, "on");
  assert.equal(moved.sessionMeta["h1|/s/a.jsonl"]?.name, "2026-12-11_Journal");
});
