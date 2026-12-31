import { execFile, spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { PATH_PREAMBLE, sq } from "./host/hostexec.js";
import { createHash } from "node:crypto";
import { lstatSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { isIP } from "node:net";
import { join } from "node:path";
import type { DelegatedRuntime, FileAction, FileResult, HostTurn, Profile } from "./delegationTypes.js";

const limit = 16 * 1024 * 1024;
function check(ok: unknown): asserts ok {
  if (!ok) throw Error("Delegated SSH unavailable");
}
function directory(path: string) {
  const s = lstatSync(path);
  check(s.isDirectory() && !(s.mode & 0o022) && (s.uid === 0 || s.uid === process.getuid?.()));
  return readdirSync(path);
}
function read(path: string, privateKey = false) {
  const s = lstatSync(path);
  check(
    s.isFile() &&
      s.nlink === 1 &&
      s.size <= 16384 &&
      !(s.mode & (privateKey ? 0o077 : 0o022)) &&
      (s.uid === 0 || s.uid === process.getuid?.()),
  );
  return readFileSync(path, "utf8");
}

// Compare public blobs, not filenames, comments or private-key serialization.
const prefix = Buffer.from("0000000b7373682d6564323535313900000020", "hex");
function publicBlob(line: string) {
  const blob = /^ssh-ed25519 ([A-Za-z0-9+/]{68})(?: [^\r\n\0]*)?$/.exec(line)?.[1];
  check(blob && Buffer.from(blob, "base64").subarray(0, prefix.length).equals(prefix));
  return blob;
}
// openssh-key-v1 header: no cipher, no KDF, one 51-byte Ed25519 public key.
const header = Buffer.from("openssh-key-v1\0\0\0\0\x04none\0\0\0\x04none\0\0\0\0\0\0\0\x01\0\0\0\x33", "binary");
function identity(pem: string) {
  const body = /^-----BEGIN OPENSSH PRIVATE KEY-----\n([a-zA-Z0-9+/=\n]+)\n-----END OPENSSH PRIVATE KEY-----\n$/.exec(
    pem,
  )?.[1];
  check(body);
  const bytes = Buffer.from(body, "base64");
  check(bytes.subarray(0, header.length).equals(header) && bytes.length > header.length + 51);
  return publicBlob(`ssh-ed25519 ${bytes.subarray(header.length, header.length + 51).toString("base64")}`);
}
function host(address: string) {
  return (
    (isIP(address) && !address.includes("%")) ||
    (address.length <= 253 &&
      !/^[\d.]+$/.test(address) &&
      address.split(".").every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label)))
  );
}
function load(root: string, id: string, service?: string) {
  check(/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(id));
  const dir = join(root, id);
  const entries = directory(dir);
  const raw = read(join(dir, "profile.json"));
  const fields = JSON.parse(raw);
  const { name, address, port, login, uid, provision, native } = fields;
  check(
    Object.keys(fields).length === (native === undefined ? 6 : 7) &&
      (native === undefined || (native === true && provision === false && uid >= 1000)) &&
      typeof name === "string" &&
      name.trim() &&
      name.length <= 100 &&
      !/[\x00-\x1f\x7f]/.test(name) &&
      typeof address === "string" &&
      host(address) &&
      Number.isInteger(port) &&
      port >= 1 &&
      port <= 65535 &&
      typeof login === "string" &&
      /^[a-z][a-z0-9_-]{0,31}$/.test(login) &&
      login !== service &&
      !/^(root|nobody|daemon|www-data|service|pibar(?:[-_](?:web|webapp|service|provision))?)$/.test(login) &&
      Number.isInteger(uid) &&
      uid >= (provision ? 1000 : 501) &&
      uid < 60000 &&
      typeof provision === "boolean",
  );
  const key = read(join(dir, "id_ed25519"), true);
  const pub = read(join(dir, "id_ed25519.pub"));
  const known = read(join(dir, "known_hosts"));
  const target = port === 22 ? address : `[${address}]:${port}`;
  check(known.startsWith(target + " "));
  const pin = publicBlob(known.slice(target.length + 1).trimEnd());
  const keys = [identity(key)];
  check(keys[0] === publicBlob(pub.trimEnd()));
  const provisionKey = provision ? read(join(dir, "provision_key"), true) : null;
  if (provisionKey !== null) {
    keys.push(identity(provisionKey));
    if (entries.includes("provision_key.pub"))
      check(keys[1] === publicBlob(read(join(dir, "provision_key.pub")).trimEnd()));
  }
  check(
    !keys.includes(pin) &&
      !entries.some((file) => file.endsWith("-cert.pub") || (!provision && file.startsWith("provision_key"))),
  );
  const fingerprint = createHash("sha256")
    .update(JSON.stringify([id, raw, key, pub, known, provisionKey]))
    .digest("hex");
  const profile: Profile = {
    subject: createHash("sha256")
      .update(pin + ":" + uid)
      .digest("hex"),
    id,
    name,
    address,
    port,
    login,
    uid,
    provision,
    ...(native === true ? { native: true as const } : {}),
    fingerprint,
  };
  return { profile, dir, keys, pin, publicKey: `ssh-ed25519 ${keys[0]}` };
}

function cleanTurn(t: HostTurn): HostTurn {
  const { roomId, modelId, prompt, speaker, instructions, history, tools } = t;
  check(
    Array.isArray(history) &&
      Array.isArray(tools) &&
      [roomId, modelId, prompt, ...tools].every((v) => typeof v === "string") &&
      [speaker, instructions].every((v) => v === undefined || typeof v === "string"),
  );
  return {
    roomId,
    modelId,
    prompt,
    speaker,
    instructions,
    history: history.map(({ role, text }) => {
      check((role === "assistant" || role === "user") && typeof text === "string");
      return { role, text };
    }),
    tools: [...tools],
  };
}
function cleanFile(f: FileAction): FileAction {
  const { action } = f;
  if (action === "list") return { action };
  const { name } = f;
  check(typeof name === "string" && name && name !== "." && name !== ".." && !/[\\/\x00-\x1f]/.test(name));
  if (action === "upload") {
    check(typeof f.data === "string");
    return { action, name, data: f.data };
  }
  check(action === "download" || action === "delete");
  return { action, name };
}

export function delegatedSsh(env: NodeJS.ProcessEnv): DelegatedRuntime & {
  spawnNative(p: Profile, script: string, signal?: AbortSignal): ChildProcessWithoutNullStreams;
} {
  const root = env.PIBAR_DELEGATED_DIR;
  function profiles() {
    try {
      if (!root || !/^\/[A-Za-z0-9_.\/-]+$/.test(root) || realpathSync(root) !== root) return [];
      const ids = directory(root);
      check(ids.length <= 256);
      const rows = ids.map((id) => load(root, id, env.USER));
      const seen = new Set(rows.map((r) => r.pin));
      for (const { keys, pin, profile } of rows) {
        for (const key of [...keys, `${pin}:${profile.login}`, `${pin}:${profile.uid}`]) {
          check(!seen.has(key));
          seen.add(key);
        }
      }
      return rows;
    } catch {
      return [];
    }
  }
  function sshArgs(row: ReturnType<typeof load>, admin: boolean, command: string) {
    const { dir, profile: { login, address, port } } = row;
    return [
      "-F", "/dev/null", "-T", "-S", "none", "-a", "-x",
      ...[
        "BatchMode=yes", "ControlMaster=no", "IdentityAgent=none", "IdentitiesOnly=yes",
        "IdentityFile=none", "CertificateFile=none", "PreferredAuthentications=publickey",
        "ClearAllForwardings=yes", "StrictHostKeyChecking=yes", "GlobalKnownHostsFile=/dev/null",
        `UserKnownHostsFile=${dir}/known_hosts`, "HostKeyAlgorithms=ssh-ed25519", "UpdateHostKeys=no",
        "CheckHostIP=no", "ConnectTimeout=10", "ServerAliveInterval=30", "PermitLocalCommand=no",
      ].flatMap((o) => ["-o", o]),
      "-i", join(dir, admin ? "provision_key" : "id_ed25519"),
      "-p", String(port), "-l", admin ? "pibar_provision" : login, "--", address, command,
    ];
  }
  const sshEnv = { PATH: env.PATH ?? "/usr/bin:/bin" };
  function find(p: Profile) {
    return profiles().find(({ profile: q }) => q.id === p.id && q.fingerprint === p.fingerprint);
  }
  function spawnNative(p: Profile, script: string, signal?: AbortSignal): ChildProcessWithoutNullStreams {
    const row = find(p);
    check(row?.profile.native && !signal?.aborted);
    const identity = `[ "$(/usr/bin/id -u)" = ${row.profile.uid} ] && [ "$(/usr/bin/id -un)" = ${sq(row.profile.login)} ] || exit 77; `;
    const command = `bash -lc ${sq(identity + PATH_PREAMBLE + script)}`;
    return spawn("ssh", sshArgs(row, false, command), { env: sshEnv, signal, stdio: ["pipe", "pipe", "pipe"] });
  }
  async function run(
    p: Profile,
    signal: AbortSignal,
    action: "test" | "answer" | "files" | "plan" | "apply",
    payload = {},
  ) {
    const row = find(p);
    check(row && !row.profile.native && !signal.aborted);
    const { profile: { login, uid, provision } } = row;
    const admin = action === "plan" || action === "apply";
    check(!admin || provision);
    const input = JSON.stringify({ login, uid, action, ...(admin ? { publicKey: row.publicKey } : payload) });
    check(Buffer.byteLength(input) <= limit);
    const args = sshArgs(row, admin, admin ? "/usr/local/libexec/pibar-provision" : "/usr/local/libexec/pibar-host");
    const out = await new Promise<string>((resolve, reject) => {
      const fail = () => reject(Error("Delegated SSH failed"));
      const child = execFile(
        "ssh",
        args,
        {
          env: sshEnv,
          timeout: action === "answer" ? 300000 : 60000,
          maxBuffer: limit,
          signal,
          killSignal: "SIGKILL",
        },
        (err, stdout) => (err ? fail() : resolve(stdout)),
      );
      child
        .stdin!.on("error", () => {
          child.kill("SIGKILL");
          fail();
        })
        .end(input);
    });
    check(!signal.aborted);
    try {
      const result = JSON.parse(out);
      check(result && typeof result === "object" && !Array.isArray(result));
      return result as Record<string, unknown>;
    } catch {
      throw Error("Invalid delegated SSH response");
    }
  }
  return {
    profiles: () => profiles().map((r) => r.profile),
    spawnNative,
    async test(p: Profile, s: AbortSignal) {
      if (!p.native) return check((await run(p, s, "test")).ok === true);
      // A forced worker must not be mistaken for a native login, even if it exits successfully.
      await new Promise<void>((resolve, reject) => {
        const child = spawnNative(p, "command -v pi >/dev/null && printf pibar-native-ok", s);
        let output = "";
        const timer = setTimeout(() => child.kill("SIGKILL"), 15000);
        child.stdin.end();
        child.stderr.resume();
        child.stdout.setEncoding("utf8").on("data", (part: string) => {
          output += part;
          if (output.length > 1024) child.kill("SIGKILL");
        });
        child.on("error", reject);
        child.on("close", (code) => {
          clearTimeout(timer);
          if (code === 0 && output === "pibar-native-ok" && !s.aborted) resolve();
          else reject(Error("Native Pi login unavailable"));
        });
      });
    },
    async provision(p, apply, s) {
      const { plan } = await run(p, s, apply ? "apply" : "plan");
      check(typeof plan === "string");
      return plan;
    },
    async answer(p, t, s) {
      const { answer } = await run(p, s, "answer", { turn: cleanTurn(t) });
      check(typeof answer === "string" && answer.trim() && answer.length <= 64000);
      return answer;
    },
    async files(p, f, s, grantId): Promise<FileResult> {
      check(/^[a-f0-9-]{36}$/.test(grantId));
      const { files, data, ok } = await run(p, s, "files", { file: cleanFile(f), grantId });
      if (f.action === "list") {
        check(Array.isArray(files) && files.length <= 256);
        return {
          files: files.map((item) => {
            check(
              item &&
                typeof item.name === "string" &&
                item.name.length > 0 &&
                item.name.length <= 150 &&
                !/[\p{C}<>:"/\\|?*]/u.test(item.name) &&
                !item.name.startsWith(".") &&
                Number.isSafeInteger(item.size) &&
                item.size >= 0 &&
                item.size <= 2097152,
            );
            return { name: item.name, size: item.size };
          }),
        };
      }
      if (f.action === "download") {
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
  };
}
