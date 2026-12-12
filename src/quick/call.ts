// The phone in the quick bar (spec 2.4/2.5): the 📞 button and the call shortcut (double tap, `quick-call` from Rust)
// start a call with the target the bar shows, the bar of the call (src/shared/callBar.ts) sits under the input, and the
// bar can be hidden while the call goes on (it never closes by itself during a call, see `callActive`). The microphone,
// the voice and the controller live in this window; what was said goes to the main window (src/main/quickCall.ts, events
// in src/shared/quickCall.ts), which sends it without coming to the front and hands Pi's answer back to be read aloud.
// The target is worked out once when the call starts and kept until hang-up. A draft (hang-up while recording, "still
// there?" unanswered) lands in the input of the bar. The decisions are pure and live in src/shared/quickCall.ts.
import { emit, listen } from "@tauri-apps/api/event";
import { api, type VoiceCfg } from "../shared/api";
import type { QuickTarget } from "../shared/api";
import type { Choice } from "../shared/barView";
import { CallController, type CallHost } from "../shared/call";
import { CallBar } from "../shared/callBar";
import { joinDraft } from "../shared/callSegments";
import { errMsg } from "../shared/dom";
import { getLang, t } from "../shared/i18n";
import {
  Acks,
  type BarCallState,
  CALL_EVENTS,
  type CallAck,
  type CallAnswer,
  type CallBegin,
  type CallClosed,
  type CallEnd,
  type CallSend,
  shortcutAction,
  startFailure,
  startGate,
} from "../shared/quickCall";
import { isRecording, pauseSpeaking, resumeSpeaking, speak, stopSpeaking } from "../shared/voice";
import { modelFields } from "./models";
import { $, bar, input, micBtn } from "./state";
import { explain } from "./submit";
import { noteSend, onNightAnswered, prepareSend } from "./targets";
import { fit, showError, showNote } from "./window";

const callBtn = $("q-call") as HTMLButtonElement;
const holder = $("q-call-bar");
const goBtn = $("q-call-go") as HTMLButtonElement;

/** The call that runs (or is starting) */
let call: BarCall | null = null;
/** A start is under way: the target is being worked out, the audio checked, the main window asked */
let starting = false;
/** The big "Start call" button waits for a click */
let needClick = false;
/** The night question is open and the call starts when it is answered */
let pendingStart = false;

class BarCall {
  readonly id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  readonly acks = new Acks(this.id);
  readonly ctrl: CallController;
  readonly bar: CallBar;
  /** The microphone is open and the call listens */
  ready = false;
  private shape = "";
  private noted = false;

  /**
   * `target` is worked out when the call starts (the journal day in it too) and goes with every message; `fields`
   * (model, thinking, preset) only with the first one – an existing session keeps its own model.
   */
  constructor(
    private target: QuickTarget,
    private choice: Choice,
    private fields: ReturnType<typeof modelFields> | null,
  ) {
    this.ctrl = new CallController(bar.config?.voice?.call, this.host());
    this.bar = new CallBar(this.ctrl, () => hangUpCall());
  }

  /** Ask the main window (it ends its own call, pins the open session for "active") and wait for its answer */
  begin(): Promise<CallAck> {
    return this.request(CALL_EVENTS.begin, (head): CallBegin => ({ ...head, target: this.target }));
  }

  /** Put the bar of the call in the window and open the microphone */
  async open() {
    holder.replaceChildren(this.bar.el);
    holder.hidden = false;
    input.blur(); // Space talks in push-to-talk, which a focused text field would take
    fit();
    await this.ctrl.start();
    this.ready = true;
  }

  private request<T extends { id: string; seq: number }>(
    event: string,
    make: (head: { id: string; seq: number }) => T,
  ) {
    const { seq, reply } = this.acks.next();
    emit(event, make({ id: this.id, seq })).catch((e) =>
      this.acks.settle({ id: this.id, seq, ok: false, error: errMsg(e) }),
    );
    return reply;
  }

  private async sendText(text: string): Promise<boolean> {
    if (!this.noted) {
      this.noted = true;
      noteSend(this.choice); // the session the first message really goes to becomes the bar's last one
    }
    const f = this.fields;
    const ack = await this.request(CALL_EVENTS.send, (head): CallSend => ({
      ...head,
      target: this.target,
      text,
      model: f?.model ?? null,
      thinking: f?.thinking ?? null,
      preset: f?.preset ?? null,
    }));
    if (ack.ok) {
      this.fields = null;
      return true;
    }
    if (call === this && ack.error) showError(ack.error);
    return false;
  }

  private changed() {
    if (call !== this) return;
    this.bar.update();
    const c = this.ctrl;
    const shape = `${c.phase}|${c.mode}|${c.asking}|${c.answerHeld}`;
    if (shape === this.shape) return;
    this.shape = shape;
    fit(); // the bar may need another line (the "still there?" question, the buttons of push-to-talk)
  }

  private host(): CallHost {
    return {
      send: (text) => this.sendText(text),
      transcribe: (data, mime) => api.transcribe(data, mime),
      speak: (text) => speak(bar.config?.voice, text, getLang()),
      stopSpeaking,
      pauseSpeaking,
      resumeSpeaking,
      draft: keepDraft,
      onChange: () => this.changed(),
      onError: (msg) => showError(`${t("Call mode")}: ${msg}`),
    };
  }
}

/** Text of a call that was not sent goes into the input of the bar; the next opening keeps it instead of selecting it */
function keepDraft(text: string, hint: string) {
  input.value = joinDraft(input.value, text);
  bar.restored = true;
  input.dispatchEvent(new Event("input")); // grows the field
  showNote(hint);
}

function syncButton() {
  callBtn.classList.toggle("on", !!call);
  callBtn.title = call ? t("Hang up") : t("Start a call with the chosen session");
}

/** Must the bar stay open although it lost the focus? A call is starting or running – also when the bar is not pinned */
export function callActive(): boolean {
  return !!call || starting;
}

/** The 📞 button follows whether dictation is set up (a call cannot work without it) */
export function showCallButton(voice: VoiceCfg | undefined) {
  callBtn.hidden = !voice || voice.stt.provider === "off";
  syncButton();
}

function hideGo() {
  if (!needClick) return;
  needClick = false;
  goBtn.hidden = true;
  fit();
}

function showGo() {
  needClick = true;
  goBtn.hidden = false;
  showNote(t("The shortcut cannot start the audio – click to start the call."));
  fit();
  goBtn.focus();
}

/** The bar opened again: what a start waited for (the night answer, a click) is not asked for any more */
export function cancelCallPrompt() {
  pendingStart = false;
  hideGo();
}

/** Does the audio start without a click? (A new audio context stays "suspended" where WebKit wants a gesture.) */
async function audioRuns(): Promise<boolean> {
  const AC =
    window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AC) return true; // the start itself says what is missing
  const ctx = new AC();
  try {
    await Promise.race([ctx.resume(), new Promise((done) => setTimeout(done, 300))]);
    return ctx.state === "running";
  } catch {
    return false;
  } finally {
    void ctx.close().catch(() => {});
  }
}

/** Hang up: what was said while recording becomes a draft in the input; the main window is told */
export function hangUpCall(note?: string) {
  const c = call;
  if (!c) return;
  call = null;
  c.ctrl.hangUp();
  c.acks.failAll(t("Call ended"));
  c.bar.dispose();
  holder.hidden = true;
  micBtn.disabled = false;
  syncButton();
  emit(CALL_EVENTS.end, { id: c.id } satisfies CallEnd).catch(() => {});
  if (note) showNote(note);
  if (document.hasFocus()) input.focus();
  fit();
}

/** Start a call with the target the bar shows. `viaClick`: the start comes from a click, so the audio may start. */
async function startCall(viaClick: boolean) {
  if (call || starting) return;
  if (callBtn.hidden) return showError(t("Calls need dictation: set it up in Settings → Voice."));
  if (isRecording() || micBtn.classList.contains("busy")) return showError(t("Finish the dictation first."));
  starting = true;
  hideGo();
  try {
    const prep = await prepareSend();
    if ("block" in prep) {
      pendingStart = prep.block === "night"; // the answer to the question starts the call
      return explain(prep.block);
    }
    pendingStart = false;
    if (startGate(viaClick, viaClick || (await audioRuns())) === "need-click") return showGo();
    const c = new BarCall(prep.target, prep.choice, modelFields());
    call = c;
    micBtn.disabled = true; // one microphone: no dictation during a call
    syncButton();
    const ack = await c.begin();
    if (call !== c) return; // hung up meanwhile
    if (!ack.ok) {
      hangUpCall();
      return showError(ack.error ?? t("The main window did not answer."));
    }
    try {
      await c.open();
    } catch (e) {
      hangUpCall();
      if (startFailure(viaClick) === "need-click") showGo();
      else
        showError(
          `${t("No access to the microphone (System Settings → Privacy & Security → Microphone).")} ${errMsg(e)}`,
        );
    }
  } catch (e) {
    showError(errMsg(e));
  } finally {
    starting = false;
  }
}

function callState(): BarCallState {
  if (call) return call.ready ? "calling" : "starting";
  if (starting) return "starting";
  if (needClick) return "need-click";
  return pendingStart ? "waiting" : "idle";
}

/** The call shortcut (`quick-call`, the bar is shown already): hang up a running call, else start one */
export function onCallShortcut() {
  const action = shortcutAction(callState());
  if (action === "hang-up") hangUpCall();
  else if (action === "start") void startCall(false);
}

/** Buttons and the events of the main window (once, at start) */
export function wireCall() {
  callBtn.addEventListener("click", () => (call ? hangUpCall() : void startCall(true)));
  goBtn.addEventListener("click", () => void startCall(true));
  onNightAnswered(() => {
    if (!pendingStart) return;
    pendingStart = false;
    void startCall(true); // the answer was a click
  });
  listen<CallAck>(CALL_EVENTS.ack, (e) => call?.acks.settle(e.payload)).catch(() => {});
  listen<CallAnswer>(CALL_EVENTS.answer, (e) => {
    if (call?.id === e.payload.id) call.ctrl.answered(e.payload.failed ? t("Pi could not answer.") : e.payload.answer);
  }).catch(() => {});
  listen<CallClosed>(CALL_EVENTS.closed, (e) => {
    if (call?.id !== e.payload.id) return;
    hangUpCall(e.payload.reason === "other" ? t("Other call ended") : t("The session was closed – call ended."));
  }).catch(() => {});
  // a reload of the window (new language) must not leave the main window with a call that has no microphone
  window.addEventListener("pagehide", () => hangUpCall());
  syncButton();
}
