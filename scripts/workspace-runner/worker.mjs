// One systemd Accept=yes connection and one restricted Pi turn. Configuration
// comes solely from the root-owned service unit, not the socket or the user's home.
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";

function check(ok) {
  if (!ok) throw Error();
}
const text = (x, max) => typeof x === "string" && x.length <= max;
export function parseTurn(input, env) {
  const sdk = env.PIBAR_ROOM_SDK,
    baseUrl = env.PIBAR_ROOM_URL;
  const url = new URL(baseUrl);
  check(
    isAbsolute(sdk) && /^https?:$/.test(url.protocol) && !url.username && !url.password && !url.search && !url.hash,
  );
  const dev = env.PIBAR_DEV_MODEL || "code3-vt";
  check(/^[\w.:-]{1,100}$/.test(dev));
  const { roomId, modelId, history, tools, prompt, speaker, instructions } = JSON.parse(input);
  check(text(roomId, 36) && /^[a-f0-9-]{36}$/.test(roomId));
  check(modelId === "code-vt" || modelId === dev);
  check(["pi", "coach", "experte"].includes(speaker) && text(instructions, 4000) && text(prompt, 48005));
  check(Array.isArray(tools) && tools.length <= 1 && tools.every((t) => t === "clock"));
  check(Array.isArray(history) && history.length <= 40);
  const lines = history.map(({ role, text: value }) => {
    check((role === "user" || role === "assistant") && text(value, 64000));
    return { role, text: value };
  });
  return { sdk, baseUrl, roomId, modelId, history: lines, tools, prompt, speaker, instructions };
}

async function receive() {
  let length = 0;
  const parts = [];
  for await (const chunk of process.stdin.iterator({ destroyOnReturn: false })) {
    length += chunk.length;
    check(length <= 4 * 1024 * 1024);
    parts.push(chunk);
    if (chunk.includes(10)) return parseTurn(Buffer.concat(parts).toString("utf8"), process.env);
  }
  throw Error();
}
async function run() {
  const { username, uid } = userInfo();
  check(process.platform === "linux" && /^pibar_[a-z][a-z0-9_]{0,23}$/.test(username) && uid >= 1000 && uid < 60000);
  process.stdout.write(`PIBAR/1 ${username} ${uid}\n`);
  const turn = await receive();
  const home = mkdtempSync(join(tmpdir(), "pibar-turn-"));
  try {
    const agent = join(home, "agent");
    mkdirSync(agent, { mode: 0o700 });
    const output = await new Promise((resolve, reject) => {
      const worker = fileURLToPath(new URL("./roomWorker.mjs", import.meta.url));
      const child = execFile(
        process.execPath,
        ["--max-old-space-size=256", worker],
        {
          cwd: home,
          env: { HOME: home, TMPDIR: home, PI_CODING_AGENT_DIR: agent, PI_MODE: "public", PATH: "/usr/bin:/bin" },
          maxBuffer: 512 * 1024,
          timeout: 115000,
          killSignal: "SIGKILL",
          encoding: "utf8",
        },
        (err, out) => (err ? reject(err) : resolve(out)),
      );
      child.stdin.on("error", () => {}).end(JSON.stringify(turn));
    });
    return output;
  } finally {
    rmSync(home, { force: true, recursive: true });
  }
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const fail = () => process.exit(1);
  process.stdout.on("error", fail);
  run().then((output) => process.stdout.write(output, () => process.exit(0)), fail);
}
