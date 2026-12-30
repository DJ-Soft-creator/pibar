import assert from "node:assert/strict";
import { chmod, lstat, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
// @ts-expect-error Standalone host-side JavaScript, intentionally outside the webapp build.
import { authorize, checkRootFile, makePlan } from "../../scripts/delegated-host/provision.mjs";

function syntheticKey(byte: number) {
  const header = Buffer.from("\0\0\0\x0bssh-ed25519\0\0\0\x20");
  return `ssh-ed25519 ${Buffer.concat([header, Buffer.alloc(32, byte)]).toString("base64")}`;
}
const entry = { login: "pibar_fixture", uid: 42100, publicKey: syntheticKey(42) };
const request = { ...entry, action: "plan" };
const vacant = { login: false, uid: false, group: false, home: false, key: false };

test("host provision: synthetic policy, plan and apply have the same redacted preview", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "pibar-plan-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, "allow.json");
  await writeFile(file, JSON.stringify([entry]), { mode: 0o600 });
  const policy = JSON.parse(await readFile(file, "utf8"));
  const plan = makePlan(authorize(request, policy), vacant);
  assert.equal(plan, makePlan(authorize({ ...request, action: "apply" }, policy), vacant));
  assert.match(
    plan,
    /pibar_fixture .*42100.*0700.*pibar-files.*settings.json.*SHA256:.*\/usr\/local\/libexec\/pibar-host/,
  );
  assert.ok(!plan.includes(entry.publicKey));

  // Simulate ownership, never require root or chown fixtures.
  const stat = await lstat(file);
  checkRootFile(Object.assign(stat, { uid: 0 }));
  assert.throws(() => checkRootFile(Object.assign(stat, { uid: 1000 })));
  await chmod(file, 0o620);
  await symlink(file, join(dir, "link"));
  for (const path of [file, join(dir, "link"), dir]) {
    const unsafe = Object.assign(await lstat(path), { uid: 0 });
    assert.throws(() => checkRootFile(unsafe));
  }
});

test("host provision: require an unambiguous exact host-local binding", () => {
  for (const policy of [
    null,
    [],
    [entry, entry],
    [{ ...entry, login: "pibar_other" }],
    [{ ...entry, uid: 42101 }],
    [{ ...entry, publicKey: syntheticKey(43) }],
    [entry, { ...entry, uid: 42101, login: "pibar_other" }],
  ]) {
    assert.throws(() => authorize(request, policy));
  }
  for (const field of Object.keys(vacant)) {
    assert.throws(() => makePlan(authorize(request, [entry]), { ...vacant, [field]: true }));
  }
});

test("host provision: reject unsafe identities even if listed; no worker actions or command overrides", () => {
  for (const change of [
    { login: "root" },
    { login: "pibar_" },
    { login: "pibar_a;id" },
    { login: "pibar_../bad" },
    { uid: 0 },
    { uid: 999 },
    { uid: 60000 },
    { uid: 1000.5 },
    { uid: "42100" },
    { publicKey: `command=bad ${entry.publicKey}` },
    { publicKey: `${entry.publicKey}\n${entry.publicKey}` },
    { publicKey: `ssh-ed25519 ${"A".repeat(68)}` },
  ]) {
    const bad = { ...entry, ...change };
    assert.throws(() => authorize({ ...bad, action: "apply" }, [bad]));
  }
  for (const extra of [{ action: "test" }, { action: "files" }, { action: "answer" }, { command: "id" }]) {
    assert.throws(() => authorize({ ...request, ...extra }, [entry]));
  }
});
