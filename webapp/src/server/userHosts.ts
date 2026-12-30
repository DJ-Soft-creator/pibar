import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { isIP } from "node:net";
import { join } from "node:path";
import type { DelegatedRuntime, FileAction, FileResult, HostTurn, Profile } from "./delegationTypes.js";
import type { HostRequest } from "./roomTypes.js";
import { isRecord } from "./validation.js";

export function userHostId(requestId: string) {
  return `user-${requestId}`;
}

export function validLogin(v: unknown): v is string {
  return typeof v === "string" && /^[a-z_][a-z0-9_-]{0,31}$/.test(v) && v !== "root";
}

export function validHostKey(v: unknown): v is string {
  return (
    typeof v === "string" &&
    /^ssh-ed25519 [A-Za-z0-9+/]{68}(?: [^\r\n\0]*)?$/.test(v.trim()) &&
    Buffer.from(v.trim().split(" ")[1]!, "base64").length === 32
  );
}

export function validSecret(authType: unknown, secret: unknown): boolean {
  if (typeof secret !== "string" || !secret || secret.length > 8192) return false;
  if (authType === "password") return secret.length <= 256 && !/[\r\n\0]/.test(secret);
  if (authType === "key")
    return /^-----BEGIN (OPENSSH|RSA|EC|DSA) PRIVATE KEY-----[\s\S]+-----END (OPENSSH|RSA|EC|DSA) PRIVATE KEY-----$/.test(
      secret.trim(),
    );
  return false;
}

function fingerprintOf(id: string, name: string, address: string, port: number, login: string, authType: string, uid: number | null, hostKey: string | undefined) {
  return createHash("sha256").update(JSON.stringify([id, name, address, port, login, authType, uid, hostKey ?? null])).digest("hex");
}

export function userHostFingerprint(r: HostRequest) {
  return fingerprintOf(userHostId(r.id), r.name, r.address, r.port, r.login, r.authType, r.uid ?? null, r.hostKey);
}

interface StoredProfile {
  name: string;
  address: string;
  port: number;
  login: string;
  uid: number;
  authType: "password" | "key";
  hostKey?: string;
}

/** Write (or refresh the credential file of) a user-host profile under <dataDir>/user-hosts/<id>/. Mode 0600. */
export function materializeUserHost(dataDir: string, r: HostRequest, secret: string) {
  const dir = join(dataDir, "user-hosts", r.id);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
  const profile: StoredProfile = {
    name: r.name,
    address: r.address,
    port: r.port,
    login: r.login,
    uid: r.uid ?? 0,
    authType: r.authType,
    ...(r.hostKey ? { hostKey: r.hostKey } : {}),
  };
  writeFileSync(join(dir, "profile.json"), JSON.stringify(profile), { mode: 0o600, flag: "w" });
  if (r.authType === "key") {
    writeFileSync(join(dir, "id_ed25519"), secret.endsWith("\n") ? secret : secret + "\n", { mode: 0o600, flag: "w" });
    rmSync(join(dir, "secret.txt"), { force: true });
  } else {
    writeFileSync(join(dir, "secret.txt"), secret, { mode: 0o600, flag: "w" });
    rmSync(join(dir, "id_ed25519"), { force: true });
  }
  if (r.hostKey) writeFileSync(join(dir, "known_hosts"), r.hostKey.trim() + "\n", { mode: 0o600, flag: "w" });
  else rmSync(join(dir, "known_hosts"), { force: true });
}

function loadStored(dir: string): { profile: Profile; stored: StoredProfile; dir: string } | null {
  try {
    const file = join(dir, "profile.json");
    const s = lstatSync(file);
    if (!s.isFile() || s.nlink !== 1 || (s.mode & 0o077) !== 0) return null;
    const stored = JSON.parse(readFileSync(file, "utf8")) as unknown;
    if (!isRecord(stored)) return null;
    const { name, address, port, login, uid, authType, hostKey } = stored as Record<string, unknown>;
    if (
      Object.keys(stored).length !== (hostKey === undefined ? 6 : 7) ||
      typeof name !== "string" ||
      !name.trim() ||
      typeof address !== "string" ||
      (isIP(address) === 0 && !/^[a-z0-9.-]+$/i.test(address)) ||
      !Number.isInteger(port) ||
      (port as number) < 1 ||
      (port as number) > 65535 ||
      !validLogin(login) ||
      !Number.isInteger(uid) ||
      (uid as number) < 0 ||
      (uid as number) >= 60000 ||
      (authType !== "password" && authType !== "key") ||
      (hostKey !== undefined && !validHostKey(hostKey))
    )
      return null;
    const id = `user-${dir.split("/").at(-1)}`;
    return {
      profile: {
        id,
        name: name as string,
        address: address as string,
        port: port as number,
        login: login as string,
        uid: uid as number,
        fingerprint: fingerprintOf(id, name as string, address as string, port as number, login as string, authType as "password" | "key", (uid as number) || null, hostKey as string | undefined),
        provision: false,
      },
      stored: stored as unknown as StoredProfile,
      dir,
    };
  } catch {
    return null;
  }
}

function check(ok: unknown): asserts ok {
  if (!ok) throw Error("User host unavailable");
}

function sshRun(args: string[], input: string, env: NodeJS.ProcessEnv, timeout = 60000): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      "ssh",
      args,
      { env, timeout, maxBuffer: 16 * 1024 * 1024, killSignal: "SIGKILL" },
      (err, stdout) => (err ? reject(Error("User host SSH failed")) : resolve(stdout)),
    );
    child.stdin?.on("error", () => child.kill("SIGKILL")).end(input);
  });
}

/**
 * Runtime for hosts whose login and credential were supplied by the requesting user.
 * The admin only approves; the server keeps the secret (0600) and uses it via SSH.
 * Pi turns/files go to the same forced-command host worker as delegated logins
 * (uid is probed once with `id -u` when not supplied, then cached in profile.json).
 */
export function userHostRuntime(dataDir: string): DelegatedRuntime {
  const root = join(dataDir, "user-hosts");
  const all = () => {
    try {
      if (!existsSync(root) || !lstatSync(root).isDirectory()) return [];
      return readdirSync(root).flatMap((name) => {
        const loaded = loadStored(join(root, name));
        return loaded ? [loaded] : [];
      });
    } catch {
      return [];
    }
  };
  async function baseArgs(
    loaded: { profile: Profile; stored: StoredProfile; dir: string },
    signal: AbortSignal,
    command?: string,
  ) {
    check(!signal.aborted);
    const { profile, stored, dir } = loaded;
    const common = [
      "-F",
      "/dev/null",
      "-T",
      "-S",
      "none",
      "-a",
      "-x",
      ...[
        "BatchMode=no",
        "ControlMaster=no",
        "IdentityAgent=none",
        "IdentitiesOnly=yes",
        "IdentityFile=none",
        "CertificateFile=none",
        "PreferredAuthentications=publickey,password",
        "ClearAllForwardings=yes",
        "StrictHostKeyChecking=" + (stored.hostKey ? "yes" : "accept-new"),
        "GlobalKnownHostsFile=/dev/null",
        ...(stored.hostKey ? [`UserKnownHostsFile=${dir}/known_hosts`] : []),
        "HostKeyAlgorithms=ssh-ed25519",
        "UpdateHostKeys=no",
        "CheckHostIP=no",
        "ConnectTimeout=10",
      ].flatMap((o) => ["-o", o]),
      "-p",
      String(profile.port),
      "-l",
      profile.login,
    ];
    let env: NodeJS.ProcessEnv = { PATH: process.env.PATH ?? "/usr/bin:/bin" };
    let cleanup: () => void = () => {};
    if (stored.authType === "key") {
      common.push("-i", join(dir, "id_ed25519"), "-o", "PreferredAuthentications=publickey");
    } else {
      const secret = readFileSync(join(dir, "secret.txt"), "utf8");
      const tmp = mkdtempSync(join(dataDir, ".askpass-"));
      const script = join(tmp, "askpass.sh");
      writeFileSync(script, `#!/bin/sh\nprintf '%s' '${secret.replace(/'/g, "'\\''")}'\n`, { mode: 0o700 });
      env = { ...env, DISPLAY: ":0", SSH_ASKPASS: script, SSH_ASKPASS_REQUIRE: "force" };
      cleanup = () => rmSync(tmp, { recursive: true, force: true });
    }
    return { args: [...common, profile.address, ...(command ? [command] : [])], env, cleanup };
  }
  async function run(
    p: Profile,
    signal: AbortSignal,
    action: "test" | "answer" | "files",
    payload: Record<string, unknown> = {},
  ) {
    const loaded = all().find((x) => x.profile.id === p.id && x.profile.fingerprint === p.fingerprint);
    check(loaded);
    const { stored } = loaded!;
    const { args, env, cleanup } = await baseArgs(loaded!, signal, "/usr/local/libexec/pibar-host");
    try {
      if (stored.uid === 0) throw Error("User host UID unknown – run a connection test first");
      const input = JSON.stringify({ login: stored.login, uid: stored.uid, action, ...payload });
      const out = await sshRun(args, input, env, action === "answer" ? 300000 : 60000);
      const result = JSON.parse(out) as Record<string, unknown>;
      check(result && typeof result === "object" && !Array.isArray(result));
      return result;
    } finally {
      cleanup();
    }
  }
  return {
    profiles: () => all().map((x) => x.profile),
    async test(p, signal) {
      const loaded = all().find((x) => x.profile.id === p.id && x.profile.fingerprint === p.fingerprint);
      check(loaded);
      if (loaded!.stored.uid !== 0) {
        check((await run(p, signal, "test")).ok === true);
        return;
      }
      // First contact: probe the UID with a plain command, cache it, then verify via the worker.
      const { args, env, cleanup } = await baseArgs(loaded!, signal, "id -u");
      try {
        const out = await sshRun(args, "", env);
        const uid = Number(out.trim());
        check(Number.isInteger(uid) && uid >= 501 && uid < 60000);
        const file = join(loaded!.dir, "profile.json");
        const stored = { ...loaded!.stored, uid };
        writeFileSync(file, JSON.stringify(stored), { mode: 0o600, flag: "w" });
        loaded!.stored.uid = uid;
        loaded!.profile = {
          ...loaded!.profile,
          uid,
          fingerprint: fingerprintOf(
            loaded!.profile.id,
            stored.name,
            stored.address,
            stored.port,
            stored.login,
            stored.authType,
            uid,
            stored.hostKey,
          ),
        };
        check((await run(loaded!.profile, signal, "test")).ok === true);
      } finally {
        cleanup();
      }
    },
    async provision() {
      throw Error("User-supplied hosts do not provision accounts");
    },
    async answer(p, turn, signal) {
      const { answer } = await run(p, signal, "answer", { turn });
      check(typeof answer === "string" && answer.trim() && answer.length <= 64000);
      return answer;
    },
    async files(p, action, signal, grantId): Promise<FileResult> {
      check(/^[a-f0-9-]{36}$/.test(grantId));
      const result = await run(p, signal, "files", { file: action, grantId });
      if (action.action === "list") {
        check(Array.isArray(result.files));
        return { files: result.files as FileResult["files"] };
      }
      if (action.action === "download") {
        check(typeof result.data === "string");
        return { data: result.data };
      }
      check(result.ok === true);
      return { ok: true };
    },
  };
}
