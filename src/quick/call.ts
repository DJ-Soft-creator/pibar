// A call in the quick bar (spec 2.4/2.5): 📞 and the call shortcut (ui.bar.callTap, event "quick-call") start a call
// with the target the bar shows – after the night question when it is due, resolved once when the call starts and
// kept until it hangs up. The controller and its bar are the shared ones (src/shared/call.ts, callBar.ts) with all
// the controls of 2.4; what a call leaves behind goes into the input as a draft. The words go to the main window
// (src/main/quickCall.ts), which sends them without coming forward and gives Pi's answer back to be read aloud
// here; "🎙" in the menu bar marks the running call.
import { emit, listen } from "@tauri-apps/api/event";
import { api, QuickTarget } from "../shared/api";
import { callTap, heldTarget, joinDraft, micBlocked } from "../shared/barCall";
import { CallController } from "../shared/call";
import { CallBar } from "../shared/callBar";
import { errMsg, h } from "../shared/dom";
import { getLang, t } from "../shared/i18n";
import { pauseSpeaking, resumeSpeaking, speak, stopSpeaking } from "../shared/voice";
import { callBtn, input, nightKeep, nightRow, qbar, showError } from "./dom";
import { afterNightAnswer, nightPending, renderNight, resolveTarget } from "./targets";
import { fit } from "./size";
import { S } from "./state";

/** The call that runs in the bar; its target lives in S.callTarget (spec 1: it holds until the call hangs up) */
interface Running {
  id: number;
  ctrl: CallController;
  bar: CallBar;
  /** The call bar grows (the question after 30 minutes, a note): the window follows its height */
  watch: ResizeObserver;
}
let run: Running | null = null;
let seq = 0;
/** A start that audio blocked because it had no user gesture: the big button starts it again from a real click */
let fallback: HTMLButtonElement | null = null;
/** The call shortcut arrived before the bar had its target list: start it as soon as the bar is ready */
let asked = false;
/** Does the bar have its config and target list right now (refresh() is done)? */
let shown = false;

/** Is a call running in the bar? The bar must not close on a focus loss then (spec 2.5, index.ts stayOpen) */
export function callRunning(): boolean {
  return !!run;
}

/** 📞 in the bar: only while dictation is set up, a call cannot run without it (like the main window's button) */
export function renderCallButton() {
  const voice = S.config?.voice;
  callBtn.hidden = !voice || voice.stt.provider === "off";
  callBtn.classList.toggle("on", !!run);
  callBtn.title = run ? t("Hang up") : t("Call: talk with this target");
}

/**
 * 📞 or the call shortcut: hang up a running call, otherwise start one (spec 2.5). `gesture`: the start came from
 * a click – a start from Rust (the shortcut) has none and may be blocked by WKWebView.
 */
export function toggleCall(gesture: boolean) {
  if (callTap(!!run) === "hang-up") return hangUp();
  if (!S.config) return; // the bar has no config yet: nothing to resolve the target from
  void startCall(gesture);
}

/** The bar is opening (index.ts quick-show): its target list comes with refresh(), so a call shortcut waits, and a
 *  call that waited for the night question during an earlier visit does not start now */
export function barShowing() {
  shown = false;
  afterNightAnswer(null);
}

/** refresh() is done and the bar shows its target list: a call shortcut that arrived meanwhile starts now */
export function onBarShown() {
  shown = true;
  if (!asked) return;
  asked = false;
  toggleCall(false); // the shortcut: no user gesture for the microphone
}

/**
 * Start a call: the night question comes first when it is due (spec 2.2 – its answer decides the journal day),
 * then the target is resolved once. `gesture`: the start came from a click; without one WKWebView may block the
 * microphone, and then a big button starts the call (spec 2.5 "Start ohne Klick").
 */
async function startCall(gesture: boolean) {
  if (run) return;
  if (nightPending()) {
    renderNight();
    nightKeep.focus();
    afterNightAnswer(() => void startCall(gesture)); // answerNight() calls back with the day decided
    return;
  }
  const target = callTarget();
  if (!target) return showError(t("Choose a session in the bar first."));
  begin(target, gesture);
}

/** The target of the call: the one it resolved when it started, or – while no call runs – the one the bar shows */
function callTarget(): QuickTarget | null {
  return heldTarget(S.callTarget, resolveTarget);
}

/** Open the microphone and put the call bar into the bar; the main window hears about it once it really runs */
function begin(target: QuickTarget, gesture: boolean) {
  const id = ++seq;
  S.callTarget = target;
  hideStartButton(); // the button of a blocked start is not needed any more
  let bar: CallBar | null = null;
  const ctrl = new CallController(S.config?.voice?.call, {
    // the main window sends the message to the session of the target and never comes forward
    send: async (text) => {
      await emit("quick-call-send", { id, text });
      return true;
    },
    transcribe: (data, mime) => api.transcribe(data, mime),
    speak: (text) => speak(S.config?.voice, text, getLang()),
    stopSpeaking,
    pauseSpeaking,
    resumeSpeaking,
    draft: appendDraft,
    // the question after 30 minutes is answered in the bar of the call (spec 2.4)
    ask: (question) => (bar ? bar.ask(question) : Promise.resolve("continue")),
    onChange: () => {
      if (run?.ctrl === ctrl) bar?.update();
    },
    onError: (msg) => showError(`${t("Call mode")}: ${msg}`),
  });
  bar = new CallBar(ctrl, () => hangUp()); // ✕ in the call bar
  qbar.insertBefore(bar.el, nightRow);
  // the call bar is a new row and grows with the question after 30 minutes: the window height follows it
  const watch = new ResizeObserver(() => fit());
  watch.observe(bar.el);
  run = { id, ctrl, bar, watch };
  render();
  ctrl
    .start()
    .then(() => {
      if (run?.ctrl !== ctrl) return;
      markCall(true);
      void emit("quick-call-start", { id, target }).catch(() => {});
    })
    .catch((e: unknown) => {
      if (run?.ctrl !== ctrl) return;
      hangUp();
      // blocked without a user gesture (the shortcut): a real click on the big button starts the call (spec 2.5)
      if (micBlocked(e) && !gesture) showStartButton(() => begin(target, true));
      else showError(micText(e));
    });
}

/** What a call leaves behind (hung up while recording, or a recording that ended) goes to the end of the input as
 *  a draft, never as a message (spec 2.4) */
function appendDraft(text: string) {
  input.value = joinDraft(input.value, text);
  fit();
  input.focus();
}

/**
 * End the call: ✕ in the call bar, the shortcut again, or the session of the call closed. `taken`: a call in the
 * main window took the microphone – then "🎙" belongs to it and the bar only says so.
 */
function hangUp(taken?: boolean) {
  const cur = run;
  if (!cur) return;
  run = null;
  S.callTarget = null;
  hideStartButton();
  cur.watch.disconnect();
  cur.ctrl.hangUp(); // what was recorded lies in the input as a draft
  cur.bar.dispose();
  if (taken) showError(t("Another call ended"));
  else {
    markCall(false);
    void emit("quick-call-stop", { id: cur.id }).catch(() => {});
  }
  render();
}

/** The button that starts a call whose start audio blocked: Enter and Space work too (it has the focus) */
function showStartButton(retry: () => void) {
  hideStartButton();
  fallback = h(
    "button",
    { type: "button", class: "qcall-start", onclick: () => (hideStartButton(), retry()) },
    `📞 ${t("Start call")}`,
  );
  qbar.insertBefore(fallback, nightRow);
  fallback.focus();
  fit();
}

function hideStartButton() {
  fallback?.remove();
  fallback = null;
}

/** "🎙" in the menu bar while a call runs, next to "🖥 Pi" (the main window shows it for its own calls) */
function markCall(on: boolean) {
  void api.indicator("call", on).catch(() => {});
}

/** Why the microphone did not open: the usual macOS permission problem, or whatever the call was told */
function micText(e: unknown): string {
  return micBlocked(e)
    ? `${t("No access to the microphone (System Settings → Privacy & Security → Microphone).")} ${errMsg(e)}`
    : `${t("Call mode")}: ${errMsg(e)}`;
}

/** Everything the bar shows about the call: the 📞 button and the window height (the call bar is a new row) */
function render() {
  renderCallButton();
  fit();
}

/** Wiring of the call in the bar: the 📞 button, the call shortcut and what the main window reports back */
export function wireCall() {
  callBtn.addEventListener("click", () => toggleCall(true)); // a click: the microphone is allowed
  // the call shortcut (ui.bar.callTap) showed the bar and asked for a call: it starts once the bar knows its target
  void listen("quick-call", () => {
    asked = true;
    if (shown) onBarShown();
  });
  // Pi answered in the session of the call: read it aloud here (src/main/quickCall.ts)
  void listen<{ id: number; text: string; failed: boolean }>("quick-call-answer", (e) => {
    const p = e.payload;
    if (!run || run.id !== p.id) return;
    run.ctrl.answered(p.failed ? t("Pi could not answer.") : p.text);
  });
  // the session of the call is closed, a call in the main window took the microphone, or sending failed: the call
  // ends here and shows what the main window said (it is in the background)
  void listen<{ id: number; reason: "closed" | "taken" | "error"; note?: string }>("quick-call-closed", (e) => {
    const p = e.payload;
    if (!run || run.id !== p.id) return;
    hangUp(p.reason === "taken");
    if (p.note) showError(p.note);
  });
}
