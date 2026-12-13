// The collector of the quick bar (P8, spec 2.6) as it lives in the main window: the notes are stored in this
// window's localStorage (they survive a restart), a timer sends every group that is due – X minutes after its
// last note, as one message per target – and the bar is told what to draw over `collector-state`. The send goes
// through the target resolution of P5 (quickBridge.openBarTarget) **without** showMain: a collected message never
// pulls the main window to the front.
//
// Rule 2a: a note is removed only after its message went out – a failed send leaves every entry alone and the
// next tick tries again (every minute). Rule 2b: one target has one send at a time (timer, "send now" and the
// app start serialise) and every failure is reported – in this window and in the bar's state – never swallowed.
// Rule 2c: the store lives here and nowhere else; the grouping, the due times and the message come from
// ../shared/collector.ts (P1).
//
// No DOM and no Tauri at import time: storage, clock, settings, the bus and the send are injected, so
// collector.test.ts covers the three Pflichtfälle without a window (the pattern of quickCall.ts).

import { errMsg } from "../shared/dom";
import { t } from "../shared/i18n";
import {
  CollectorEvent,
  addEntry,
  cleanEntries,
  composeCollected,
  dueGroups,
  groupOfTarget,
  newEntryId,
  removeEntry,
  type CollectorEntry,
  type CollectorState,
  type QuickCollect,
} from "../shared/collector";
import type { BarCfg, QuickTarget } from "../shared/api";

/** Where the notes are kept in the main window's localStorage */
export const COLLECT_STORE = "pibar.quick.collected";

/** How long a failed send waits for the next try: every minute (spec 2.6) */
export const RETRY_MS = 60_000;

/** Read the store from this window's localStorage; a device that throws reports it (rule 2b) */
export function deviceRead(): string | null {
  return localStorage.getItem(COLLECT_STORE);
}

/** Write the store; a device that cannot keep it throws, so the notes it had stay (rule 2a) */
export function deviceSave(raw: string): void {
  localStorage.setItem(COLLECT_STORE, raw);
}

/** What the store holds: the notes and, per target key, the target they were collected for */
interface StoreDoc {
  entries: CollectorEntry[];
  /** group key (`groupOfTarget`) → the target as the bar resolved it */
  targets: Record<string, QuickTarget>;
}

/** The stored payload as usable data. A payload that is no document throws – the notes in it are never dropped */
function parseDoc(raw: string | null): StoreDoc {
  if (raw == null || raw === "") return { entries: [], targets: {} };
  let doc: unknown;
  try {
    doc = JSON.parse(raw);
  } catch (e) {
    const err = new Error(`${t("The collected notes could not be read.")} ${errMsg(e)}`);
    (err as Error & { cause?: unknown }).cause = e;
    throw err;
  }
  if (!doc || typeof doc !== "object" || Array.isArray(doc))
    throw new Error(t("The collected notes could not be read."));
  const src = doc as { entries?: unknown; targets?: unknown };
  const targets: Record<string, QuickTarget> = {};
  const stored = src.targets && typeof src.targets === "object" && !Array.isArray(src.targets) ? src.targets : {};
  for (const [key, value] of Object.entries(stored)) {
    const target = value as QuickTarget | null;
    if (key && target && typeof target === "object" && target.kind) targets[key] = { ...target };
  }
  return { entries: cleanEntries(src.entries), targets };
}

export interface CollectorDeps {
  /** The bar settings that count now (`ui.bar`), cleaned – the minutes to wait come from it */
  bar(): BarCfg;
  /** The stored payload (null = nothing yet); default localStorage, throws when the device cannot read it */
  read?(): string | null;
  /** Store the payload; default localStorage, throws when the device cannot keep it (rule 2a) */
  save?(raw: string): void;
  /** The time now (ms since epoch); default Date.now, the tests pass a fixed one */
  now?(): number;
  /** Tell the bar; a broken bus is reported, not swallowed */
  emit(event: string, payload: unknown): Promise<void>;
  /** Register a listener for a message of the bar (add, send now, remove, request); the tests pass a fake */
  listen<T>(event: string, fn: (payload: T) => void): Promise<void>;
  /** Send one composed message to its target (quickBridge.openBarTarget, without showMain); throws on failure */
  send(target: QuickTarget, text: string): Promise<void>;
  /** A failure in this window (a toast); the bar learns about it over collector-state */
  note(msg: string): void;
  /** How long the timer waits between two tries (default RETRY_MS = every minute) */
  retryMs?: number;
}

export interface Collector {
  /** Listen for the messages of the bar and start the timer – once */
  wire(): void;
  /** The app started: read the store, send what is due and tell the bar */
  onStart(): Promise<void>;
  /** The settings changed: tell the bar the state with the minutes that count now */
  refresh(): Promise<void>;
  /** The bar collected a note (quick-collect) */
  collect(payload: QuickCollect): Promise<void>;
  /** Send the notes of one target now (collector-send-now) */
  sendNow(payload: { target: QuickTarget }): Promise<void>;
  /** Drop one note (collector-remove) */
  remove(payload: { id: string }): Promise<void>;
  /**
   * Drop the notes a bar message carried (QuickSubmit.taken) – called once that message really went out
   * (rule 2a/2c: the bar itself never removes them, because its emit is fire-and-forget). Ids that are not
   * there change nothing; a store that cannot keep the removal throws and the notes stay.
   */
  dropTaken(ids: string[] | undefined): Promise<void>;
  /** Send the notes of one target now, one send at a time per target */
  sendGroup(target: string): Promise<void>;
  /** The notes as the bar is told them (tests and the state) */
  entries(): CollectorEntry[];
  /** Stop the timer (a test disposes the collector it built) */
  dispose(): void;
}

/** The whole collector: its store, its timer and its one send per target */
export function createCollector(deps: CollectorDeps): Collector {
  let entries: CollectorEntry[] = [];
  let targets = new Map<string, QuickTarget>();
  /** Target key → why its send failed; the bar shows it and the next tick tries again */
  const errors = new Map<string, string>();
  /** The send that runs per target: the timer, "send now" and the app start serialise behind it (rule 2b) */
  const running = new Map<string, Promise<void>>();
  let timer = 0;
  /** The payload could not be read: nothing is written over it until it can be (rule 2a: no note is destroyed) */
  let loadError: string | null = null;

  const minutes = () => deps.bar().collect.minutes;
  const read = deps.read ?? deviceRead;
  const save = deps.save ?? deviceSave;
  const now = deps.now ?? (() => Date.now());

  /** Report a failure: in the state of the bar (per target, or `""` for one that belongs to none) and here */
  function fail(target: string | null, error: unknown): Error {
    const msg = errMsg(error);
    if (target) errors.set(target, msg);
    deps.note(msg);
    void broadcast();
    return error instanceof Error ? error : new Error(msg);
  }

  /**
   * Commit new notes (and, with them, the targets they belong to). The payload goes out first: when the device
   * cannot keep it, the memory keeps what it had and the error reaches its caller, so a full or locked storage
   * never overwrites the collection (rule 2a). A target of an emptied group is not kept in the store.
   */
  function commit(next: CollectorEntry[], nextTargets: Map<string, QuickTarget> = targets): void {
    if (loadError) throw new Error(loadError); // a payload that cannot be read is never written over
    const used = new Map<string, QuickTarget>();
    for (const e of next) {
      const target = nextTargets.get(e.target);
      if (target) used.set(e.target, target);
    }
    save(JSON.stringify({ entries: next, targets: Object.fromEntries(used) }));
    entries = next;
    targets = nextTargets;
  }

  /** Tell the bar what to draw (a broken bus is a broken collector, so it is reported) */
  function broadcast(): Promise<void> {
    const payload: CollectorState = {
      minutes: minutes(),
      entries,
      errors: [...errors].map(([target, msg]) => ({ target, msg })),
    };
    return deps.emit(CollectorEvent.state, payload).catch((e: unknown) => {
      deps.note(`${t("The collected notes")}: ${errMsg(e)}`);
    });
  }

  /** Read the store into memory; a payload that cannot be read blocks writing instead of replacing it */
  function load(): void {
    try {
      const doc = parseDoc(read());
      entries = doc.entries;
      targets = new Map(Object.entries(doc.targets));
      loadError = null;
    } catch (e) {
      loadError = errMsg(e); // the notes in it stay where they are until the payload can be read again
      entries = [];
      targets = new Map();
      throw fail(null, e);
    }
  }

  /** Make sure the notes of this window are the ones of the store, and say so when they are not */
  function ensureLoaded(): void {
    if (loadError) throw new Error(loadError);
  }

  /** One target's notes as one message, sent, and only then taken out of the store */
  async function sendGroupNow(group: string): Promise<void> {
    const own = entries.filter((e) => e.target === group);
    if (!own.length) {
      // nothing to send is not a failure – the target simply has no notes any more
      errors.delete(group);
      return;
    }
    const target = targets.get(group);
    if (!target) throw fail(group, new Error(t("These collected notes have no target. Set one in the settings.")));
    const text = composeCollected(own, t("Collected notes"));
    try {
      await deps.send(target, text);
    } catch (e) {
      throw fail(group, e); // every entry stays and the next tick sends it (rule 2a)
    }
    // only now they are gone – and only the ones that went: a note that came in during the send stays
    const sent = new Set(own.map((e) => e.id));
    commit(entries.filter((e) => !sent.has(e.id)));
    errors.delete(group);
    await broadcast();
  }

  /** Send one group behind its one running send: a second caller waits for the first instead of sending twice */
  async function sendGroup(group: string): Promise<void> {
    const hit = running.get(group);
    if (hit) return hit;
    const run = sendGroupNow(group);
    running.set(group, run);
    try {
      return await run;
    } finally {
      if (running.get(group) === run) running.delete(group);
    }
  }

  /** Send every group that is due; a failure is reported by sendGroup and tried again on the next tick */
  async function tick(): Promise<void> {
    if (loadError) return; // the payload could not be read: it was reported when the store was read
    const due = dueGroups(entries, now(), minutes());
    for (const group of due) {
      try {
        await sendGroup(group.target);
      } catch (e) {
        // already in the state of the bar and reported here (fail above) – the log keeps it from dying silently
        console.warn("collected notes could not be sent", e);
      }
    }
  }

  function wire(): void {
    const on = <T>(event: string, fn: (payload: T) => void) => {
      void deps.listen<T>(event, fn).catch((e: unknown) => deps.note(errMsg(e)));
    };
    // a message that failed was reported by fail() already; the log keeps its rejection from going unhandled
    const keep = (job: Promise<void>) => job.catch((e: unknown) => console.warn("collector failed", e));
    on<QuickCollect>(CollectorEvent.add, (payload) => keep(collect(payload)));
    on<{ target: QuickTarget }>(CollectorEvent.sendNow, (payload) => keep(sendNow(payload)));
    on<{ id: string }>(CollectorEvent.remove, (payload) => keep(remove(payload)));
    on<undefined>(CollectorEvent.request, () => void broadcast());
    const every = deps.retryMs ?? RETRY_MS;
    timer = setInterval(() => void tick().catch((e: unknown) => deps.note(errMsg(e))), every);
  }

  async function collect(payload: QuickCollect): Promise<void> {
    try {
      ensureLoaded();
      const text = (payload?.text ?? "").trim();
      if (!text) throw new Error(t("Collected note is empty."));
      if (!payload?.target?.kind) throw new Error(t("These collected notes have no target. Set one in the settings."));
      const group = groupOfTarget(payload.target);
      const next = new Map(targets);
      next.set(group, payload.target);
      const entry: CollectorEntry = {
        id: typeof payload.id === "string" && payload.id ? payload.id : newEntryId(now()),
        at: Number.isFinite(payload.at) ? payload.at : now(),
        text,
        target: group,
      };
      commit(addEntry(entries, entry), next); // the device refused it: the notes it had stay, the caller hears it
      await broadcast();
    } catch (e) {
      throw fail(null, e);
    }
  }

  async function sendNow(payload: { target: QuickTarget }): Promise<void> {
    let group: string;
    try {
      ensureLoaded();
      if (!payload?.target?.kind) throw new Error(t("These collected notes have no target. Set one in the settings."));
      group = groupOfTarget(payload.target);
    } catch (e) {
      throw fail(null, e);
    }
    // the send reports its own failure at its target (fail in sendGroupNow); the rejection reaches the caller
    await sendGroup(group);
  }

  async function remove(payload: { id: string }): Promise<void> {
    try {
      ensureLoaded();
      const id = typeof payload?.id === "string" ? payload.id : "";
      if (!id) throw new Error(t("Collected note is empty."));
      commit(removeEntry(entries, id)); // an id that is not there changes nothing and is not an error
      await broadcast();
    } catch (e) {
      throw fail(null, e);
    }
  }

  async function dropTaken(ids: string[] | undefined): Promise<void> {
    try {
      ensureLoaded();
      const gone = new Set((ids ?? []).filter((id) => typeof id === "string" && id));
      if (!gone.size) return; // nothing went with the message: nothing is removed
      commit(entries.filter((e) => !gone.has(e.id)));
      await broadcast();
    } catch (e) {
      throw fail(null, e); // the notes stay in the store until the next try can remove them
    }
  }

  return {
    wire,
    async onStart() {
      // a payload that cannot be read was reported while it was read; the app then starts with what it has
      if (!loadError) {
        try {
          load();
        } catch (e) {
          console.warn("collected notes could not be read", e);
        }
      }
      await tick();
      await broadcast();
    },
    refresh: () => broadcast(),
    collect,
    sendNow,
    remove,
    dropTaken,
    sendGroup,
    entries: () => entries,
    dispose() {
      if (timer) clearInterval(timer);
      timer = 0;
    },
  };
}
