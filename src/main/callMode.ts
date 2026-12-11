// Call mode in the main window: the phone button next to the microphone starts a spoken conversation with the session
// on screen (src/shared/call.ts) and shows its bar above the input (src/shared/callBar.ts). The call stays with that
// session until it is hung up or the session is closed; the answer is read aloud instead of "Read answers aloud".
// What a call leaves behind (hung up or a recording that ended) goes into the input as a draft, and "🎙" marks the
// running call in the menu bar next to "🖥 Pi". Only one call runs at a time (spec 1): a call in the quick bar ends
// the one here, and setCallStartGuard lets the bar's side (quickCall.ts) end its call before one starts here.
import { api } from "../shared/api";
import { CallController } from "../shared/call";
import { CallBar } from "../shared/callBar";
import { $, errMsg, toast } from "../shared/dom";
import { getLang, t } from "../shared/i18n";
import { pauseSpeaking, resumeSpeaking, speak, stopSpeaking } from "../shared/voice";
import type { SessionTab } from "./sessionTab";
import { state } from "./state";

let current: { tab: SessionTab; ctrl: CallController; bar: CallBar } | null = null;
let button: HTMLButtonElement | null = null;
/** Ends a call that runs elsewhere before one starts here (the quick bar, src/main/quickCall.ts) */
let startGuard: (() => void) | null = null;

/** Register what happens before a call starts in this window; null = nothing (quickCall.ts sets it) */
export function setCallStartGuard(fn: (() => void) | null) {
  startGuard = fn;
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

/** "🎙" in the menu bar while a call runs (next to "🖥 Pi" when a session sees the screen) */
function markCall(on: boolean) {
  void api.indicator("call", on).catch(() => {});
}

/**
 * End the call in this window. `keepMark`: the call goes on in the quick bar, which shows "🎙" for itself – then
 * the mark stays on instead of being cleared here.
 */
export function hangUp(keepMark?: boolean) {
  const c = current;
  if (!c) return;
  current = null;
  c.tab.call = null;
  c.ctrl.hangUp();
  c.bar.dispose();
  if (!keepMark) markCall(false);
  render();
}

/**
 * Put a text at the end of the input of the session: a draft, never sent. Another session on screen? Then the text
 * stays with the session of the call and is shown when it is opened.
 */
function appendDraft(tab: SessionTab, text: string) {
  const input = $("input") as HTMLTextAreaElement | null;
  const join = (cur: string) => (cur && !/\s$/.test(cur) ? `${cur} ${text}` : cur + text);
  if (state.active === tab && input) {
    input.value = join(input.value);
    input.dispatchEvent(new Event("input")); // the input grows
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  } else tab.draft = join(tab.draft);
}

async function startCall(tab: SessionTab, composer: HTMLElement) {
  if (!tab.alive) return toast(t("Pi has stopped."), "err");
  startGuard?.(); // a call in the quick bar ends first: one microphone in the whole app (spec 1)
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
    draft: (text) => appendDraft(tab, text),
    // the question after 30 minutes is answered in the bar of the call
    ask: (question) => (bar ? bar.ask(question) : Promise.resolve("continue")),
    onChange: () => current?.ctrl === ctrl && current.bar.update(),
    onError: (msg) => toast(`${t("Call mode")}: ${msg}`, "err", 8000),
  });
  bar = new CallBar(ctrl, () => hangUp());
  current = { tab, ctrl, bar };
  tab.call = {
    answered: (answer, failed) => ctrl.answered(failed ? t("Pi could not answer.") : answer),
    closed: () => hangUp(),
  };
  composer.before(bar.el);
  render();
  markCall(true);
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
  btn.addEventListener("click", () => {
    if (current) return hangUp();
    if (!state.active) return toast(t("Open a session first."));
    void startCall(state.active, composer);
  });
  render();
}
