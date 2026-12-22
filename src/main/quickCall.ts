// The call bridge in the main window (P7, spec 2.4/2.5): the quick bar runs its own CallController
// (src/quick/call.ts); this file answers its messages. The target is frozen by the bar at the start and resolved
// HERE (section 1: the main window knows the open tabs, the placeholders and the settings) at the first
// utterance – the call keeps that session until hang up, also across the switch time. The text goes to the
// session without showing the main window (a call never pulls it to the front), Pi's answer travels back over
// the tab's call hook (quick-call-answer) and the release paths (tab closed, Pi stopped, the bar hung up) end
// with quick-call-closed. One call app-wide: a start here ends the bar's call (callMode.ts), and a start from
// the bar ends a running call here – the two never ping-pong, because hangUp() here emits no stop of its own
// (rule 2b).
//
// No DOM here; the event bus, the tab resolution (quickBridge.openTarget) and the call-mode hooks are
// injected (QuickCallDeps), so quickCall.test.ts covers the three Pflichtfälle – concurrency, rollback integrity
// and error propagation – without a window. The tab hook is cleared only when it is still the one this call
// installed, so a newer call of the same session is not torn down by an older release.

import type { QuickSubmit, QuickTarget } from "../shared/api";
import { errMsg, toast } from "../shared/dom";
import { t } from "../shared/i18n";
import {
  QuickCallEvent,
  type QuickCallAnswer,
  type QuickCallClosed,
  type QuickCallError,
  type QuickCallSend,
  type QuickCallStart,
} from "../shared/quickCall";

/** The tab hook a call installs (SessionTab.call): the answer goes back to the bar, closing the tab ends it */
type CallHook = { answered(answer: string, failed: boolean): void; closed(): void };

/** The running call of the quick bar: the frozen target and the session it resolved to (null until the first
 * utterance – a day session is only created when something was really said, never for an empty call) */
interface BarCallSession {
  target: QuickTarget | null;
  tab: SessionTabLike | null;
  /** The tab hook this call installed (identity: a newer hook of the tab is not ours to clear) */
  hook: CallHook | null;
  /** The find-or-create still on its way: two parallel utterances resolve the target once (rule 2b) */
  resolving: Promise<SessionTabLike> | null;
}

/** The part of a SessionTab this file uses (the real one is src/main/sessionTab.ts) */
export interface SessionTabLike {
  alive: boolean;
  call: CallHook | null;
  send(text: string): Promise<void>;
}

/** Everything this file needs from the outside; the real wiring is in index.ts, the tests pass fakes */
export interface QuickCallDeps {
  /** Tell the bar (broadcast): ack, error, answer, closed */
  emit(event: string, payload: unknown): Promise<void>;
  /** Register a listener for an event of the bar (start, send, end); the real one is Tauri's listen, the tests
   * pass a fake */
  listen<T>(event: string, fn: (payload: T) => void): Promise<void>;
  /** Resolve the frozen target to its session (quickBridge.openTarget): the day session find-or-create and
   * the tab opening live there; a step that fails throws – never a silent fallback */
  open(target: QuickTarget): Promise<SessionTabLike>;
  /** Before each utterance: the model choice and the screen access of the bar (quickBridge.prepareTab); returns what
   * the user should know ("" = nothing) – the utterance goes out either way */
  prepare?(tab: SessionTabLike, payload: QuickCallSend): Promise<string>;
  /** Is a call running in this window? (callMode.inCall) */
  inCall(): boolean;
  /** End the call running in this window: the words that were heard go into its input first (callMode.hangUp) */
  hangUp(): void;
  /** The bar's call started or ended: the 🎙 in the menu bar follows it (callMode.setBarCall) */
  setBarCall(on: boolean): void;
  /** A listener of the bridge could not be registered: shown in this window (default: a toast). The tests pass a
   * fake, so the failure is testable without a DOM */
  note?(msg: string): void;
}

export interface QuickCallBridge {
  /** Listen for the bar's messages (start, send, end) – once */
  wire(): void;
  /** Is a call of the quick bar running? */
  active(): boolean;
}

/** The bridge of the quick bar's call; state lives in the closure, so tests get their own instance */
export function createQuickCall(deps: QuickCallDeps): QuickCallBridge {
  let running: BarCallSession | null = null;

  /** Tell the bar that a step of the call failed (rule 2b: the main window stays in the background, so the
   * error has to travel back to the bar instead of dying in a toast nobody sees) */
  function fail(id: number | undefined, msg: string): void {
    const payload: QuickCallError = { id, msg };
    void deps.emit(QuickCallEvent.error, payload).catch((e: unknown) => console.warn("quick-call-error failed", e));
  }

  /** The bar starts a call: a running call in this window ends (one call app-wide, spec 2.4). A duplicate
   * start while one bar call runs is deduped – the running one keeps its target and session (rule 2b) */
  function start(payload: QuickCallStart): void {
    if (deps.inCall()) deps.hangUp(); // this never emits a stop back: only this window's own start stops the bar
    if (running) {
      console.warn("quick-call-start while the bar call is running – keeping the running one");
      return;
    }
    running = { target: payload?.target ?? null, tab: null, hook: null, resolving: null };
    deps.setBarCall(true);
  }

  /** One utterance of the bar's call: resolve the frozen target once (at the first utterance), send the text to
   * that session, hook the answer back to the bar and ack. A failure travels back as quick-call-error (rule 2b) */
  async function send(payload: QuickCallSend): Promise<void> {
    const call = running;
    if (!call) {
      fail(payload?.id, t("The quick bar's call is not running."));
      return;
    }
    if (!call.target) {
      fail(payload?.id, t("The quick bar's call has no target."));
      return;
    }
    try {
      // the target is resolved once per call (the first utterance), behind one promise: two utterances that
      // arrive while the day session is being found or created use the same session instead of making two
      let tab = call.tab;
      if (!tab) {
        const pending = (call.resolving ??= deps.open(call.target).then((opened) => {
          call.tab = opened;
          return opened;
        }));
        try {
          tab = await pending;
        } finally {
          if (call.resolving === pending) call.resolving = null;
        }
        // post-await re-check (rule 2b): the bar may have hung up while the session was resolved – this call is
        // then over, and hooking or sending would leave the hook on the session and speak into a dead call
        if (running !== call) {
          console.warn("quick-call-send after the call ended – dropped", payload?.id);
          return;
        }
      }
      if (!tab.alive) {
        // the session died during the call: the bar hangs up (its words become a draft) and learns why
        await release(t("Pi has stopped."));
        return;
      }
      const problem = (await deps.prepare?.(tab, payload)) ?? "";
      if (problem) fail(undefined, problem);
      if (running !== call) return; // hung up meanwhile
      // the answer of this session goes back to the bar instead of the read-aloud setting; closing the tab ends
      // the call (the bar puts what was heard into its input first – rule 2a)
      const hook: CallHook = {
        answered: (answer, failed) => {
          const payload: QuickCallAnswer = { text: answer, failed };
          void deps
            .emit(QuickCallEvent.answer, payload)
            .catch((e: unknown) => console.warn("quick-call-answer failed", e));
        },
        closed: () => void release(),
      };
      tab.call = hook;
      call.hook = hook;
      await tab.send(payload.text);
      void deps
        .emit(QuickCallEvent.acked, { id: payload.id })
        .catch((e: unknown) => console.warn("quick-call-acked failed", e));
    } catch (e) {
      // the session could not be resolved or opened: the bar shows why and the call keeps listening (rule 2b)
      fail(payload.id, errMsg(e));
    }
  }

  /** Release the call session: the tab hook goes away (only when it is still this call's), the bar is told
   * (with the reason, when there is one) and the 🎙 follows the calls that are left. Idempotent – the end
   * paths meet here, so a bar hang-up and a tab close at the same time release once */
  async function release(reason?: string): Promise<void> {
    const call = running;
    if (!call) return;
    running = null;
    if (call.tab && call.tab.call === call.hook) call.tab.call = null;
    call.hook = null;
    deps.setBarCall(false);
    const payload: QuickCallClosed = reason ? { reason } : {};
    void deps.emit(QuickCallEvent.closed, payload).catch((e: unknown) => console.warn("quick-call-closed failed", e));
  }

  return {
    wire() {
      // a broken listener registration is a broken call: it is shown, not swallowed (rule 2b)
      const note = deps.note ?? ((msg: string) => toast(msg, "err", 8000));
      const on = <T>(event: string, fn: (payload: T) => void) => {
        void deps.listen<T>(event, fn).catch((err: unknown) => note(`${t("Call mode")}: ${errMsg(err)}`));
      };
      on<QuickCallStart>(QuickCallEvent.start, start);
      on<QuickCallSend>(QuickCallEvent.send, (payload) => void send(payload));
      // the bar hung up (or abandoned a start): it already put its words into its input, so the release is silent
      on(QuickCallEvent.end, () => void release());
    },
    active: () => !!running,
  };
}

/** The QuickSubmit shape of a bar call utterance: openBarTarget only reads `target`, the rest stays empty */
export function callSubmit(target: QuickTarget, text: string): QuickSubmit {
  return { target, model: null, thinking: null, preset: null, text, images: [], files: [], ocr: null };
}
