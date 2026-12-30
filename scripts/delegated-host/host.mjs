#!/usr/bin/node
// Forced command. No user arguments, shell, inherited SDK environment or privileged mode.
import { execFile } from "node:child_process";
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  opendirSync,
  openSync,
  readFileSync,
  readSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { userInfo } from "node:os";
import { isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";

function check(ok) {
  if (!ok) throw Error();
}
const text = (x, max) => typeof x === "string" && x.length <= max;

export function verifyIdentity({ login, uid }, account, real, platform) {
  const min = platform === "darwin" ? 501 : platform === "linux" ? 1000 : Infinity;
  check(
    Number.isSafeInteger(uid) &&
      uid >= min &&
      uid === real &&
      account.uid === uid &&
      account.username === login &&
      login !== "root" &&
      isAbsolute(account.homedir) &&
      account.homedir !== "/",
  );
  return account.homedir;
}

function privateDir(parent, name, uid) {
  const path = join(parent, name);
  try {
    mkdirSync(path, { mode: 0o700 });
  } catch (e) {
    if (e.code !== "EEXIST") throw e;
  }
  const s = lstatSync(path);
  check(s.isDirectory() && s.uid === uid && !(s.mode & 0o077));
  return path;
}

const limit = 2 * 1024 ** 2;
function valid(name) {
  return (
    text(name, 150) &&
    Buffer.byteLength(name) <= 150 &&
    name.length &&
    name === name.trim() &&
    !name.startsWith(".") &&
    !name.endsWith(".") &&
    !/[\p{C}\p{Zl}\p{Zp}<>:"/\\|?*]/u.test(name)
  );
}
function regular(s, uid) {
  return s?.isFile() && s.uid === uid && s.nlink === 1 && !(s.mode & 0o077) && s.size <= limit;
}

export function files(home, uid, { action, name, data }, grantId) {
  check(typeof grantId === "string" && /^[a-f0-9-]{36}$/.test(grantId));
  const dir = privateDir(privateDir(home, "pibar-files", uid), grantId, uid);
  if (action === "list" || action === "upload") {
    const entries = opendirSync(dir);
    const files = [];
    try {
      for (let i = 0; i < 256; i++) {
        const entry = entries.readSync();
        if (!entry) break;
        check(action === "list" || i < 255);
        if (!valid(entry.name)) continue;
        const s = lstatSync(join(dir, entry.name), { throwIfNoEntry: false });
        if (regular(s, uid)) files.push({ name: entry.name, size: s.size });
      }
    } finally {
      entries.closeSync();
    }
    if (action === "list") return { files };
  }
  check(valid(name));
  const path = join(dir, name);
  if (action === "upload") {
    check(text(data, Math.ceil(limit / 3) * 4));
    const bytes = Buffer.from(data, "base64");
    check(bytes.length <= limit && bytes.toString("base64") === data);
    writeFileSync(path, bytes, { flag: "wx", mode: 0o600 });
    return { ok: true };
  }
  check(regular(lstatSync(path), uid));
  if (action === "delete") {
    unlinkSync(path);
    return { ok: true };
  }
  check(action === "download");
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const s = fstatSync(fd);
    check(regular(s, uid));
    const bytes = Buffer.alloc(s.size);
    let offset = 0;
    while (offset < s.size) {
      const count = readSync(fd, bytes, offset, s.size - offset, null);
      check(count);
      offset += count;
    }
    return { data: bytes.toString("base64") };
  } finally {
    closeSync(fd);
  }
}

export function parseTurn({ roomId, modelId, prompt, speaker, instructions, tools, history }, { sdk, baseUrl, dev }) {
  const url = new URL(baseUrl);
  check(
    isAbsolute(sdk) && /^https?:$/.test(url.protocol) && !url.username && !url.password && !url.search && !url.hash,
  );
  check(text(dev, 100) && /^[\w.:-]+$/.test(dev) && (modelId === "code-vt" || modelId === dev));
  check(text(roomId, 36) && /^[a-f0-9-]{36}$/.test(roomId) && text(prompt, 48005));
  check(
    [undefined, "pi", "coach", "experte"].includes(speaker) && (instructions === undefined || text(instructions, 4000)),
  );
  check(Array.isArray(tools) && tools.length <= 1 && tools.every((t) => t === "clock"));
  check(Array.isArray(history) && history.length <= 40);
  const lines = history.map(({ role, text: value }) => {
    check((role === "user" || role === "assistant") && text(value, 64000));
    return { role, text: value };
  });
  return { sdk, baseUrl, roomId, modelId, prompt, speaker, instructions, tools, history: lines };
}

export async function answer(home, uid, turn) {
  const pi = privateDir(home, ".pi", uid);
  const rooms = privateDir(pi, "pibar-rooms", uid);
  const cwd = privateDir(rooms, turn.roomId, uid);
  const temp = mkdtempSync(join(pi, "pibar-turn-"));
  const controller = new AbortController();
  const abort = () => controller.abort();
  const signals = ["SIGHUP", "SIGINT", "SIGTERM"];
  try {
    const agent = privateDir(temp, "agent", uid);
    const worker = fileURLToPath(new URL("./roomWorker.mjs", import.meta.url));
    for (const signal of signals) process.once(signal, abort);
    const output = await new Promise((resolve, reject) => {
      const child = execFile(
        process.execPath,
        ["--max-old-space-size=256", worker],
        {
          cwd,
          env: { HOME: temp, TMPDIR: temp, PI_CODING_AGENT_DIR: agent, PI_MODE: "public", PATH: "/usr/bin:/bin" },
          maxBuffer: 512 * 1024,
          timeout: 115000,
          killSignal: "SIGKILL",
          signal: controller.signal,
          encoding: "utf8",
        },
        (err, out) => (err ? reject(err) : resolve(out)),
      );
      child.stdin.on("error", () => {}).end(JSON.stringify(turn));
    });
    const { answer } = JSON.parse(output);
    check(typeof answer === "string" && answer.trim());
    return { answer: answer.slice(0, 64000) };
  } finally {
    for (const signal of signals) process.off(signal, abort);
    rmSync(temp, { force: true, recursive: true });
  }
}

async function run() {
  process.umask(0o077);
  check(process.argv.length === 2);
  let length = 0;
  const parts = [];
  for await (const chunk of process.stdin) {
    length += chunk.length;
    check(length <= 4 * 1024 ** 2);
    parts.push(chunk);
  }
  const request = JSON.parse(Buffer.concat(parts).toString("utf8"));
  const home = verifyIdentity(request, userInfo(), process.getuid(), process.platform);
  const { uid, action } = request;
  const s = lstatSync(home);
  check(s.isDirectory() && s.uid === uid && !(s.mode & 0o022));
  if (action === "test") return { ok: true };
  if (action === "files") return files(home, uid, request.file, request.grantId);
  check(action === "answer");
  const path = "/etc/pibar-host.json";
  const config = lstatSync(path);
  check(config.isFile() && config.uid === 0 && !(config.mode & 0o022));
  return answer(home, uid, parseTurn(request.turn, JSON.parse(readFileSync(path, "utf8"))));
}

if (import.meta.main) {
  const fail = () => process.exit(1);
  process.stdout.on("error", fail);
  run().then((result) => process.stdout.write(JSON.stringify(result)), fail);
}
