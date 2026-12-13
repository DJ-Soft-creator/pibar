// Call mode in the main window: the phone button next to the microphone starts a spoken conversation with the session
// on screen (src/shared/call.ts) and shows its bar above the input (src/shared/callBar.ts). The call stays with that
// session until it is hung up or the session is closed; the answer is read aloud instead of "Read answers aloud".
// Wired here: ⏸/▶ while reading, the words that were heard as a draft in the input of the session, the question after
// 30 minutes in the bar, and 🎙 in the menu bar while a call runs.
import { api } from "../shared/api";
import { CallController, type AskAnswer } from "../shared/call";
import { CallBar } from "../shared/callBar";
import { errMsg, toast } from "../shared/dom";
import { getLang, t } from "../shared/i18n";
import { soundVolume } from "../shared/notifySound";
import { pauseSpeaking, resumeSpeaking, speak, stopSpeaking } from "../shared/voice";
import type { SessionTab } from "./sessionTab";
import { state } from "./state";

/** Puts the words of a call into the input of the session (chatView.ts wires appendToInput) */
export type PutDraft = (text: string) => void;

let current: { tab: SessionTab; ctrl: CallController; bar: CallBar; ending: boolean } | null = null;
let button: HTMLButtonElement | null = null;
let putDraft: PutDraft | null = null;

function render() {
  button?.classList.toggle("on", !!current);
  if (button) button.title = current ? t("Hang up") : t("Call mode: talk with this session");
}

/** 🎙 in the menu bar while a call runs – the shared indicator, next to "🖥 Pi" (src-tauri/src/lib.rs) */
function callMark(on: boolean) {
  void api.indicator("call", on).catch((e: unknown) => console.warn("call indicator failed", e));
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
  void c.ctrl.hangUp().then((ended) => {
    c.ending = false;
    // the app refused the draft: the call stays alive (the reason is shown) and can be ended again
    if (!ended) return;
    if (current === c) current = null;
    if (c.tab.call) c.tab.call = null;
    c.bar.dispose();
    callMark(false);
    render();
  });
}

async function startCall(tab: SessionTab, composer: HTMLElement) {
  if (!tab.alive) return toast(t("Pi has stopped."), "err");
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
  callMark(true);
  try {
    await ctrl.start();
  } catch (e) {
    hangUp();
    callMark(false);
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
