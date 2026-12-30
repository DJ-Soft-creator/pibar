import fs from "node:fs";
import net from "node:net";
import { localAccountError } from "./roomTypes.js";
import { isRecord } from "./validation.js";

type Local = { login: string; uid: number };
const directory = "/run/pibar-workspace";

// Parse once, independently of access.json. An array makes duplicate account pins detectable.
function bindings(raw: string) {
  const pins = new Map<string, Local>();
  const logins = new Set<string>();
  const uids = new Set<number>();
  const rows: unknown = JSON.parse(raw);
  if (!Array.isArray(rows)) throw Error("Invalid PIBAR_WORKSPACE_RUNNER");
  for (const row of rows) {
    if (!isRecord(row)) throw Error("Invalid runner binding");
    const { userId, login, uid } = row;
    if (
      Object.keys(row).length !== 3 ||
      typeof userId !== "string" ||
      !userId.trim() ||
      userId.length > 128 ||
      typeof login !== "string" ||
      typeof uid !== "number" ||
      localAccountError(login, uid) ||
      pins.has(userId) ||
      logins.has(login) ||
      uids.has(uid)
    )
      throw Error("Invalid or conflicting runner binding");
    pins.set(userId, { login, uid });
    logins.add(login);
    uids.add(uid);
  }
  return pins;
}

function socketPath(pin: Local) {
  const webUid = process.geteuid?.();
  if (process.platform !== "linux" || !webUid || webUid === pin.uid) throw Error();
  for (const dir of ["/run", directory]) {
    const stat = fs.lstatSync(dir);
    if (!stat.isDirectory() || stat.uid !== 0 || stat.mode & 0o022) throw Error();
  }
  const path = `${directory}/${pin.login}.sock`;
  const stat = fs.lstatSync(path);
  if (!stat.isSocket() || stat.uid !== webUid || (stat.mode & 0o777) !== 0o600) throw Error();
  return path;
}

function request(turn: unknown) {
  if (!isRecord(turn)) throw Error();
  const { roomId, modelId, prompt, instructions, speaker, history, tools } = turn;
  if (
    !Array.isArray(history) ||
    history.length > 40 ||
    !Array.isArray(tools) ||
    tools.some((t) => t !== "clock" && t !== "lookup")
  )
    throw Error();
  // Project only text context and supported capabilities; never forward lookup URLs or author metadata.
  const lines = history.map((line) => {
    if (!isRecord(line) || line.noAI || line.owner) throw Error();
    return { role: line.role, text: line.text };
  });
  const payload =
    JSON.stringify({
      roomId,
      modelId,
      prompt,
      instructions,
      speaker,
      history: lines,
      tools: tools.filter((t) => t === "clock"),
    }) + "\n";
  if (Buffer.byteLength(payload) > 4 * 1024 * 1024) throw Error();
  return payload;
}

async function exchange(pin: Local, payload: string, signal: AbortSignal) {
  signal.throwIfAborted();
  const socket = net.createConnection({ path: socketPath(pin), signal });
  // The trusted systemd wrapper reports its actual NSS identity before receiving private data.
  const hello = Buffer.from(`PIBAR/1 ${pin.login} ${pin.uid}\n`);
  let received = 0;
  const chunks: Buffer[] = [];
  let bytes = 0;
  try {
    for await (const chunk of socket) {
      signal.throwIfAborted();
      if (received < hello.length) {
        if (!hello.subarray(received, received + chunk.length).equals(chunk)) throw Error();
        received += chunk.length;
        if (received === hello.length) socket.write(payload);
        continue;
      }
      bytes += chunk.length;
      if (bytes > 512 * 1024) throw Error();
      chunks.push(chunk);
    }
    signal.throwIfAborted();
    const result: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (!isRecord(result) || typeof result.answer !== "string" || !result.answer.trim()) throw Error();
    return result.answer.slice(0, 64000);
  } finally {
    socket.destroy();
  }
}

/** Only for server-resolved, unshared workspace sessions. Never retry under the web UID. */
export function workspaceRunner(env: NodeJS.ProcessEnv) {
  if (env.PIBAR_WORKSPACE_RUNNER === undefined) return undefined;
  const pins = bindings(env.PIBAR_WORKSPACE_RUNNER);
  return async (userId: string, local: Local | undefined, turn: unknown, signal: AbortSignal): Promise<string> => {
    const pin = pins.get(userId);
    try {
      if (!pin || !local || pin.uid !== local.uid || pin.login !== local.login) throw Error();
      return await exchange(pin, request(turn), AbortSignal.any([signal, AbortSignal.timeout(120000)]));
    } catch {
      throw Error("Workspace runner unavailable");
    }
  };
}
