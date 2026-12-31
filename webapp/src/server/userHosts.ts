import { execFile, spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { nativePiCommand, nativePiProbe, verifyPiProcess } from "./nativeSsh.js";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { DelegatedRuntime, FileResult, Profile } from "./delegationTypes.js";
import type { HostRequests } from "./hostRequests.js";
import type { HostRequest } from "./roomTypes.js";
import { isRecord } from "./validation.js";

export function validLogin(v: unknown): v is string {
  return (
    typeof v === "string" &&
    /^[a-z_][a-z0-9_-]{0,31}$/.test(v) &&
    !/^(root|nobody|daemon|www-data|service|pibar(?:[-_](?:web|webapp|service|provision))?)$/.test(v)
  );
}

const prefix = Buffer.from("0000000b7373682d6564323535313900000020", "hex");
export function hostPin(v: unknown): string | undefined {
  if (typeof v !== "string") return;
  const blob = /^ssh-ed25519 ([A-Za-z0-9+/]{68})(?: [^\r\n\0]*)?$/.exec(v)?.[1];
  if (blob && Buffer.from(blob, "base64").subarray(0, prefix.length).equals(prefix)) return `ssh-ed25519 ${blob}`;
}

export function validSecret(type: unknown, secret: unknown): secret is string {
  if (typeof secret !== "string" || !secret || secret.length > 16384) return false;
  if (type === "password") return secret.length <= 256 && !/[\r\n\0]/.test(secret);
  return (
    type === "key" &&
    /^-----BEGIN (OPENSSH|RSA|EC) PRIVATE KEY-----\r?\n[A-Za-z0-9+/=\r\n]+\r?\n-----END \1 PRIVATE KEY-----$/.test(
      secret.trim(),
    )
  );
}

export function userProfile(r: HostRequest): Profile | undefined {
  const { address, port, login, uid, hostKey } = r;
  if (!login || uid === undefined || !hostKey) return;
  return {
    id: `user-${r.id}`,
    name: r.name,
    address,
    port,
    login,
    uid,
    provision: false,
    fingerprint: createHash("sha256")
      .update(JSON.stringify([r.id, r.userId, address, port, login, uid, hostKey]))
      .digest("hex"),
    subject: createHash("sha256")
      .update(hostKey.slice("ssh-ed25519 ".length) + ":" + uid)
      .digest("hex"),
  };
}

function check(ok: unknown): asserts ok {
  if (!ok) throw Error("Personal host unavailable");
}

export function userHostRuntime(requests: HostRequests, path = process.env.PATH ?? "/usr/bin:/bin") {
  function connection(r: HostRequest, command: (p: Profile) => string) {
    const p = userProfile(r);
    check(p && r.authType);
    const secret = requests.secretFor(r);
    check(secret);
    const dir = mkdtempSync("/tmp/pibar-ssh-");
    const dispose = () => rmSync(dir, { recursive: true, force: true });
    try {
      const target = p.port === 22 ? p.address : `[${p.address}]:${p.port}`;
      writeFileSync(join(dir, "known_hosts"), `${target} ${r.hostKey}\n`, { mode: 0o600 });
      const key = r.authType === "key";
      const credential = join(dir, "credential");
      writeFileSync(credential, key ? secret.trim().replace(/\r\n/g, "\n") + "\n" : secret, { mode: 0o600 });
      const env: NodeJS.ProcessEnv = { PATH: path };
      if (!key) {
        const script = join(dir, "askpass");
        writeFileSync(script, '#!/bin/sh\nexec /bin/cat "${0%/*}/credential"\n', { mode: 0o700 });
        Object.assign(env, { SSH_ASKPASS: script, SSH_ASKPASS_REQUIRE: "force", DISPLAY: ":0" });
      }
      const args = [
        "-F",
        "/dev/null",
        "-T",
        "-S",
        "none",
        "-a",
        "-x",
        ...[
          `BatchMode=${key ? "yes" : "no"}`,
          "ControlMaster=no",
          "IdentityAgent=none",
          "IdentitiesOnly=yes",
          "IdentityFile=none",
          "CertificateFile=none",
          `PreferredAuthentications=${key ? "publickey" : "password"}`,
          `PubkeyAuthentication=${key ? "yes" : "no"}`,
          `PasswordAuthentication=${key ? "no" : "yes"}`,
          "KbdInteractiveAuthentication=no",
          "NumberOfPasswordPrompts=1",
          "ClearAllForwardings=yes",
          "StrictHostKeyChecking=yes",
          "GlobalKnownHostsFile=/dev/null",
          `UserKnownHostsFile=${dir}/known_hosts`,
          "HostKeyAlgorithms=ssh-ed25519",
          "UpdateHostKeys=no",
          "CheckHostIP=no",
          "ConnectTimeout=10",
          "ServerAliveInterval=30",
          "PermitLocalCommand=no",
        ].flatMap((o) => ["-o", o]),
        ...(key ? ["-i", credential] : []),
        "-p",
        String(p.port),
        "-l",
        p.login,
        "--",
        p.address,
        command(p),
      ];
      return { p, args, env, dispose };
    } catch (e) {
      dispose();
      throw e;
    }
  }
  function nativeChild(r: HostRequest, script: string, signal?: AbortSignal): ChildProcessWithoutNullStreams {
    check(!signal?.aborted && r.uid !== undefined && r.uid >= 1000);
    const { args, env, dispose } = connection(r, (p) => nativePiCommand(p.login, p.uid, script));
    try {
      const child = spawn("ssh", args, { env, signal, stdio: ["pipe", "pipe", "pipe"] });
      child.once("close", dispose);
      return child;
    } catch (e) {
      dispose();
      throw e;
    }
  }
  async function run(r: HostRequest, signal: AbortSignal, action: "test" | "answer" | "files", payload = {}) {
    check(!signal.aborted);
    const { p, args, env, dispose } = connection(r, () => "/usr/local/libexec/pibar-host");
    try {
      const input = JSON.stringify({ login: p.login, uid: p.uid, action, ...payload });
      const out = await new Promise<string>((resolve, reject) => {
        const fail = () => reject(Error("Personal host SSH failed"));
        const child = execFile(
          "ssh",
          args,
          {
            env,
            signal,
            timeout: action === "answer" ? 120000 : 15000,
            maxBuffer: 4 * 1024 ** 2,
            killSignal: "SIGKILL",
          },
          (err, stdout) => (err ? fail() : resolve(stdout)),
        );
        child.stdin
          ?.on("error", () => {
            child.kill("SIGKILL");
            fail();
          })
          .end(input);
      });
      check(!signal.aborted);
      const result: unknown = JSON.parse(out);
      check(isRecord(result));
      return result;
    } finally {
      dispose();
    }
  }
  function resolve(p: Profile) {
    const r = requests.byId(p.id.slice(5));
    check(r?.status === "approved" && userProfile(r)?.fingerprint === p.fingerprint);
    return r;
  }
  async function verify(r: HostRequest, signal: AbortSignal) {
    check((await run(r, signal, "test")).ok === true);
  }
  return {
    verify,
    verifyNative: (r: HostRequest, signal: AbortSignal) => verifyPiProcess(nativeChild(r, nativePiProbe, signal), signal),
    spawnNative(r: HostRequest, script: string) {
      check(r.native && r.status === "approved" && requests.byId(r.id) === r);
      return nativeChild(r, script);
    },
    profiles: () => [], // User profiles resolve only through their owner request, never via administrative assignment.
    test: (p, signal) => verify(resolve(p), signal),
    async provision() {
      throw Error("Personal host provisioning is disabled");
    },
    async answer(p, turn, signal) {
      const { answer } = await run(resolve(p), signal, "answer", { turn });
      check(typeof answer === "string" && answer.trim() && answer.length <= 64000);
      return answer;
    },
    async files(p, file, signal, grantId): Promise<FileResult> {
      const { files, data, ok } = await run(resolve(p), signal, "files", { file, grantId });
      if (file.action === "list") {
        check(Array.isArray(files) && files.length <= 256);
        return {
          files: files.map((item: unknown) => {
            check(isRecord(item));
            const { name, size } = item;
            check(
              typeof name === "string" &&
                name.length > 0 &&
                name.length <= 150 &&
                !/[\p{C}<>:"/\\|?*]/u.test(name) &&
                !name.startsWith(".") &&
                typeof size === "number" &&
                Number.isSafeInteger(size) &&
                size >= 0 &&
                size <= 2097152,
            );
            return { name, size };
          }),
        };
      }
      if (file.action === "download") {
        check(
          typeof data === "string" &&
            data.length <= 2796204 &&
            Buffer.from(data, "base64").toString("base64") === data &&
            Buffer.byteLength(data, "base64") <= 2097152,
        );
        return { data };
      }
      check(ok === true);
      return { ok };
    },
  } satisfies DelegatedRuntime & {
    verify(r: HostRequest, signal: AbortSignal): Promise<void>;
    verifyNative(r: HostRequest, signal: AbortSignal): Promise<void>;
    spawnNative(r: HostRequest, script: string): ChildProcessWithoutNullStreams;
  };
}
