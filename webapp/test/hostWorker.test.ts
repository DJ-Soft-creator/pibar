import { test } from "node:test";
import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import {
  copyFileSync,
  linkSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { FileAction } from "../src/server/delegationTypes.js";

const source = new URL("../../scripts/delegated-host/host.mjs", import.meta.url);
const { verifyIdentity, files, parseTurn } = await import(source.href);
const uid = process.getuid!();
function sandbox(t: { after(fn: () => void): void }) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "host-worker-")));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("host pins request to effective and real non-root OS identity", () => {
  const verify = (uid: number, os: string, login = "example", real = uid) =>
    verifyIdentity({ login, uid }, { username: "example", uid, homedir: "/test" }, real, os);
  assert.equal(verify(501, "darwin"), "/test");
  assert.equal(verify(1000, "linux"), "/test");
  assert.throws(() => verify(0, "linux"));
  assert.throws(() => verify(500, "darwin"));
  assert.throws(() => verify(999, "linux"));
  assert.throws(() => verify(1000, "linux", "other"));
  assert.throws(() => verify(1000, "linux", "example", 1001));
  assert.throws(() =>
    verifyIdentity(
      { login: "example", uid: 1000 },
      { username: "example", uid: 1001, homedir: "/test" },
      1000,
      "linux",
    ),
  );
});

test("installed command reads exactly one object through EOF and refuses provisioning", (t) => {
  const home = sandbox(t);
  const host = join(home, "pibar-host");
  copyFileSync(source, host);
  const mock = join(home, "identity.mjs");
  writeFileSync(
    mock,
    `
    import os from 'node:os';
    import fs from 'node:fs';
    import {syncBuiltinESMExports} from 'node:module';
    os.userInfo = () => ({username:'example',uid:1800,homedir:process.cwd()});
    process.getuid = () => 1800;
    const stat = fs.lstatSync;
    fs.lstatSync = path => Object.assign(stat(path),{uid:1800});
    syncBuiltinESMExports();
  `,
  );
  const run = (action: string, extra = "") =>
    spawnSync(process.execPath, ["--import", mock, host], {
      cwd: home,
      env: {},
      encoding: "utf8",
      input: JSON.stringify({ login: "example", uid: 1800, action }) + extra,
    });
  assert.equal(run("test").stdout, '{"ok":true}');
  for (const result of [run("test", "\n{}"), run("plan"), run("apply")]) {
    assert.equal(result.status, 1);
    assert.equal(result.stdout, "");
  }
});

test("flat private files: exclusive create, bounded canonical base64 and no linked paths", (t) => {
  const home = sandbox(t);
  const grant = "10000000-0000-4000-8000-000000000001";
  const use = (f: FileAction) => files(home, uid, f, grant);
  const name = "notes.txt";
  const data = Buffer.alloc(2 * 1024 ** 2, 4).toString("base64");
  const upload = { action: "upload", name, data } as const;
  for (const name of ["../escape", ".hidden", "/absolute", "a/b", "a\\b", "a\0b"])
    assert.throws(() => use({ ...upload, name }));
  for (const data of ["!", Buffer.alloc(2 * 1024 ** 2 + 1).toString("base64")])
    assert.throws(() => use({ ...upload, data }));
  assert.deepEqual(use(upload), { ok: true });
  assert.throws(() => use({ ...upload, data: "" }));
  assert.deepEqual(use({ action: "download", name }), { data });
  assert.deepEqual(files(home, uid, { action: "list" }, "20000000-0000-4000-8000-000000000002"), { files: [] });
  assert.throws(() => files(home, uid, { action: "list" }, "../other"));
  const dir = join(home, "pibar-files", grant);
  symlinkSync(name, join(dir, "linked"));
  assert.deepEqual(use({ action: "list" }), { files: [{ name, size: 2 * 1024 ** 2 }] });
  for (const action of ["download", "delete"] as const) assert.throws(() => use({ action, name: "linked" }));
  assert.throws(() => use({ ...upload, name: "linked" }));
  linkSync(join(dir, name), join(home, "hard"));
  assert.throws(() => use({ action: "download", name }));
  rmSync(join(home, "hard"));
  assert.deepEqual(use({ action: "delete", name }), { ok: true });
  rmSync(dir, { recursive: true });
  symlinkSync(home, dir);
  assert.throws(() => use(upload));
});

test("only operator SDK and model, approved text and clock; fresh agent for each room turn", async (t) => {
  const home = sandbox(t);
  const host = join(home, "pibar-host");
  copyFileSync(source, host);
  const { answer } = await import(pathToFileURL(host).href);
  copyFileSync(new URL("../src/server/roomWorker.mjs", import.meta.url), join(home, "roomWorker.mjs"));
  const config = { sdk: join(home, "mock.mjs"), baseUrl: "http://example.invalid/v1", dev: "dev" };
  writeFileSync(
    config.sdk,
    `
    export const ModelRuntime = {create:()=>({getModel:(provider,id)=>({provider,id,baseUrl:"http://example.invalid/v1"})})};
    export const SettingsManager = {inMemory:()=>({})};
    export const SessionManager = SettingsManager;
    export class DefaultResourceLoader { reload(){} }
    export function createAgentSession({model,agentDir,tools}) {
      const text=JSON.stringify({agentDir,cwd:process.cwd(),env:Object.keys(process.env)});
      return {session:{model,getActiveToolNames:()=>tools,prompt(){},messages:[{role:"assistant",model:model.id,content:[{type:"text",text}]}]}};
    }`,
  );
  const roomId = "a".repeat(36);
  const turn = { roomId, modelId: "dev", prompt: "test", history: [], tools: ["clock"] };
  const parse = (patch: object) => parseTurn({ ...turn, ...patch }, config);
  const clean = parse({ sdk: "bad", baseUrl: "bad", mcpUrl: "bad" });
  assert.equal(clean.sdk, config.sdk);
  assert.equal(clean.baseUrl, config.baseUrl);
  assert.ok(!("mcpUrl" in clean));
  for (const patch of [
    { tools: ["lookup"] },
    { tools: ["bash"] },
    { modelId: "bad" },
    { history: [{ role: "system", text: "x" }] },
    { roomId: ".." },
  ])
    assert.throws(() => parse(patch));
  const run = async (roomId: string) => JSON.parse((await answer(home, uid, parse({ roomId }))).answer);
  const first = await run(roomId);
  assert.equal(first.cwd, join(home, ".pi", "pibar-rooms", roomId));
  assert.ok(!first.env.includes("NODE_OPTIONS"));
  assert.notEqual(first.agentDir, (await run(roomId)).agentDir);
  assert.notEqual(first.cwd, (await run("b".repeat(36))).cwd);
  assert.deepEqual(readdirSync(join(home, ".pi")), ["pibar-rooms"]);
});
