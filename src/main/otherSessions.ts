// "Other sessions are running" above the input: every session PiBar knows to be working besides the one on screen –
// open tabs, and runs in the background whose tab is closed (session meta). Runs that only another device follows (the
// webapp's own sessions) are not known here. The line itself is src/shared/otherRuns.ts; "queue" goes to sendQueue.ts.
import { $ } from "../shared/dom";
import { cleanTitle } from "../shared/format";
import { t } from "../shared/i18n";
import { renderOtherRuns, type OtherRun } from "../shared/otherRuns";
import { isWorking } from "./activity";
import { displayTitle } from "./sessionGroups";
import { activate, openSession } from "./sessions";
import type { SessionTab } from "./sessionTab";
import { state } from "./state";

/** Identity of a running session that survives a new key: its tab, or the key of a closed one */
export type RunId = SessionTab | string;

interface Run extends OtherRun {
  id: RunId;
}

/** The session's entry in the loaded lists */
function infoOf(key: string) {
  const at = key.indexOf("|");
  return state.sessionsByHost.get(key.slice(0, at))?.find((s) => s.path === key.slice(at + 1));
}

function titleOf(key: string, fallback = ""): string {
  const s = infoOf(key);
  return cleanTitle(displayTitle(key, s?.name || s?.title || fallback)) || t("New session");
}

/** Working sessions besides `tab` */
export function otherRuns(tab: SessionTab | null): Run[] {
  const open = [...state.tabs.values()]
    .filter((x) => x !== tab && isWorking(x))
    .map((x) => ({ id: x, key: x.key, title: titleOf(x.key, x.title), since: x.bg?.started ?? x.workSince }));
  const closed = Object.entries(state.config.sessionMeta ?? {})
    .filter(([key, m]) => m?.backgroundAt && key !== tab?.key && !state.tabs.has(key))
    .map(([key, m]) => ({ id: key, key, title: titleOf(key), since: m.backgroundAt ?? 0 }));
  return [...open, ...closed];
}

/** Does a session found by otherRuns still work? */
export function stillRuns(id: RunId): boolean {
  if (typeof id !== "string") return [...state.tabs.values()].includes(id) && isWorking(id);
  const tab = state.tabs.get(id);
  return tab ? isWorking(tab) : !!state.config.sessionMeta?.[id]?.backgroundAt;
}

/** Its name for "waits for …" */
export function runTitle(id: RunId): string {
  return typeof id === "string" ? titleOf(id) : titleOf(id.key, id.title);
}

function show(run: Run) {
  if (typeof run.id !== "string") return activate(run.id);
  const at = run.key.indexOf("|");
  void openSession(run.key.slice(0, at), run.key.slice(at + 1), infoOf(run.key)?.cwd ?? "~", run.title);
}

/** Draw the line for the session on screen */
export function renderOthers(canQueue: boolean, queue: () => void) {
  const tab = state.active;
  const runs = tab?.alive ? otherRuns(tab) : [];
  renderOtherRuns($("other-runs"), runs, {
    open: (r) => {
      const run = runs.find((x) => x.key === r.key);
      if (run) show(run);
    },
    queue,
    canQueue,
  });
}
