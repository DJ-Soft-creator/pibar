// The wiring of the call (P7, spec 2.4/2.5) and the collector (P8, spec 2.6) of the bar: both hang on the
// picker's plan, the input and the window, so they live here instead of in index.ts (which stays the
// redraw/send layer). The call's target is `plan().send` – the one place that works the target out – frozen at
// the start; the words that were heard go into the input as a draft. The collector holds nothing itself: the
// main window keeps the store (rule 2c) and the bar only decides what Enter does and draws the row. A call never
// collects (spec 2.6).

import { emit, listen } from "@tauri-apps/api/event";
import { api } from "../shared/api";
import { cleanBar } from "../shared/barTarget";
import { errMsg } from "../shared/dom";
import { getLang, t } from "../shared/i18n";
import { appendDraft } from "../shared/quickCall";
import { pauseSpeaking, resumeSpeaking, speak, stopSpeaking } from "../shared/voice";
import { createBarCall, type BarCall } from "./call";
import { createCallSurface, renderCallBtn, renderCallFallback, wireCallKeys } from "./callUi";
import { createCollect, type Collect } from "./collect";
import {
  callBtn,
  callGoBtn,
  collectLine,
  collectList,
  collectRow,
  collectSendBtn,
  collectToggle,
  input,
  showError,
  showHint,
} from "./dom";
import { currentChoice } from "./models";
import type { PickPlan } from "./pick";
import { takeGrant } from "./screen";
import { state } from "./state";
import { fit } from "./size";

/** What index.ts hands the wiring: the picker's plan, its redraw and the ways the bar opens and hides */
export interface BarWireDeps {
  /** What the bar shows and sends right now (pick.ts: the one place that works out the target) */
  plan: () => PickPlan;
  /** Draw the whole bar again (the night question comes before a call, spec 2.5) */
  redraw: () => void;
  /** The settings and the journal day are ready: wait for the opening, start one when none is due */
  ensureOpen: () => Promise<boolean>;
  /** Hide the bar; a pinned bar stays open (spec 2.5) */
  hide: () => Promise<void>;
}

/** What the redraw needs back: the call and the collector of the bar */
export interface BarWire {
  call: BarCall;
  collect: Collect;
}

/** Wire the call and the collector to the bar and return their handles for the redraw */
export function wireBar(deps: BarWireDeps): BarWire {
  // ---------- Call (P7, spec 2.4/2.5) ----------

  /**
   * The call of the bar: its target is the picker's `plan().send` – the one place that works the target out –
   * frozen at the start (the call keeps it until hang up, also across the switch time). The words that were heard
   * go into the input as a draft; the main window answers over the quick-call-* bridge (src/main/quickCall.ts).
   */
  const call = createBarCall({
    target: () => deps.plan().send,
    callCfg: () => state.config?.voice?.call,
    emit: (event, payload) => emit(event, payload),
    listen: <T>(event: string, fn: (payload: T) => void) =>
      listen<T>(event, (e) => fn(e.payload)).then(() => undefined),
    // the model shown in the bar also counts during a call; granted screen access goes along once
    extras: () => ({ choice: currentChoice(), screen: takeGrant() }),
    transcribe: (data, mime) => api.transcribe(data, mime),
    speak: (text) => speak(state.config?.voice, text, getLang()),
    stopSpeaking,
    pauseSpeaking,
    resumeSpeaking,
    draft: (text) => {
      // the draft joins what is there (rule 2a: the input keeps whatever the user typed); a broken input throws
      // and the words stay in the call, so it can hand them over again
      input.value = appendDraft(input.value, text);
      fit();
      input.focus();
    },
    surface: (ctrl, onHangUp) => createCallSurface(ctrl, onHangUp),
    place: (el) => {
      // the call bar sits above the input row, like the composer's in the main window; CallBar.dispose() takes
      // the element out again, so place(null) only refits the window
      const anchor = document.querySelector<HTMLElement>(".qrow");
      if (el && anchor) anchor.before(el);
      fit();
    },
    fallback: renderCallFallback,
    changed: () => {
      renderCallBtn(call.running());
      fit();
    },
    error: showError,
  });

  /** 📞 pressed or the quick-call event (spec 2.5): hang up while a call runs or starts – the tap ends it – else
   * start one. The night question comes first when it is due, and a blocked target is reported instead of calling
   * somewhere else (rule 2b). */
  async function callStart(): Promise<void> {
    try {
      await deps.ensureOpen();
    } catch (e) {
      // open showed the error itself; the log keeps the rejection from becoming an unhandled one
      console.warn("quick bar open failed", e);
      return; // without settings there is no target and no call
    }
    if (call.running()) {
      try {
        await call.hangUp();
      } catch (e) {
        showError(errMsg(e));
      }
      return;
    }
    const plan = deps.plan();
    if (plan.ask) {
      // the night question comes before the call (spec 2.5): the row is inline in the bar, its answer decides the day
      deps.redraw();
      showHint(t("Answer the night question first."));
      return;
    }
    if (plan.blocked) {
      showError(plan.blocked);
      return;
    }
    try {
      await call.start();
    } catch (e) {
      showError(errMsg(e));
    }
  }

  call.wire();
  callBtn.addEventListener("click", () => void callStart());
  callGoBtn.addEventListener("click", () => void call.start().catch((e) => showError(errMsg(e))));
  wireCallKeys(
    () => call.blocked(),
    () => void call.start().catch((e) => showError(errMsg(e))),
  );
  // The call's double tap (spec 2.5): Rust showed the bar and asked for a call. P7 starts or stops the call here –
  // its target comes from `plan().send`, the one place that works the target out, and the night question comes
  // first when it is due.
  listen("quick-call", () => {
    input.focus();
    // callStart showed every error itself; the log keeps the rejection from becoming an unhandled one
    void callStart().catch((e) => console.warn("quick call start failed", e));
  });

  // ---------- Collector (P8, spec 2.6) ----------

  /**
   * The collector of the bar. It holds nothing itself: the main window keeps the store (rule 2c) and answers with
   * `collector-state`; the bar only decides what Enter does and draws the row. A call never collects (spec 2.6).
   */
  const collect = createCollect({
    bar: () => cleanBar(state.config?.ui.bar),
    target: () => deps.plan().send,
    text: () => input.value,
    cleared: () => {
      input.value = "";
      fit();
    },
    // the bar closes the way a send closes it – a pinned bar stays open (spec 2.5)
    close: async () => {
      if (!state.pinned) await deps.hide();
    },
    emit: (event, payload) => emit(event, payload),
    listen: <T>(event: string, fn: (payload: T) => void) =>
      listen<T>(event, (e) => fn(e.payload)).then(() => undefined),
    attachments: () => !!state.capture || state.files.length > 0,
    note: showError,
    now: () => Date.now(),
    row: { row: collectRow, line: collectLine, send: collectSendBtn, toggle: collectToggle, list: collectList },
  });
  collect.wire();

  return { call, collect };
}
