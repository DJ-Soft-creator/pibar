// Keeps an open session in step with its file on the host when another device works in it, shared by desktop and webapp:
// from two looks at the session (`session_watch`) the pure function `syncStep` decides what the client does – read along,
// load the session again, or nothing. Who asks and when: src/main/sessionSync.ts and webapp/client/src/views/chatSync.ts.
import type { PiMessage } from "./piProtocol";
import type { SessionLock } from "./sessionLock";

/** One look at a session on the host (src-tauri/src/watch.rs, webapp/src/server/host/watch.ts) */
export interface SessionWatch {
  /** Bytes of the session file (it only grows) */
  size: number;
  /** Messages in the file, of all branches */
  messages: number;
  /** A run in the background works on it */
  background: boolean;
  /** Another live Pi holds the session: "desktop", "webapp" or "subsession"; "" = free or held by this app */
  holder: string;
  /** Since when (unix seconds), 0 = unknown */
  since: number;
  /** Webapp: the server's own Pi and its number of answers; when it changes, new messages may be its own */
  run?: string;
  /** Webapp: the server's own Pi works right now */
  busy?: boolean;
}

/** What is shown here: a session with its own Pi, a read-only view, or a session whose Pi has stopped */
export type SyncMode = "live" | "reading" | "stopped";

/**
 * - `locked`: another Pi has the session now → read only
 * - `background`: a run in the background works on it → follow that
 * - `changed`: someone else wrote messages → load it again
 * - `follow`: the read-only view is out of date
 * - `free`: nobody works in the session any more → start Pi here again
 */
export type SyncStep = "none" | "locked" | "background" | "changed" | "follow" | "free";

/** What a client remembers between two looks */
export interface SyncMemory {
  seen: SessionWatch | null;
  /** Looks in a row in which the session was free and its file did not change */
  quiet: number;
}

export const freshSync = (): SyncMemory => ({ seen: null, quiet: 0 });

/** Quiet looks before a read-only view starts Pi: the other device may just be restarting its Pi */
const QUIET_DONE = 2;
/** … when the last answer in the file is not complete (a long tool call, or the other Pi died) */
const QUIET_OPEN = 8;

export function syncStep(
  mode: SyncMode,
  mem: SyncMemory,
  now: SessionWatch,
  /** The last message shown is a complete answer (`turnDone`) */
  done: boolean,
): { step: SyncStep; mem: SyncMemory } {
  // the own Pi works: what it writes is no news, and the next look starts from scratch
  if (now.busy) return { step: "none", mem: freshSync() };
  const prev = mem.seen && mem.seen.run === now.run ? mem.seen : null;
  const taken = now.background || !!now.holder;
  const still = !!prev && prev.size === now.size && prev.holder === now.holder;
  const quiet = !taken && prev?.size === now.size ? mem.quiet + 1 : 0;
  const result = (step: SyncStep) => ({ step, mem: { seen: now, quiet } });
  if (now.background) return result("background");
  if (mode === "reading") {
    if (quiet >= (done ? QUIET_DONE : QUIET_OPEN)) return result("free");
    return result(still ? "none" : "follow");
  }
  if (now.holder) return result("locked");
  return result(prev && now.messages > prev.messages ? "changed" : "none");
}

/** The lock behind a look, for the read-only view; "other" = someone writes without holding the lock */
export function lockOf(w: SessionWatch): SessionLock {
  return { holder: w.holder || "other", since: w.since * 1000 };
}

/** Does the history end with a complete answer (and not in the middle of a tool call)? */
export function turnDone(messages: PiMessage[]): boolean {
  const last = messages[messages.length - 1];
  return !last || (last.role === "assistant" && last.stopReason !== "toolUse");
}
