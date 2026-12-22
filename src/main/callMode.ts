// Call mode in the main window: the phone button next to the microphone starts a spoken conversation with the session
// on screen (src/shared/call.ts) and shows its bar above the input (src/shared/callBar.ts). The call stays with that
// session until it is hung up or the session is closed; the answer is read aloud instead of "Read answers aloud".
// Wired here: ⏸/▶ while reading, the words that were heard as a draft in the input of the session, the question after
// 30 minutes in the bar, and 🎙 in the menu bar while a call runs. One call app-wide (spec 2.4): the quick bar's
// call (src/quick/call.ts via src/main/quickCall.ts) ends a running call here, and this window's own start ends
// the bar's call – quickCall.ts sets the `barCallOn` flag with setBarCall, so the 🎙 covers both surfaces.
import { emitTo } from "@tauri-apps/api/event";
import { api } from "../shared/api";
import { CallController, type AskAnswer } from "../shared/call";
import { CallBar } from "../shared/callBar";
import { errMsg, toast } from "../shared/dom";
import { getLang, t } from "../shared/i18n";
import { soundVolume } from "../shared/notifySound";
import { QuickCallEvent } from "../shared/quickCall";
import { pauseSpeaking, resumeSpeaking, speak, stopSpeaking } from "../shared/voice";
import type { SessionTab } from "./sessionTab";
import { state } from "./state";

/** Puts the words of a call into the input of the session (chatView.ts wires appendToInput) */
export type PutDraft = (text: string) => void;

let current: { tab: SessionTab; ctrl: CallController; bar: CallBar; ending: boolean } | null = null;
let button: HTMLButtonElement | null = null;
let putDraft: PutDraft | null = null;
/** The quick bar's call runs (quickCall.ts): the 🎙 covers it too, and this window's start ends it (spec 2.4) */
let barCallOn = false;

function render() {
  button?.classList.toggle("on", !!current);
  if (button) button.title = current ? t("Hang up") : t("Call mode: talk with this session");
}

/** 🎙 in the menu bar while ANY call runs – the shared indicator, next to "● Screen" (src-tauri/src/lib.rs) */
function callMark() {
  void api.indicator("call", !!current || barCallOn).catch((e: unknown) => console.warn("call indicator failed", e));
}

/** The quick bar's call started or ended (quickCall.ts): the flag and the 🎙 follow it (one call app-wide) */
export function setBarCall(on: boolean) {
  barCallOn = on;
  callMark();
}

/** Show the phone button when dictation is set up (no call can run without it) */
export function showCallButton(btn: HTMLButtonElement) {
  btn.hidden = !state.config.voice || state.config.voice.stt.provider === "off";
  render();
}

export function inCall(): boolean {
  return !!current;
}

/** Hang up: the words that were heard go into the input first, the call is torn down after that (rule 2a) */
export function hangUp() {
  const c = current;
  if (!c || c.ending) return;
  c.ending = true;
  // only the tab hook of THIS call goes away: a newer call of the same session (the quick bar's, quickCall.ts)
  // may have taken it over while the draft is being transcribed
  const hook = c.tab.call;
  void c.ctrl.hangUp().then((ended) => {
    c.ending = false;
    // the app refused the draft: the call stays alive (the reason is shown) and can be ended again
    if (!ended) return;
    if (current === c) current = null;
    if (c.tab.call === hook) c.tab.call = null;
    c.bar.dispose();
    callMark();
    render();
  });
}

async function startCall(tab: SessionTab, composer: HTMLElement) {
  if (!tab.alive) return toast(t("Pi has stopped."), "err");
  // one call app-wide (spec 2.4): the bar's call ends before this one starts. quick-call-stop reaches the bar
  // exactly once – the flag goes away with its quick-call-end, and the bar never answers with a stop of its own.
  if (barCallOn) {
    await emitTo("quick", QuickCallEvent.stop).catch((e: unknown) =>
      toast(`${t("Call mode")}: ${errMsg(e)}`, "err", 8000),
    );
  }
  const voice = state.config.voice;
  let bar: CallBar | null = null;
  const ctrl: CallController = new CallController(voice?.call, {
    send: async (text) => {
      if (!tab.alive) {
        hangUp();
        return false;
      }
      await tab.send(text);
      return true;
    },
    transcribe: (data, mime) => api.transcribe(data, mime),
    speak: (text) => speak(state.config.voice, text, getLang()),
    stopSpeaking,
    pauseSpeaking,
    resumeSpeaking,
    draft: (text) => {
      if (state.active === tab) {
        if (!putDraft) throw new Error(t("The input of the session is not available."));
        putDraft(text);
        return;
      }
      // the session is in the background: it keeps the words as its draft until it is shown again
      tab.draft = tab.draft.trim() ? `${tab.draft} ${text}` : text;
    },
    // no bar (the session was closed) means no answer: the recording ends and its text becomes a draft
    ask: (text) => (bar ? bar.ask(text) : Promise.resolve("end" as AskAnswer)),
    onChange: () => current?.ctrl === ctrl && current.bar.update(),
    onError: (msg) => toast(`${t("Call mode")}: ${msg}`, "err", 8000),
  });
  const barEl = new CallBar(ctrl, hangUp, { soundVolume: () => soundVolume(state.config.ui.notifySoundVolume) });
  bar = barEl;
  current = { tab, ctrl, bar: barEl, ending: false };
  tab.call = {
    answered: (answer, failed) => ctrl.answered(failed ? t("Pi could not answer.") : answer),
    closed: hangUp,
  };
  composer.before(barEl.el);
  render();
  callMark();
  try {
    await ctrl.start();
  } catch (e) {
    hangUp();
    callMark();
    toast(
      `${t("No access to the microphone (System Settings → Privacy & Security → Microphone).")} ${errMsg(e)}`,
      "err",
      8000,
    );
  }
}

/** Phone button: start a call with the session on screen, or hang up */
export function wireCallButton(btn: HTMLButtonElement, composer: HTMLElement, put: PutDraft) {
  button = btn;
  putDraft = put;
  btn.addEventListener("click", () => {
    if (current) return hangUp();
    if (!state.active) return toast(t("Open a session first."));
    void startCall(state.active, composer);
  });
  render();
}
