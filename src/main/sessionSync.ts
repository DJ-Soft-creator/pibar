// Keeps the open sessions in step with other devices (the webapp on the phone, another PiBar): looks at the session file
// on the host every few seconds while the session is on screen, when the window or the session comes to the front, and
// before a message is sent. What follows from a look decides src/shared/sessionSync.ts; the tab carries it out
// (SessionTab.yieldTo, followElsewhere, reload). The session lists are read again when the window comes back.
import { api } from "../shared/api";
import { branchMessages, lastModel } from "../shared/sessionLock";
import { lockOf, syncStep, turnDone, type SyncMode } from "../shared/sessionSync";
import type { SessionTab } from "./sessionTab";
import { state } from "./state";

/** A read-only view follows the other device this often; a session of our own is only checked every third time */
const TICK_MS = 5000;
const LIVE_EVERY = 3;
/** Before a message is sent: a look this recent is enough, and an unreachable host does not hold the message back */
const FRESH_MS = 2000;
const SEND_WAIT_MS = 5000;
/** Looks after Pi stopped by itself: a device that takes the session over needs a moment to start its own */
const AFTER_EXIT_MS = [1000, 2000, 4000];
/** Session lists older than this are read again when the window comes back */
const LISTS_MS = 60_000;

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const running = new WeakMap<SessionTab, Promise<void>>();
const lookedAt = new WeakMap<SessionTab, number>();

const modeOf = (tab: SessionTab): SyncMode => (tab.readOnly ? "reading" : tab.alive ? "live" : "stopped");

/** Open, saved, and nothing of our own going on that writes to the file or restarts Pi */
function ready(tab: SessionTab): boolean {
  return (
    !!tab.sessionPath &&
    state.tabs.get(tab.key) === tab &&
    !tab.streaming &&
    !tab.bg &&
    !tab.detached &&
    !tab.isRestarting &&
    // a working subsession has its own follower (SessionTab.followSubsession)
    tab.readOnly?.holder !== "subsession"
  );
}

/** Start Pi again and remember the file as it is now, so the next change elsewhere is noticed */
async function reload(tab: SessionTab): Promise<void> {
  await tab.reload();
  await look(tab);
}

async function look(tab: SessionTab): Promise<void> {
  if (!ready(tab)) return;
  const path = tab.sessionPath!;
  const epoch = tab.syncEpoch;
  /** Nothing happened in this tab while the host was asked */
  const same = () => ready(tab) && tab.syncEpoch === epoch && tab.sessionPath === path;
  const now = await api.sessionWatch(tab.hostId, path);
  if (!same()) return;
  const { step, mem } = syncStep(modeOf(tab), tab.sync, now, tab.fileDone);
  tab.sync = mem;
  lookedAt.set(tab, Date.now());
  if (step === "none") return;
  if (step === "free") return reload(tab);
  if (step === "background") return tab.followElsewhere();
  const text = await api.readSessionFile(tab.hostId, path);
  if (!same()) return;
  if (step === "changed") {
    const messages = branchMessages(text);
    // a complete answer: start Pi again, it then knows the new messages; otherwise read along until it is
    if (turnDone(messages)) {
      // the model used last goes on, as if the message had been sent here
      const model = lastModel(messages);
      if (model) tab.model = { ...model, name: model.id };
      return reload(tab);
    }
  }
  tab.yieldTo(lockOf(now), text);
}

/** Look at a session on the host now and catch up; a look under way is shared. Errors (host not reachable) are ignored */
export function syncTab(tab: SessionTab): Promise<void> {
  const going = running.get(tab);
  if (going) return going;
  const run = look(tab)
    .catch((e) => console.warn("session sync failed", e))
    .finally(() => running.delete(tab));
  running.set(tab, run);
  return run;
}

/** Before a message: make sure Pi here knows what was written elsewhere, otherwise the history would split */
export async function syncBeforeSend(tab: SessionTab): Promise<void> {
  if (Date.now() - (lookedAt.get(tab) ?? 0) < FRESH_MS) return;
  await Promise.race([syncTab(tab), wait(SEND_WAIT_MS)]);
  // the host answered late: the session is being loaded again, the message has to wait for that
  if (tab.isRestarting) await running.get(tab);
}

/** Pi stopped by itself: probably another device took the session over – then show what happens there */
export async function syncAfterExit(tab: SessionTab): Promise<void> {
  for (const ms of AFTER_EXIT_MS) {
    await wait(ms);
    if (modeOf(tab) !== "stopped" || !ready(tab)) return;
    await syncTab(tab);
  }
}

export function wireSessionSync(refreshLists: () => Promise<void>) {
  let tick = 0;
  let listsAt = Date.now();
  setInterval(() => {
    const tab = state.active;
    tick++;
    if (!tab || document.hidden) return;
    if (tab.readOnly || (document.hasFocus() && tick % LIVE_EVERY === 0)) void syncTab(tab);
  }, TICK_MS);
  window.addEventListener("focus", () => {
    if (state.active) void syncTab(state.active);
    if (Date.now() - listsAt < LISTS_MS) return;
    listsAt = Date.now();
    void refreshLists();
  });
}
