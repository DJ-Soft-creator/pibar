// What stands above the chat's input besides Pi's own queue: other sessions that are working on this server
// (pi_list plus the "activity" socket messages, by process so new sessions without a file count too), and the
// messages collected in this session (kept in this browser per user, src/shared/collectBox.ts).
import { CollectBox } from "@shared/collectBox";
import { cleanTitle } from "@shared/format";
import { t } from "@shared/i18n";
import type { OtherRun } from "@shared/otherRuns";
import { invoke } from "../bridge";
import { onSocketMessage, onSocketOpen, type SocketMsg } from "../socketBus";
import { state, type ChatTarget } from "../state";
import { keyOf, loadHost, sessionOf, titleOf } from "./sessionsData";

interface Working {
  hostId: string;
  path: string | null;
  since: number;
}

const working = new Map<number, Working>();
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((fn) => fn());

/** Sessions whose name was looked up already */
const asked = new Set<string>();
/** A session missing in the loaded lists (new, or the list was never opened): read its host's list once for the name */
function nameLater(hostId: string, path: string) {
  const key = keyOf(hostId, path);
  if (sessionOf(key) || asked.has(key)) return;
  asked.add(key);
  // a new session's file is written a moment after it starts
  window.setTimeout(() => void loadHost(hostId).then(changed), 1500);
}

/** Take one process from pi_list or an "activity" message */
function note(m: SocketMsg | Record<string, unknown>) {
  if (typeof m.handle !== "number" || typeof m.hostId !== "string") return;
  if (!m.alive || !m.streaming) return void working.delete(m.handle);
  const path = typeof m.sessionPath === "string" ? m.sessionPath : null;
  if (path) nameLater(m.hostId, path);
  working.set(m.handle, { hostId: m.hostId, path, since: typeof m.since === "number" ? m.since : 0 });
}

async function load() {
  try {
    const list = await invoke<Record<string, unknown>[]>("pi_list");
    working.clear();
    list.forEach(note);
    changed();
  } catch {
    /* the socket messages still tell what starts from now on */
  }
}

let wired = false;
/** Hear when a session starts or stops working; returns the function that ends it */
export function onOtherRuns(fn: () => void): () => void {
  listeners.add(fn);
  if (!wired) {
    wired = true;
    onSocketMessage((m) => {
      if (m.type !== "activity") return;
      note(m);
      changed();
    });
    onSocketOpen(() => void load());
  }
  void load();
  return () => listeners.delete(fn);
}

/** Working sessions besides the open one */
export function otherRuns(handle: number, target: ChatTarget): (OtherRun & { target: ChatTarget | null })[] {
  return [...working]
    .filter(([h, w]) => h !== handle && !(w.path && w.path === target.path && w.hostId === target.hostId))
    .map(([h, w]) => {
      const key = w.path ? keyOf(w.hostId, w.path) : `handle:${h}`;
      const s = w.path ? sessionOf(key) : undefined;
      const title = cleanTitle(w.path ? titleOf(w.hostId, s ?? { path: w.path, name: null, title: "" }) : "") || t("New session");
      const hostName = state.hosts.find((x) => x.id === w.hostId)?.name ?? w.hostId;
      return { key, title, since: w.since, target: w.path ? { hostId: w.hostId, hostName, path: w.path, cwd: s?.cwd ?? "~", title } : null };
    });
}

// ---------------------------------------------------------------- collected messages

/** The collected messages of the logged-in user in this browser */
export function collectBox(): CollectBox {
  return new CollectBox(() => localStorage, `pibar.collected.${state.me?.user.id ?? ""}`);
}

/** Key of a session's collected messages; a session without a file yet goes by its folder */
export function collectKey(target: ChatTarget): string {
  return keyOf(target.hostId, target.path ?? `new:${target.cwd || "~"}`);
}
