// Collecting store of the quick bar on the main window side (spec 2.6): entries live in localStorage (they
// survive a restart), a timer sends each target's group X minutes after its last entry – through the target
// resolution of P5, without this window coming forward – and a failure keeps the entries for a retry every
// minute. The bar adds entries (quick-collect), asks for an immediate send (collector-send-now) or removes
// one (collector-remove); collector-state keeps its list and countdown up to date.
import { emit, listen } from "@tauri-apps/api/event";
import { cleanBar } from "../shared/barTarget";
import {
  addEntry,
  type CollectorEntry,
  composeCollected,
  dueGroups,
  type DueGroup,
  groupOfTarget,
  nextDueAt,
  removeEntry,
} from "../shared/collector";
import { errMsg, toast } from "../shared/dom";
import { t } from "../shared/i18n";
import type { QuickTarget } from "../shared/api";
import { openQuickTarget } from "./quickBridge";
import { state } from "./state";

/** localStorage key of the whole store (main window; the quick bar only talks through events) */
const KEY = "pibar.collect";
/** A failed send keeps its entries and tries again a minute later */
const RETRY_MS = 60_000;

interface Stored {
  entries: CollectorEntry[];
  /** QuickTarget per group key: what the group is sent to when it goes out (the latest one that collected) */
  targets: Record<string, QuickTarget>;
}

let store: Stored = { entries: [], targets: {} };
let failed = false;
let sending = false;
let timer = 0;

/** The ui.bar.collect setting as it is right now (off = today's behaviour: nothing collects, nothing sends) */
function collectCfg() {
  return cleanBar(state.config?.ui.bar).collect;
}

function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify(store));
  } catch {
    /* private mode: the store lives in memory only */
  }
}

/** Read the store from localStorage, dropping broken entries; a restart finds everything that is due */
function load() {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "null") as Partial<Stored> | null;
    const entries = (Array.isArray(raw?.entries) ? raw.entries : []).filter(
      (e) =>
        e &&
        typeof e.id === "string" &&
        typeof e.at === "number" &&
        typeof e.text === "string" &&
        typeof e.target === "string",
    );
    store = { entries, targets: raw?.targets && typeof raw.targets === "object" ? raw.targets : {} };
  } catch {
    store = { entries: [], targets: {} };
  }
}

/** Tell the bar what it collected (its discreet line and its countdown follow this) */
function pushState() {
  void emit("collector-state", { entries: store.entries, minutes: collectCfg().minutes, failed }).catch(() => {});
}

// ---------- sending ----------

/** Send one due group as one message to its target's session; this window never comes forward */
async function sendGroup(g: DueGroup) {
  const qt = store.targets[g.target];
  if (!qt) {
    // a group without a target cannot be sent: it is dropped rather than blocking the store
    const ids = new Set(g.entries.map((e) => e.id));
    store.entries = store.entries.filter((e) => !ids.has(e.id));
    save();
    return;
  }
  const { tab } = await openQuickTarget(qt);
  tab.readNext = true; // like every quick send: Pi's answer is read aloud when it is done
  await tab.send(composeCollected(g.entries, t("Collected notes")));
  const ids = new Set(g.entries.map((e) => e.id));
  store.entries = store.entries.filter((e) => !ids.has(e.id));
  save();
  pushState();
}

/** Send all due groups one after another; a failure keeps the entries for the retry a minute later */
async function sendDue() {
  const groups = dueGroups(store.entries, Date.now(), collectCfg().minutes);
  if (!groups.length) return;
  sending = true;
  try {
    for (const g of groups) await sendGroup(g);
    failed = false;
  } catch (e) {
    // the entries stay (also offline): the bar shows "send failed" and a retry follows every minute
    failed = true;
    toast(`${t("Collected notes")}: ${errMsg(e)}`, "err", 15000);
  } finally {
    sending = false;
    save();
    pushState();
    schedule();
  }
}

/** Run the due check now, or arm the timer for the next due group (a failure waits a minute first) */
function schedule() {
  clearTimeout(timer);
  timer = 0;
  if (!collectCfg().enabled) return;
  if (failed) {
    timer = setTimeout(tick, RETRY_MS);
    return;
  }
  tick();
}

function tick() {
  timer = 0;
  if (!collectCfg().enabled || sending) return; // while a send runs its finally() schedules again
  if (!store.entries.length) {
    failed = false;
    pushState();
    return;
  }
  const next = nextDueAt(store.entries, collectCfg().minutes);
  if (next !== null && next <= Date.now()) {
    void sendDue();
    return;
  }
  if (next !== null) timer = setTimeout(tick, Math.max(1000, next - Date.now()));
}

/** Send the group of this target immediately (⌘Enter in the bar), after adding the text as an entry */
async function sendNow(text: string | null, target: QuickTarget) {
  if (sending) return;
  const group = groupOfTarget(target);
  store = {
    entries: addEntry(store.entries, { text: text ?? "", target: group }),
    targets: { ...store.targets, [group]: target },
  };
  save();
  pushState();
  clearTimeout(timer);
  timer = 0;
  sending = true;
  try {
    const entries = store.entries.filter((e) => e.target === group);
    if (entries.length) await sendGroup({ target: group, due: Date.now(), entries });
    failed = false;
  } catch (e) {
    failed = true;
    toast(`${t("Collected notes")}: ${errMsg(e)}`, "err", 15000);
  } finally {
    sending = false;
    save();
    pushState();
    schedule();
  }
}

// ---------- what the bar asks ----------

/** A quick send (a message with attachment or screenshot): the collected notes of the same target go in front */
export function takeCollected(target: QuickTarget): string | null {
  if (!collectCfg().enabled) return null;
  const group = groupOfTarget(target);
  const taken = store.entries.filter((e) => e.target === group);
  if (!taken.length) return null;
  const ids = new Set(taken.map((e) => e.id));
  store.entries = store.entries.filter((e) => !ids.has(e.id));
  save();
  pushState();
  schedule();
  return composeCollected(taken, t("Collected notes"));
}

/** Wiring of the main window side (index.ts): the store, the timer and the bar's events */
export function wireCollector() {
  load();
  schedule(); // due entries go out right away – also after a restart with a full store
  void listen("quick-show", () => pushState()); // the bar shows what is collected when it opens
  void listen<{ text: string; target: QuickTarget }>("quick-collect", (e) => {
    if (!collectCfg().enabled) return;
    const group = groupOfTarget(e.payload.target);
    const list = addEntry(store.entries, { text: e.payload.text, target: group });
    if (list === store.entries) return; // an empty text was dropped
    store = { entries: list, targets: { ...store.targets, [group]: e.payload.target } };
    save();
    pushState();
    schedule(); // a new entry moves its target's clock back
  });
  void listen<{ text?: string | null; target: QuickTarget }>("collector-send-now", (e) => {
    if (!collectCfg().enabled) return;
    void sendNow(e.payload.text ?? null, e.payload.target);
  });
  void listen<{ id: string }>("collector-remove", (e) => {
    const list = removeEntry(store.entries, e.payload.id);
    if (list === store.entries) return;
    store = { ...store, entries: list };
    save();
    pushState();
    schedule();
  });
}
