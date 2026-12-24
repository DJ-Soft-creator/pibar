// "Send to the queue" (desktop): a message waits until its session is idle, the other sessions that ran when it was
// queued are done and no other open session works with the same provider, then it goes to Pi like a normal message. The choice is src/shared/sendQueue.ts (first come, first
// served, one per provider), so with one Mac mini the queued messages of all sessions run one after another.
//
// The queue lives in this window: it is worked off while PiBar is open and is gone after a restart. Another device
// (webapp, second desktop) does not see it – see docs/TECH_DEBT.md, "Zwei Geräte gleichzeitig".
import { errMsg, toast } from "../shared/dom";
import { t } from "../shared/i18n";
import { nextToStart, placeOf } from "../shared/sendQueue";
import { otherRuns, runTitle, stillRuns, type RunId } from "./otherSessions";
import type { SessionTab } from "./sessionTab";
import { state } from "./state";

type Image = { data: string; mimeType: string };

export interface QueuedMessage {
  id: number;
  tab: SessionTab;
  /** The message as it goes to Pi (context and attached files already in it) */
  text: string;
  images: Image[];
  /** Sessions that ran when it was queued and have not finished since */
  after: RunId[];
}

/** A queued message was just handed to its session; until Pi starts working it still counts as busy */
const STARTING_MS = 15_000;

const items: QueuedMessage[] = [];
const starting = new Map<SessionTab, number>();
const listeners = new Set<() => void>();
let nextId = 1;
let timer: ReturnType<typeof setInterval> | null = null;

/** Hear every change of the queue (the chat view renders it above the input) */
export function onSendQueue(fn: () => void): void {
  listeners.add(fn);
}

function changed() {
  for (const fn of listeners) fn();
}

const providerOf = (tab: SessionTab) => tab.model?.provider ?? "";

/** Was handed a queued message a moment ago and Pi has not started working yet (then `streaming` takes over) */
function isStarting(tab: SessionTab): boolean {
  const at = starting.get(tab);
  if (at === undefined) return false;
  if (!tab.alive || tab.streaming || Date.now() - at > STARTING_MS) {
    starting.delete(tab);
    return false;
  }
  return true;
}

function idle(tab: SessionTab): boolean {
  return tab.alive && !tab.streaming && !tab.bg && !tab.detached && !tab.readOnly && !isStarting(tab);
}

/** Providers another open session works with now */
function busyProviders(): Set<string> {
  const busy = new Set<string>();
  for (const tab of state.tabs.values()) {
    if (!tab.alive) continue;
    if (tab.streaming || tab.bg || isStarting(tab)) busy.add(providerOf(tab).toLowerCase());
  }
  return busy;
}

/** Hand the messages that may start now to their sessions */
export function pumpSendQueue(): void {
  // a session another device uses right now keeps its messages until it is free again
  for (const it of [...items]) if (!it.tab.alive && !it.tab.readOnly) items.splice(items.indexOf(it), 1);
  for (const it of items) if (it.after.length) it.after = it.after.filter(stillRuns);
  const held = (i: number) => items[i]!.after.length > 0;
  const picks = nextToStart(items, { provider: providerOf, idle, held, busy: busyProviders() });
  if (!picks.length) return;
  const started = picks.map((i) => items[i]!);
  for (const it of started) {
    items.splice(items.indexOf(it), 1);
    starting.set(it.tab, Date.now());
    it.tab.send(it.text, it.images, "followUp").catch((e) => {
      starting.delete(it.tab);
      // back to the front of the queue, so it is not lost; the user can take it back into the input
      items.unshift(it);
      toast(`${t("Queue")}: ${errMsg(e)}`, "err");
      changed();
    });
  }
  changed();
}

/** Queue a message of a session; it starts at once when nothing is in the way */
export function enqueueSend(tab: SessionTab, text: string, images: Image[] = []): void {
  items.push({ id: nextId++, tab, text, images, after: otherRuns(tab).map((r) => r.id) });
  // settle events start the next one; the timer only catches what no event announces (a slash command without a turn)
  timer ??= setInterval(() => {
    if (items.length) pumpSendQueue();
  }, 3000);
  pumpSendQueue();
  if (items.some((x) => x.tab === tab && x.text === text))
    toast(t("Queued – it starts when the other sessions are done."));
  changed();
}

/** The queued messages of a session, in order: the sessions they wait for (`behind`), then their place at the provider */
export function queuedFor(tab: SessionTab): { item: QueuedMessage; place: number; provider: string; behind: string }[] {
  return items.flatMap((item, i) =>
    item.tab === tab
      ? [
          {
            item,
            place: placeOf(items, i, providerOf),
            provider: providerOf(tab),
            behind: item.after.map(runTitle).join(", "),
          },
        ]
      : [],
  );
}

/** Take a message out of the queue; returns it (to put it back into the input) */
export function removeQueued(id: number): QueuedMessage | undefined {
  const i = items.findIndex((x) => x.id === id);
  if (i < 0) return undefined;
  const [it] = items.splice(i, 1);
  changed();
  return it;
}

/** A session settled or was closed: its next message or another session's may start */
export function sendQueueSettled(tab: SessionTab): void {
  starting.delete(tab);
  pumpSendQueue();
  changed();
}

/** Messages of all sessions waiting now (for the window title, tests) */
export function queuedCount(): number {
  return items.length;
}
