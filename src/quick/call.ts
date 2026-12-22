// The call in the quick bar (P7, spec 2.4/2.5): a CallController (src/shared/call.ts) with the call bar of
// src/shared/callBar.ts, wired to the bar's input, to the target the picker worked out – frozen at the start, so
// the call keeps it until hang up, also across the switch time – and to the main window over the quick-call-*
// bridge (src/shared/quickCall.ts). One call app-wide: the start ends a running call in the main window, and the
// main window's own start ends this one (quick-call-stop). The draft of what was heard goes into the bar's input
// FIRST and the call is torn down only after that (rule 2a); a start WKWebView blocks without a user gesture
// shows the "Start call" button (spec 2.5); a broken start is reported, never silent (rule 2b).
//
// No DOM and no microphone here: the call bar surface, the input, the speech and the event bus are injected, so
// call.test.ts covers the three Pflichtfälle – concurrency, rollback integrity and error propagation – without a
// window (the pattern of send.ts and pick.ts).

import type { QuickTarget } from "../shared/api";
import { CallController, type AskAnswer } from "../shared/call";
import type { CallCfg } from "../shared/callVad";
import { errMsg } from "../shared/dom";
import { t } from "../shared/i18n";
import {
  QuickCallEvent,
  audioBlocked,
  type QuickCallAck,
  type QuickCallAnswer,
  type QuickCallClosed,
  type QuickCallError,
  type QuickCallSend,
  type QuickCallStart,
} from "../shared/quickCall";

/** The call bar surface: the shared CallBar in the bar's DOM (callUi.ts builds it, the tests use a fake) */
export interface CallSurface {
  el: HTMLElement;
  update(): void;
  ask(text: string): Promise<AskAnswer>;
  dispose(): void;
}

export interface BarCallDeps {
  /** The target of the call: the picker's `plan().send` at the start (frozen from then on, rule 2c) */
  target(): QuickTarget;
  /** The call settings of the settings (voice.call); undefined = the defaults of call.ts */
  callCfg(): Partial<CallCfg> | undefined;
  /** Hand a bridge event to the main window; a broken bus throws (rule 2b: no empty catch) */
  emit(event: string, payload?: unknown): Promise<void>;
  /** Register a listener for an event of the main window (acked, error, answer, closed, stop); the real one is
   * Tauri's listen (index.ts wraps it), the tests pass a fake */
  listen<T>(event: string, fn: (payload: T) => void): Promise<void>;
  /** Model choice and screen access of the bar, taken along with each utterance (models.ts, screen.ts) */
  extras?(): Pick<QuickCallSend, "choice" | "screen">;
  /** Transcribe a piece of the recording (the bar has the Rust core) */
  transcribe(data: string, mime: string): Promise<string>;
  /** Read an answer aloud with the voice of the settings */
  speak(text: string): Promise<void>;
  stopSpeaking(): void;
  pauseSpeaking(): void;
  resumeSpeaking(): void;
  /** What was heard goes into the bar's input as a draft (never sent); throws = the words stay (rule 2a) */
  draft(text: string): void | Promise<void>;
  /** Build the call bar surface for a controller (callUi.ts: the shared CallBar) */
  surface(ctrl: CallController, onHangUp: () => void): CallSurface;
  /** Put the surface into the bar (null = the surface is gone) and refit the window (size.ts) */
  place(el: HTMLElement | null): void;
  /** Show or hide the "Start call" fallback button (a start blocked without a user gesture, spec 2.5) */
  fallback(show: boolean): void;
  /** The 📞 button and the window height follow the call (render, fit) */
  changed(): void;
  /** An error in the bar's hint line (rule 2b: an error is shown, never swallowed) */
  error(msg: string): void;
}

export interface BarCall {
  /** Start a call (📞 or the quick-call event); a second start while one runs, starts or ends does nothing */
  start(): Promise<void>;
  /** Hang up: the words that were heard go into the input first, the call is torn down after that (rule 2a) */
  hangUp(): Promise<void>;
  /** A call runs (the microphone is open) */
  running(): boolean;
  /** A start is on its way (the main window was asked, the microphone is being opened) */
  pending(): boolean;
  /** A start was blocked without a user gesture: the "Start call" button is shown (spec 2.5) */
  blocked(): boolean;
  /** The bar opened fresh: a leftover fallback button is cleared (its start already released the main window) */
  dismissed(): void;
  /** Listen for the main window's bridge events (ack, error, answer, closed, stop) – once */
  wire(): void;
}

/**
 * The call of the quick bar. `start()` freezes the target, asks the main window for the call (it ends a running
 * call of its own – one call app-wide) and opens the microphone; `hangUp()` puts the words that were heard into
 * the input first and releases the call session after that. Every start takes its own generation, so a hang-up
 * while the microphone is still being asked for commits nothing; every error is shown in the bar and reaches
 * the caller – nothing stays half-done and nothing is pretended to have worked.
 */
export function createBarCall(deps: BarCallDeps): BarCall {
  let ctrl: CallController | null = null;
  let surface: CallSurface | null = null;
  let starting = false;
  let ending = false;
  let blockedShown = false;
  let gen = 0;
  let seq = 0;
  /** The sends that wait for the main window: id → how to settle them (ack resolves, error rejects) */
  const acks = new Map<number, { resolve: (ok: boolean) => void; reject: (e: Error) => void }>();

  /** The sends that wait for an answer the call will never hear resolve with false: the ended controller
   * ignores them, and no promise is left hanging */
  function failPending(): void {
    for (const a of acks.values()) a.resolve(false);
    acks.clear();
  }

  /** One utterance to the main window: the promise settles with the ack or the error (rule 2b: both are shown) */
  function sendToMain(tgt: QuickTarget, text: string): Promise<boolean> {
    const id = ++seq;
    const wait = new Promise<boolean>((resolve, reject) => acks.set(id, { resolve, reject }));
    const payload: QuickCallSend = { id, target: tgt, text, ...deps.extras?.() };
    return deps.emit(QuickCallEvent.send, payload).then(
      () => wait,
      (e: unknown) => {
        acks.delete(id);
        throw e instanceof Error ? e : new Error(errMsg(e));
      },
    );
  }

  async function start(): Promise<void> {
    // one start at a time: the 📞 button and the quick-call event dedup against each other (rule 2b)
    if (ctrl || starting || ending) return;
    starting = true;
    const mine = ++gen;
    if (blockedShown) {
      blockedShown = false;
      deps.fallback(false);
    }
    const tgt = deps.target();
    const controller = new CallController(deps.callCfg(), {
      send: (text) => sendToMain(tgt, text),
      transcribe: deps.transcribe,
      speak: deps.speak,
      stopSpeaking: deps.stopSpeaking,
      pauseSpeaking: deps.pauseSpeaking,
      resumeSpeaking: deps.resumeSpeaking,
      draft: deps.draft,
      // no surface (the start failed) means no answer: the recording ends and its text becomes a draft
      ask: (text) => (surface ? surface.ask(text) : Promise.resolve("end" as AskAnswer)),
      onChange: () => {
        if (ctrl !== controller) return;
        surface?.update();
        deps.changed();
      },
      onError: (msg) => deps.error(msg),
    });
    ctrl = controller;
    deps.changed();
    // the main window heard of the call: a failed attempt releases it again (announced below)
    let announced = false;
    try {
      // the main window ends a running call of its own and takes the 🎙 (one call app-wide, spec 2.4)
      const payload: QuickCallStart = { target: tgt };
      await deps.emit(QuickCallEvent.start, payload);
      announced = true;
      await controller.start(); // the microphone: WKWebView can block it without a user gesture (spec 2.5)
    } catch (e) {
      if (mine !== gen) return; // hung up while the microphone was asked for: hangUp() cleans up
      ctrl = null;
      starting = false;
      if (audioBlocked(e)) {
        // the start came without a user gesture: a big button starts it from a real click (spec 2.5). The main
        // window already heard of the call – release it, the attempt is not a call until it really runs.
        blockedShown = true;
        deps.fallback(true);
        deps.changed();
        if (announced) void deps.emit(QuickCallEvent.end).catch((err: unknown) => deps.error(errMsg(err)));
        return;
      }
      deps.error(errMsg(e)); // no microphone, no call: the reason shows up in the bar (rule 2b)
      if (announced) void deps.emit(QuickCallEvent.end).catch((err: unknown) => deps.error(errMsg(err)));
      return;
    }
    if (mine !== gen) return; // hung up while the microphone was asked for
    starting = false;
    surface = deps.surface(controller, () => void hangUp());
    deps.place(surface.el);
    deps.changed();
  }

  function hangUp(): Promise<void> {
    const c = ctrl;
    if (!c || ending) return Promise.resolve(); // one hang-up at a time; a call that is not running is no error
    ending = true;
    gen++; // a start still on its way commits nothing
    return c.hangUp().then((ended) => {
      ending = false;
      // the app refused the draft: the words stay and the call stays alive (the reason is shown), so it can be
      // hung up again (rule 2a: nothing is thrown away)
      if (!ended) return;
      if (ctrl === c) {
        ctrl = null;
        starting = false;
        surface?.dispose();
        surface = null;
        deps.place(null);
        failPending();
      }
      deps.changed();
      // the main window releases the call session (the tab hook goes away, the 🎙 follows the remaining calls)
      void deps.emit(QuickCallEvent.end).catch((e: unknown) => deps.error(errMsg(e)));
    });
  }

  function wire(): void {
    // a broken listener registration is a broken call: it is shown, not swallowed (rule 2b)
    const on = <T>(event: string, fn: (payload: T) => void) => {
      void deps.listen<T>(event, fn).catch((e: unknown) => deps.error(errMsg(e)));
    };
    on<QuickCallAck>(QuickCallEvent.acked, ({ id }) => {
      const a = acks.get(id);
      acks.delete(id);
      a?.resolve(true);
    });
    on<QuickCallError>(QuickCallEvent.error, ({ id, msg }) => {
      const a = id != null ? acks.get(id) : undefined;
      if (id != null) acks.delete(id);
      // the send promise rejects → the controller shows it through onError; a stray error is shown here
      if (a) a.reject(new Error(msg));
      else deps.error(msg);
    });
    on<QuickCallAnswer>(QuickCallEvent.answer, ({ text, failed }) => {
      // an answer after the hang-up belongs to the session, not to the call: it is simply not read (spec 2.4)
      ctrl?.answered(failed ? t("Pi could not answer.") : text);
    });
    on<QuickCallClosed>(QuickCallEvent.closed, (payload) => {
      if (!ctrl) return; // the call already ended: the release is an ack, nothing to do
      // the tab closed or Pi stopped: the words that were heard go into the input first (rule 2a), then the call ends
      if (payload?.reason) deps.error(payload.reason);
      void hangUp();
    });
    on<undefined>(QuickCallEvent.stop, () => {
      // the main window starts its own call: this one ends (one call app-wide, spec 2.4). It never answers with
      // a stop of its own – hangUp() only tells the main window with quick-call-end, which ends nothing here.
      if (ctrl) void hangUp();
      else if (blockedShown) {
        blockedShown = false;
        deps.fallback(false);
        deps.changed();
      }
    });
  }

  return {
    start,
    hangUp,
    running: () => !!ctrl,
    pending: () => starting,
    blocked: () => blockedShown,
    dismissed() {
      // the bar opened fresh: a leftover fallback button is cleared – its start already released the main
      // window (quick-call-end went out when the blocked start failed), so there is nothing to undo
      if (!blockedShown) return;
      blockedShown = false;
      deps.fallback(false);
      deps.changed();
    },
    wire,
  };
}
