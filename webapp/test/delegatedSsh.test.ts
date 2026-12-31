import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, copyFileSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { delegatedSsh } from "../src/server/delegatedSsh.js";

// Synthetic public blobs with inert padding instead of actual private material.
function field(value: Buffer | string) {
  const b = Buffer.from(value);
  const n = Buffer.alloc(4);
  n.writeUInt32BE(b.length);
  return Buffer.concat([n, b]);
}
function fakeKey(n: number) {
  const blob = Buffer.concat([field("ssh-ed25519"), field(Buffer.alloc(32, n))]);
  const body = Buffer.concat([
    Buffer.from("openssh-key-v1\0"),
    field("none"),
    field("none"),
    field(""),
    Buffer.from([0, 0, 0, 1]),
    field(blob),
    field("padding"),
  ]);
  return {
    pub: `ssh-ed25519 ${blob.toString("base64")}`,
    key: `-----BEGIN OPENSSH PRIVATE KEY-----\n${body.toString("base64")}\n-----END OPENSSH PRIVATE KEY-----\n`,
  };
}
const profile = { name: "Lab", address: "example.invalid", port: 2222, login: "alice", uid: 1800, provision: true };
function fixture(t: TestContext) {
  const bin = mkdtempSync(join(tmpdir(), "pi-ssh-"));
  t.after(() => rmSync(bin, { recursive: true, force: true }));
  const root = join(bin, "profiles"),
    dir = join(root, "lab");
  mkdirSync(dir, { recursive: true });
  function put(file: string, data: string) {
    writeFileSync(join(dir, file), data, { mode: 0o600 });
  }
  put("profile.json", JSON.stringify(profile));
  put("id_ed25519", fakeKey(1).key);
  put("id_ed25519.pub", fakeKey(1).pub + " alice\n");
  put("provision_key", fakeKey(2).key);
  put("known_hosts", `[example.invalid]:2222 ${fakeKey(3).pub}\n`);
  writeFileSync(
    join(bin, "ssh"),
    `#!${process.execPath}
const args=process.argv.slice(2), req=JSON.parse(require('fs').readFileSync(0,'utf8'));
const admin=['plan','apply'].includes(req.action);
if(process.env.SSH_AUTH_SOCK || !args.includes('IdentityAgent=none') || !args.includes('IdentitiesOnly=yes') || !args.includes('StrictHostKeyChecking=yes') || !args.includes('UserKnownHostsFile=${dir}/known_hosts') || args[args.indexOf('-F')+1]!='/dev/null' || args[args.indexOf('-S')+1]!='none' || args[args.indexOf('-l')+1] !== (admin?'pibar_provision':'alice') || !args.includes('${dir}/'+(admin?'provision_key':'id_ed25519')) || args.at(-2)!=='example.invalid' || args.at(-1)!=='/usr/local/libexec/pibar-'+(admin?'provision':'host')) process.exit(1);
if(req.turn?.prompt==='error'){console.error('sensitive');process.exit(2)}
if(req.turn?.prompt==='wait')setTimeout(()=>{},30000);
else console.log(JSON.stringify({ok:true,plan:JSON.stringify(req),answer:JSON.stringify(req),files:[],unsafe:true}));`,
    { mode: 0o700 },
  );
  const runtime = delegatedSsh({ PATH: bin, PIBAR_DELEGATED_DIR: root, SSH_AUTH_SOCK: "unsafe" });
  const p = runtime.profiles()[0];
  assert.ok(p);
  return { runtime, p, dir, bin, put, signal: new AbortController().signal };
}
const turn = {
  roomId: "r",
  modelId: "m",
  prompt: "$(no)",
  history: [{ role: "user" as const, text: "hi" }],
  tools: ["read"],
};
test("isolated identities, fixed helpers and allowlisted payloads", async (t) => {
  const { runtime: r, p, signal: s } = fixture(t);
  await r.test(p, s);
  const dirty = { ...turn, lookup: "secret", history: [{ ...turn.history[0]!, other: true }] };
  assert.deepEqual(JSON.parse(await r.answer(p, dirty, s)), { login: "alice", uid: 1800, action: "answer", turn });
  for (const apply of [false, true])
    assert.deepEqual(JSON.parse(await r.provision(p, apply, s)), {
      login: "alice",
      uid: 1800,
      action: apply ? "apply" : "plan",
      publicKey: fakeKey(1).pub,
    });
  assert.deepEqual(await r.files(p, { action: "list" }, s, "10000000-0000-4000-8000-000000000001"), { files: [] });
});
test("reject stale pins, unsafe logins, key reuse and exposed keys", async (t) => {
  const { runtime: r, p, signal, put, dir } = fixture(t);
  put("known_hosts", `[example.invalid]:2222 ${fakeKey(4).pub}`);
  assert.notEqual(r.profiles()[0]?.fingerprint, p.fingerprint);
  await assert.rejects(r.test(p, signal));
  for (const login of ["root", "pibar_provision", "pibar-web", "-v"]) {
    put("profile.json", JSON.stringify({ ...profile, login }));
    assert.deepEqual(r.profiles(), []);
  }
  put("profile.json", JSON.stringify(profile));
  copyFileSync(join(dir, "id_ed25519"), join(dir, "provision_key"));
  assert.deepEqual(r.profiles(), []);
  put("provision_key", fakeKey(2).key);
  chmodSync(join(dir, "id_ed25519"), 0o644);
  assert.deepEqual(r.profiles(), []);
});
test("existing account never provisions or falls back to another identity", async (t) => {
  const { runtime: r, dir, put, signal } = fixture(t);
  rmSync(join(dir, "provision_key"));
  put("profile.json", JSON.stringify({ ...profile, provision: false }));
  const [p] = r.profiles();
  assert.ok(p);
  await r.test(p, signal);
  await assert.rejects(r.provision({ ...p, provision: true }, true, signal));
  const other = join(dir, "..", "other");
  mkdirSync(other);
  for (const name of ["id_ed25519", "id_ed25519.pub", "known_hosts"]) copyFileSync(join(dir, name), join(other, name));
  writeFileSync(
    join(other, "profile.json"),
    JSON.stringify({ ...profile, provision: false, login: "bob", uid: 1801 }),
    { mode: 0o600 },
  );
  assert.deepEqual(r.profiles(), []);
  await assert.rejects(r.test(p, signal));
});
test("native SSH needs an explicit non-provisioning profile and runs only with its dedicated identity", async (t) => {
  const { runtime, p: worker, dir, bin, put, signal } = fixture(t);
  assert.throws(() => runtime.spawnNative(worker, "true"));
  put("profile.json", JSON.stringify({ ...profile, native: true }));
  assert.deepEqual(runtime.profiles(), []);
  rmSync(join(dir, "provision_key"));
  put("profile.json", JSON.stringify({ ...profile, provision: false, native: true }));
  const [native] = runtime.profiles();
  assert.ok(native?.native);
  writeFileSync(join(bin, "ssh"), `#!${process.execPath}
const a=process.argv.slice(2), script=a.at(-1);
if(process.env.SSH_AUTH_SOCK || !a.includes('IdentityFile=none') || !a.includes('StrictHostKeyChecking=yes') ||
 !a.includes('UserKnownHostsFile=${dir}/known_hosts') || !a.includes('${dir}/id_ed25519') ||
 a[a.indexOf('-l')+1]!=='alice' || a.at(-2)!=='example.invalid' || !script.startsWith('bash -lc ') ||
 !script.includes('/usr/bin/id -u') || !script.includes('/usr/bin/id -un') || !script.includes('1800')) process.exit(1);
if(script.includes('command -v pi')) process.stdout.write('pibar-native-ok');
`, { mode: 0o700 });
  await runtime.test(native, signal);
  await assert.rejects(runtime.answer(native, turn, signal));
  put("profile.json", JSON.stringify({ ...profile, provision: false, native: true, uid: 0 }));
  assert.deepEqual(runtime.profiles(), []);
  assert.throws(() => runtime.spawnNative(native, "true"));
});

test("redact failures and cancel ssh", async (t) => {
  const { runtime: r, p, signal } = fixture(t);
  await assert.rejects(r.answer(p, { ...turn, prompt: "error" }, signal), /^Error: Delegated SSH failed$/);
  const c = new AbortController();
  const pending = r.answer(p, { ...turn, prompt: "wait" }, c.signal);
  c.abort();
  await assert.rejects(pending);
});
