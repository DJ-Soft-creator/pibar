// What happened to an open session on the host (session_watch, same script as src-tauri/src/watch.rs): size of its file,
// number of messages in it, whether a run in the background works on it, and whether another live Pi holds its lock. The
// clients ask this every few seconds for the session on screen (src/shared/sessionSync.ts decides what follows).
import { runningScript } from "./bg.js";
import { sq, type HostExec, type HostTarget } from "./hostexec.js";
import { lockCheckScript, parseLockLine } from "./lock.js";
import type { PiManager } from "./pi.js";

/** Answer type of src/shared/sessionSync.ts */
export interface SessionWatch {
  size: number;
  messages: number;
  background: boolean;
  holder: string;
  since: number;
  run?: string;
  busy?: boolean;
}

const MARK = "PIBAR-WATCH";

/** Prints "MARK <bytes> <messages>", then yes/no (run in the background), then the holder of a live lock */
export function watchScript(host: HostTarget, session: string): string {
  return (
    `s=${sq(session)}; n=0; c=0; if [ -f "$s" ]; then n=$(wc -c < "$s"); c=$(grep -cF '"type":"message"' "$s"); fi; ` +
    `echo ${MARK} $n $c; ${runningScript(host, session)}; ${lockCheckScript(session)}`
  );
}

/** The output of watchScript; a lock of `owner` itself does not count */
export function parseWatch(out: string, owner: string): SessionWatch {
  const lines = out.split("\n").map((l) => l.trim());
  const at = lines.findIndex((l) => l.startsWith(`${MARK} `));
  const [, size, messages] = (lines[at] ?? "").split(/\s+/);
  if (at < 0 || !Number.isFinite(Number(size)) || !Number.isFinite(Number(messages))) throw new Error("No answer about the session file");
  const lock = parseLockLine(lines[at + 2] ?? "");
  const foreign = lock && lock.owner !== owner ? lock : null;
  return {
    size: Number(size),
    messages: Number(messages),
    background: lines[at + 1] === "yes",
    holder: foreign?.kind ?? "",
    since: foreign?.since ?? 0,
  };
}

/** session_watch: with the state of the webapp's own Pi, so its answers are not taken for someone else's */
export async function watchSession(exec: HostExec, host: HostTarget, pi: PiManager, session: string): Promise<SessionWatch> {
  const before = pi.ownRun(host.id, session);
  const w = parseWatch(await exec.runShell(host, watchScript(host, session), { timeoutMs: 20_000 }), pi.lockOwner);
  const now = pi.ownRun(host.id, session);
  return { ...w, run: now.run, busy: before.busy || now.busy || before.run !== now.run };
}
