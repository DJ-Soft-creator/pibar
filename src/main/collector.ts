// The collecting store of the bar, main-window side (spec 2.6). Notes from the bar (`quick-collect`) are kept in
// localStorage, so they survive a restart; `minutes` after the last note of a target the notes of that target go out as
// ONE message through handleQuick – the main window stays where it is, a failure keeps the notes and is tried again
// every minute (the bar shows it). At start, what is due goes out. A message from the bar with an attachment, or sent
// with ⌘Enter, takes the collection of its target along (`sendQuick`). The decisions are pure (src/shared/collectRules.ts).
import { emit, listen } from "@tauri-apps/api/event";
import type { QuickSubmit } from "../shared/api";
import { cleanBar } from "../shared/barTarget";
import {
  addEntry,
  composeCollected,
  groupEntries,
  groupFields,
  parseEntries,
  removeEntry,
  targetKey,
  type CollectEntry,
  type CollectGroup,
} from "../shared/collector";
import {
  COLLECT_EVENTS,
  describeTarget,
  groupViews,
  groupsToSend,
  mergeCollected,
  type CollectIn,
  type CollectRemove,
  type CollectSendNow,
  type CollectState,
} from "../shared/collectRules";
import { errMsg, toast } from "../shared/dom";
import { t } from "../shared/i18n";
import { handleQuick } from "./quickBridge";
import { state } from "./state";

const STORE = "pibar.collector.entries";
/** How often the store looks for groups that are due */
const TICK_MS = 3000;

let entries: CollectEntry[] = [];
/** Groups whose last send failed, with the time of that try */
const failedAt = new Map<string, number>();
/** Groups that are being sent right now */
const busy = new Set<string>();
/** Groups whose failure was already shown as a message (once per failure streak, not every minute) */
const warned = new Set<string>();
let started = false;

const minutes = () => cleanBar(state.config.ui.bar).collect.minutes;
const heading = () => t("Collected notes");

function persist(): boolean {
  try {
    localStorage.setItem(STORE, JSON.stringify(entries));
    return true;
  } catch {
    return false;
  }
}

function groups(): CollectGroup[] {
  return groupEntries(entries, minutes());
}

/** Tell the bar what is collected */
function broadcast() {
  const words = {
    standard: t("Standard"),
    alternative: t("Alternative target"),
    fresh: t("New session"),
    session: t("Session"),
  };
  const body: CollectState = {
    groups: groupViews(entries, minutes(), failedAt, busy, (target) => describeTarget(target, words)),
  };
  emit(COLLECT_EVENTS.state, body).catch(() => {});
}

/** These notes were sent: they leave the store (notes added meanwhile stay) */
function drop(ids: string[], key: string) {
  for (const id of ids) entries = removeEntry(entries, id);
  failedAt.delete(key);
  warned.delete(key);
  persist();
}

/** Send a group as one message, in the background; on failure the notes stay and `tick` tries again later */
async function sendGroup(g: CollectGroup) {
  if (busy.has(g.key)) return;
  busy.add(g.key);
  broadcast();
  const q: QuickSubmit = {
    target: g.target,
    ...groupFields(g.entries),
    text: composeCollected(g.entries, heading()),
    images: [],
    files: [],
    ocr: null,
  };
  try {
    await handleQuick(q, { showMain: false, raiseOnFail: false });
    drop(
      g.entries.map((e) => e.id),
      g.key,
    );
  } catch (e) {
    failedAt.set(g.key, Date.now());
    if (!warned.has(g.key)) {
      warned.add(g.key);
      toast(
        t("Could not send the collected notes: {error}. They stay and PiBar tries again.", { error: errMsg(e) }),
        "err",
      );
    }
  } finally {
    busy.delete(g.key);
    broadcast();
  }
}

/** Send what is due (and not tried too recently) */
function tick() {
  for (const g of groupsToSend(entries, minutes(), Date.now(), failedAt, busy)) void sendGroup(g);
}

/**
 * A message from the bar (`quick-submit`). With collecting on (`withCollected`) the notes collected for its target go
 * with it – in front of an attachment message, or with the text as the newest note – and leave the store once it is
 * sent; when it fails they stay. Without notes it is the normal send.
 */
export async function sendQuick(q: QuickSubmit) {
  const key = targetKey(q.target);
  const g = q.withCollected && !busy.has(key) ? groups().find((x) => x.key === key) : undefined;
  if (!g) return handleQuick(q);
  const merged = mergeCollected(g.entries, q.text, q.images.length > 0 || q.files.length > 0 || !!q.ocr, heading());
  busy.add(key);
  broadcast();
  try {
    await handleQuick({ ...q, text: merged.text });
    drop(merged.ids, key);
  } finally {
    busy.delete(key);
    broadcast();
  }
}

function onCollect(p: CollectIn) {
  const before = entries;
  entries = addEntry(entries, p.text, p.target, Date.now(), p.id, p.send);
  if (entries === before) return;
  if (!persist()) {
    entries = before;
    toast(t("Could not keep the note."), "err");
    emit("quick-failed", { id: p.id }).catch(() => {});
    return;
  }
  // a new note starts the wait again, also after a failure
  const key = targetKey(p.target);
  failedAt.delete(key);
  warned.delete(key);
  broadcast();
}

function onRemove(p: CollectRemove) {
  entries = removeEntry(entries, p.id);
  persist();
  broadcast();
}

function onSendNow(p: CollectSendNow) {
  const g = groups().find((x) => x.key === p.key);
  if (g) void sendGroup(g);
}

/** Listen to the bar and load the store (once, at start) */
export async function wireCollector() {
  try {
    entries = parseEntries(localStorage.getItem(STORE));
  } catch {
    entries = [];
  }
  await listen<CollectIn>(COLLECT_EVENTS.collect, (e) => onCollect(e.payload));
  await listen<CollectRemove>(COLLECT_EVENTS.remove, (e) => onRemove(e.payload));
  await listen<CollectSendNow>(COLLECT_EVENTS.sendNow, (e) => onSendNow(e.payload));
  await listen(COLLECT_EVENTS.request, () => broadcast());
}

/** Start the clock: what was due while PiBar was closed goes out now, then once the notes' time comes (once, at start) */
export function startCollecting() {
  if (started) return;
  started = true;
  tick();
  setInterval(tick, TICK_MS);
  broadcast();
}
