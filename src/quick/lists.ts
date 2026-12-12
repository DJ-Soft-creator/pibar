// Session lists of the quick bar: the sessions of each host (loaded in the background, SSH may take a while), and which
// of them were loaded since the bar opened (older lists are good enough for the dropdown, not to decide whether the
// day's session exists).
import { api, type SessionInfo } from "../shared/api";

/** How long a send waits for the session list of the day's host before it goes on without it */
const LIST_WAIT_MS = 5000;

export const sessions = new Map<string, SessionInfo[]>();
/** Hosts whose list was loaded since the bar opened */
export const fresh = new Set<string>();
const loads = new Map<string, Promise<void>>();
let changed: () => void = () => {};

/** What follows a list that arrived (the dropdown and the day target redraw) */
export function onListsChange(fn: () => void) {
  changed = fn;
}

/** The bar was opened: the lists of the last time no longer count as current */
export function listsOpened() {
  fresh.clear();
}

/** Load the sessions of a host; a load that is running is not started twice */
export function loadSessions(hostId: string): Promise<void> {
  const running = loads.get(hostId);
  if (running) return running;
  const p = api
    .listSessions(hostId)
    .then((list) => {
      sessions.set(hostId, list);
      fresh.add(hostId);
    })
    .catch(() => {})
    .then(() => {
      loads.delete(hostId);
      changed();
    });
  loads.set(hostId, p);
  return p;
}

/** Wait (a little) for the host's current list */
export async function waitForList(hostId: string) {
  if (fresh.has(hostId)) return;
  await Promise.race([loadSessions(hostId), new Promise((r) => setTimeout(r, LIST_WAIT_MS))]);
}
