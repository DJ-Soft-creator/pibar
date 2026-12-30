#!/usr/bin/node
// Standalone Linux service entry point. No configuration from argv, SSH or the environment.
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { chmod, chown, lstat, mkdir, readFile, writeFile } from "node:fs/promises";
import { promisify } from "node:util";

const config = "/etc/pibar-provision";
const keys = `${config}/keys`;
const worker = "/usr/local/libexec/pibar-host";
const run = promisify(execFile);
const options = { env: { PATH: "/usr/sbin:/usr/bin", LC_ALL: "C" }, cwd: "/", timeout: 30000 };

function requireSafe(condition) {
  if (!condition) throw new Error("Provisioning refused");
}

function identity(row) {
  const { login, uid, publicKey } = row;
  requireSafe(typeof login === "string" && /^pibar_[a-z][a-z0-9_]{0,23}$/.test(login));
  requireSafe(!["pibar_provision", "pibar_web", "pibar_webapp", "pibar_service"].includes(login));
  requireSafe(Number.isSafeInteger(uid) && uid >= 1000 && uid < 60000);
  // RFC 4253 wire strings: algorithm (11 bytes), then a 32-byte Ed25519 key.
  requireSafe(typeof publicKey === "string" && /^ssh-ed25519 [A-Za-z0-9+/]{68}$/.test(publicKey));
  const blob = Buffer.from(publicKey.slice(12), "base64");
  requireSafe(blob.subarray(0, 19).equals(Buffer.from("0000000b7373682d6564323535313900000020", "hex")));
  return createHash("sha256").update(blob).digest("base64").replace(/=+$/, "");
}

export function authorize(request, allowlist) {
  const fingerprint = identity(request);
  const { login, uid, publicKey, action } = request;
  requireSafe(Object.keys(request).length === 4 && (action === "plan" || action === "apply"));
  requireSafe(Array.isArray(allowlist));
  let approved = false;
  for (const row of allowlist) {
    identity(row);
    requireSafe(Object.keys(row).length === 3);
    if (row.login === login || row.uid === uid || row.publicKey === publicKey) {
      requireSafe(!approved && row.login === login && row.uid === uid && row.publicKey === publicKey);
      approved = true;
    }
  }
  requireSafe(approved);
  return { login, uid, publicKey, action, fingerprint, home: `/home/${login}`, keyPath: `${keys}/${login}` };
}

export function makePlan({ login, uid, fingerprint, home, keyPath }, state) {
  requireSafe(
    state.login === false &&
      state.uid === false &&
      state.group === false &&
      state.home === false &&
      state.key === false,
  );
  return `Create ${login} (UID ${uid}, private group, locked password, no sudo); ${home} (0700), ~/pibar-files and ~/.pi/agent/settings.json (empty settings); ${keyPath} (restricted SHA256:${fingerprint}, forced ${worker}).`;
}

export function checkRootFile(stat, directory = false) {
  requireSafe(stat.uid === 0 && !(stat.mode & 0o022) && (directory ? stat.isDirectory() : stat.isFile()));
}

async function exists(path) {
  try {
    await lstat(path); // dangling symlinks are occupied too
    return true;
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return false;
  }
}

async function registered(database, key) {
  try {
    await run("/usr/bin/getent", [database, String(key)], options);
    return true;
  } catch (error) {
    if (error.code !== 2 || error.stderr || error.stdout) throw error;
    return false;
  }
}

async function create({ login, uid, home, keyPath, publicKey }) {
  // Reserve exclusively; root retains the home until all descendants are ready.
  await mkdir(home, { mode: 0o700 });
  await run(
    "/usr/sbin/useradd",
    ["-M", "-U", "-u", String(uid), "-d", home, "-s", "/bin/sh", "-p", "!", login],
    options,
  );
  const id = async (flag) => (await run("/usr/bin/id", [flag, login], options)).stdout.trim();
  const gid = Number(await id("-g"));
  requireSafe(
    (await id("-u")) === String(uid) &&
      Number.isSafeInteger(gid) &&
      gid >= 1000 &&
      gid < 60000 &&
      (await id("-G")) === String(gid),
  );

  const files = `${home}/pibar-files`;
  const pi = `${home}/.pi`;
  const agent = `${pi}/agent`;
  const settings = `${agent}/settings.json`;
  for (const dir of [files, pi, agent]) await mkdir(dir, { mode: 0o700 });
  await writeFile(settings, "{}\n", { flag: "wx", mode: 0o600 });
  for (const path of [settings, agent, pi, files, home]) await chown(path, uid, gid);

  // Publish last, outside the user's control. sshd reads this as the target UID.
  await writeFile(keyPath, `restrict,command="${worker}" ${publicKey}\n`, { flag: "wx", mode: 0o600 });
  await chmod(keyPath, 0o644);
}

async function readRequest() {
  const chunks = [];
  let size = 0;
  for await (const chunk of process.stdin.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    requireSafe(size <= 4096);
    chunks.push(chunk);
    if (chunk.includes(10)) break; // Framed gateway request; leave the socket open for the response.
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

async function main() {
  requireSafe(process.platform === "linux" && process.getuid() === 0 && process.argv.length === 2);
  process.umask(0o077);
  const request = await readRequest();
  for (const path of ["/", "/etc", config, keys, "/home", "/usr", "/usr/local", "/usr/local/libexec"]) {
    checkRootFile(await lstat(path), true);
  }
  const executable = await lstat(worker);
  checkRootFile(executable);
  requireSafe(executable.mode & 0o001);
  const allow = `${config}/allow.json`;
  checkRootFile(await lstat(allow));
  const target = authorize(request, JSON.parse(await readFile(allow, "utf8")));
  const { login, uid, home, keyPath, action, fingerprint } = target;
  console.error(`pibar-provision ${action} ${login} uid=${uid} SHA256:${fingerprint} requested`);
  const plan = makePlan(target, {
    login: await registered("passwd", login),
    uid: await registered("passwd", uid),
    group: await registered("group", login),
    home: await exists(home),
    key: await exists(keyPath),
  });
  if (action === "apply") await create(target);
  console.error(`pibar-provision ${action} ${login} uid=${uid} completed`);
  process.stdout.write(JSON.stringify({ plan }) + "\n", () => process.exit(0));
}

if (import.meta.main) {
  main().catch(() => {
    console.error("pibar-provision refused or failed; check host state before retrying");
    process.exitCode = 1;
  });
}
