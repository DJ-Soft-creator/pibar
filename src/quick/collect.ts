// The collector of the quick bar (P8, spec 2.6): Enter puts the text away as a note instead of sending it, ⌘Enter
// sends this target's collection at once, the end of a dictation makes the whole input one note, and a message
// that carries an attachment or a screenshot goes immediately with the collection of the same target in front.
// The bar draws nothing of its own: the main window keeps the store (rule 2c, src/main/collector.ts) and the row
// below the input only shows what `collector-state` says – its own countdown, "Jetzt senden" and the list.
//
// Rule 2a: nothing is cleared before the main window took the note, and the notes that went with a message are
// removed by the main window only after that message really went out: `emit("quick-submit")` is fire-and-forget
// (rule 2c), so the bar carries the ids in the message (`QuickSubmit.taken`) and never removes them itself. Rule 2b: every failure is shown in the hint line and reaches its
// caller – an error never turns into "nothing was collected".
//
// No DOM at import time: the elements of quick.html are injected, so collect.test.ts runs without a window (the
// pattern of send.ts and pick.ts). The pure part is `collectView`.

import type { BarCfg, QuickTarget } from "../shared/api";
import { errMsg } from "../shared/dom";
import { t } from "../shared/i18n";
import { collectMinutes } from "../shared/barTarget";
import {
  CollectorEvent,
  clockTime,
  composeCollected,
  countdownText,
  groupOfTarget,
  newEntryId,
  notesOf,
  type CollectorEntry,
  type CollectorState,
  type QuickCollect,
} from "../shared/collector";
import type { SendParts } from "./send";

/** The row below the input and its parts (quick.html; index.ts hands them over) */
export interface CollectRow {
  row: HTMLElement;
  line: HTMLElement;
  send: HTMLElement;
  toggle: HTMLElement;
  list: HTMLElement;
}

export interface CollectDeps {
  /** The bar settings (`ui.bar`): collecting on or off, and the minutes to wait */
  bar(): BarCfg;
  /** The target the bar sends right now (`plan().send`): the collection this row shows */
  target(): QuickTarget;
  /** What is in the input */
  text(): string;
  /** The input is empty again and the window is measured (a note went away) */
  cleared(): void;
  /** Close the bar the way a send closes it – a pinned bar stays open (spec 2.5) */
  close(): Promise<void>;
  /** Hand an event to the main window; a broken bus throws (rule 2b) */
  emit(event: string, payload?: unknown): Promise<void>;
  /** Register a listener for `collector-state`; the real one is Tauri's listen, the tests pass a fake */
  listen<T>(event: string, fn: (payload: T) => void): Promise<void>;
  /** The message carries an attachment or a screenshot: it goes now and takes the collection along */
  attachments(): boolean;
  /** An error in the hint line (rule 2b: never swallowed) */
  note(msg: string): void;
  /** The time now (ms since epoch); the tests pass a fixed one */
  now(): number;
  /** The elements of the row (drawn only, the state comes from the main window) */
  row: CollectRow;
  /** Builds one element of the list; default document.createElement, the tests pass a fake */
  make?(tag: string): HTMLElement;
}

export interface Collect {
  /** Listen for `collector-state` and start the countdown – once */
  wire(): void;
  /** Collecting is on: Enter puts a note away instead of sending (⌘Enter sends it at once) */
  collecting(): boolean;
  /** Enter or ⌘Enter in the input; `atOnce` sends the collection of this target right away */
  enter(atOnce: boolean): Promise<void>;
  /** The dictation ended: the whole input (typed + dictated) becomes one note */
  dictated(): Promise<void>;
  /** The row's "Jetzt senden" button */
  sendNow(): Promise<void>;
  /** A message that carries an attachment takes the collected notes of this target in front and carries their
   * ids (`parts.taken`) so the main window removes them once the message really went out (rule 2a/2c) */
  withCollected(parts: SendParts): SendParts;
  /** `collector-state` of the main window (null = nothing collected) */
  state(payload: CollectorState | null | undefined): void;
  /** The bar opened: ask the main window for the state */
  request(): void;
  /** Draw the row from what the main window told us */
  render(): void;
  dispose(): void;
}

/** What the row shows right now (pure: render() and the tests work on it) */
export interface CollectView {
  /** Nothing to show: collecting is off or this target has no notes */
  visible: boolean;
  count: number;
  /** ms until this target sends; null = nothing collected */
  dueIn: number | null;
  /** Why the last send of this target failed ("" = none) */
  error: string;
  /** This target's notes, oldest first */
  entries: CollectorEntry[];
}

/**
 * What the row shows for the target of the bar: its own notes only (the notes of another target go into another
 * message), their countdown from the last note, and the failure of the last send if there is one.
 */
export function collectView(
  payload: CollectorState | null | undefined,
  group: string,
  enabled: boolean,
  now: number,
): CollectView {
  const empty: CollectView = { visible: false, count: 0, dueIn: null, error: "", entries: [] };
  if (!enabled || !payload) return empty;
  const entries = notesOf(payload.entries, group);
  if (!entries.length) return empty;
  const last = entries.reduce((a, b) => (b.at > a.at ? b : a));
  const error = payload.errors.find((e) => e.target === group)?.msg ?? "";
  return {
    visible: true,
    count: entries.length,
    dueIn: Math.max(0, last.at + collectMinutes(payload.minutes) * 60_000 - now),
    error,
    entries,
  };
}

/** How much of a note the list shows: one line, cut off after 80 characters */
function snippet(text: string): string {
  const one = text.replace(/\s+/g, " ").trim();
  return one.length > 80 ? `${one.slice(0, 79)}…` : one;
}

/** The whole collector of the bar: the events to the main window and the row that shows its state */
export function createCollect(deps: CollectDeps): Collect {
  let payload: CollectorState | null = null;
  /** the list is open (⌄): it closes again when the bar closes */
  let open = false;
  let countdown = 0;

  const make = deps.make ?? ((tag: string) => document.createElement(tag));
  const group = () => groupOfTarget(deps.target());
  const enabled = () => deps.bar().collect.enabled;

  /** Drop one note in the main window (the × of a list row); it answers with the new state, so the list
   * shows what is really stored. The sends never go through here: their notes leave the store in the main
   * window once the message went out (QuickSubmit.taken, rule 2a/2c) */
  async function remove(id: string): Promise<void> {
    try {
      await deps.emit(CollectorEvent.remove, { id });
    } catch (e) {
      deps.note(errMsg(e)); // the note stays in the list – it was never removed there
      throw e;
    }
  }

  /** The × of a list row: the main window drops the note and tells us the new state */
  function dropButton(id: string): HTMLElement {
    const drop = make("button");
    drop.setAttribute("type", "button");
    drop.className = "qcollect-drop";
    drop.textContent = "×";
    drop.title = t("Remove this note");
    drop.addEventListener(
      "click",
      () => void remove(id).catch((e: unknown) => console.warn("collect remove failed", e)),
    );
    return drop;
  }

  /** Draw the row: only while something of this target is collected (spec 2.6) */
  function render(): void {
    const view = collectView(payload, group(), enabled(), deps.now());
    const { row, line, toggle, list } = deps.row;
    row.hidden = !view.visible;
    toggle.textContent = open ? "⌃" : "⌄";
    toggle.setAttribute("aria-expanded", String(open));
    toggle.title = t(open ? "Hide the collected notes" : "Show the collected notes");
    list.hidden = !view.visible || !open;
    if (!view.visible) {
      line.textContent = "";
      list.replaceChildren();
      return;
    }
    const tail = view.error
      ? t("Send failed – trying again: {msg}", { msg: view.error })
      : t("sends in {time}", { time: countdownText(view.dueIn ?? 0) });
    line.textContent = `${t("{n} collected", { n: view.count })} · ${tail}`;
    list.replaceChildren(
      ...view.entries.map((entry) => {
        const item = make("div");
        item.className = "qcollect-item";
        const time = make("span");
        time.className = "qcollect-time";
        time.textContent = clockTime(entry.at);
        const text = make("span");
        text.className = "qcollect-text";
        text.textContent = snippet(entry.text);
        item.append(time, text, dropButton(entry.id));
        return item;
      }),
    );
  }

  /** Put the text of the input away as one note of the target the bar shows (spec 2.6) */
  async function store(text: string): Promise<void> {
    const body = text.trim();
    if (!body) return;
    const note: QuickCollect = { id: newEntryId(deps.now()), at: deps.now(), text: body, target: deps.target() };
    await deps.emit(CollectorEvent.add, note); // the main window stores it (rule 2c); it refuses an empty note
    deps.cleared();
  }

  /** The input becomes one note of this target and the bar closes the way a send closes it (pinned stays) */
  async function collectInput(atOnce: boolean): Promise<void> {
    if (!enabled()) return;
    if (!deps.text().trim()) return; // nothing to collect: the bar stays as it is, like an empty send
    try {
      await store(deps.text());
      if (atOnce) await sendNow();
    } catch (e) {
      deps.note(errMsg(e)); // the note is not away: the input keeps its text and the bar stays
      throw e;
    }
    await deps.close();
  }

  /** Ask the main window to send this target's collection now (⌘Enter and the row's button) */
  async function sendNow(): Promise<void> {
    try {
      await deps.emit(CollectorEvent.sendNow, { target: deps.target() });
    } catch (e) {
      deps.note(errMsg(e));
      throw e;
    }
  }

  return {
    wire() {
      void deps
        .listen<CollectorState>(CollectorEvent.state, (next) => {
          payload = next;
          render();
        })
        .catch((e: unknown) => deps.note(errMsg(e)));
      deps.row.toggle.addEventListener("click", () => {
        open = !open; // ⌄ unfolds the list of this target's notes
        render();
      });
      deps.row.send.addEventListener(
        "click",
        () => void sendNow().catch((e: unknown) => console.warn("collect failed", e)),
      );
      countdown = setInterval(render, 1000);
      void deps.emit(CollectorEvent.request).catch((e: unknown) => deps.note(errMsg(e)));
    },

    collecting: () => enabled(),

    /** Enter: the input becomes one note, and ⌘Enter sends the collection of this target right away */
    async enter(atOnce) {
      await collectInput(atOnce);
    },

    /** The dictation ended: the whole input (what was typed plus what was said) becomes one note */
    async dictated() {
      await collectInput(false);
    },

    sendNow,

    withCollected(parts) {
      if (!enabled() || !deps.attachments()) return parts;
      // the same view the row draws: this target's notes, oldest first
      const view = collectView(payload, group(), true, deps.now());
      if (!view.count) return parts;
      // the ids travel with the message (QuickSubmit.taken): the main window removes them from the store only
      // once the message really went out – the bar must not, because emit is fire-and-forget (rule 2a/2c)
      return {
        ...parts,
        text: `${composeCollected(view.entries, t("Collected notes"))}\n\n${parts.text}`,
        taken: view.entries.map((e) => e.id),
      };
    },

    state(next) {
      payload = next ?? null;
      render();
    },

    request() {
      void deps.emit(CollectorEvent.request).catch((e: unknown) => deps.note(errMsg(e)));
    },
    render,

    dispose() {
      if (countdown) clearInterval(countdown);
      countdown = 0;
    },
  };
}
