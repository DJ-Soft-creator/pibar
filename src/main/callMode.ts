// Call mode in the main window: the phone button next to the microphone starts a spoken conversation with the session
// on screen (src/shared/call.ts) and shows its bar above the input (src/shared/callBar.ts). The call stays with that
// session until it is hung up or the session is closed; the answer is read aloud instead of "Read answers aloud".
// While a call runs the menu bar shows "🎙" (callSlot.ts: one call at a time, a call of the quick bar ends when this one
// starts and the other way round); what was said when the call is hung up while recording (or a recording is stopped
// for lack of an answer) lands in the input field of the session as a draft.
import { api } from "../shared/api";
import { CallController } from "../shared/call";
import { CallBar } from "../shared/callBar";
import { joinDraft } from "../shared/callSegments";
import { errMsg, toast } from "../shared/dom";
import { getLang, t } from "../shared/i18n";
import { pauseSpeaking, resumeSpeaking, speak, stopSpeaking } from "../shared/voice";
import { claimCall, registerCaller, releaseCall } from "./callSlot";
import type { SessionTab } from "./sessionTab";
import { state } from "./state";

let current: { tab: SessionTab; ctrl: CallController; bar: CallBar } | null = null;
let button: HTMLButtonElement | null = null;
let input: HTMLTextAreaElement | null = null;

/** Add text to the input of a session: the field on screen if it is the active one, else the session's parked draft */
function appendDraft(tab: SessionTab, text: string) {
  if (state.active === tab && input) {
    input.value = joinDraft(input.value, text);
    input.dispatchEvent(new Event("input")); // grows the field and enables the send button
  } else tab.draft = joinDraft(tab.draft, text);
}

function render() {
  button?.classList.toggle("on", !!current);
  if (button) button.title = current ? t("Hang up") : t("Call mode: talk with this session");
}

/** Show the phone button when dictation is set up (no call can run without it) */
export function showCallButton(btn: HTMLButtonElement) {
  btn.hidden = !state.config.voice || state.config.voice.stt.provider === "off";
  render();
}

export function inCall(): boolean {
  return !!current;
}

export function hangUp() {
  const c = current;
  if (!c) return;
  current = null;
  c.tab.call = null;
  c.ctrl.hangUp();
  c.bar.dispose();
  releaseCall("main");
  render();
}
registerCaller("main", hangUp);

async function startCall(tab: SessionTab, composer: HTMLElement) {
  if (!tab.alive) return toast(t("Pi has stopped."), "err");
  claimCall("main"); // one call at a time: a call of the quick bar ends
  const voice = state.config.voice;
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
    draft: (text, hint) => {
      appendDraft(tab, text);
      toast(hint);
    },
    onChange: () => current?.ctrl === ctrl && current.bar.update(),
    onError: (msg) => toast(`${t("Call mode")}: ${msg}`, "err", 8000),
  });
  const bar = new CallBar(ctrl, hangUp);
  current = { tab, ctrl, bar };
  tab.call = {
    answered: (answer, failed) => ctrl.answered(failed ? t("Pi could not answer.") : answer),
    closed: hangUp,
  };
  composer.before(bar.el);
  render();
  try {
    await ctrl.start();
  } catch (e) {
    hangUp();
    toast(
      `${t("No access to the microphone (System Settings → Privacy & Security → Microphone).")} ${errMsg(e)}`,
      "err",
      8000,
    );
  }
}

/** Phone button: start a call with the session on screen, or hang up */
export function wireCallButton(btn: HTMLButtonElement, composer: HTMLElement) {
  button = btn;
  input = composer.querySelector<HTMLTextAreaElement>("#input");
  btn.addEventListener("click", () => {
    if (current) return hangUp();
    if (!state.active) return toast(t("Open a session first."));
    void startCall(state.active, composer);
  });
  render();
}
