// Voice in the chat (tasks J1/J2): a dictation button for the input, an "improve text" button and the phone button of
// the call mode. They use the voice services of the shared settings on the server (transcribe_audio, improve_text –
// keys stay there); app_config_get tells which parts are set up (provider, apiKeySet). Not set up →
// createDictationButton/createImproveButton return null, so the chat hides its buttons. Reading an answer aloud (and
// its ⏸/▶) stands apart in readAloud.ts and is re-exported here, so the chat keeps one import.
//
// Dictation: hold the button to talk (release stops), or tap to start and tap again to stop; Esc cancels. The
// browser picks the format (iOS Safari records audio/mp4), which the server gets as the recording's MIME type.
import "./voiceInput.css";
import { api } from "@shared/api";
import { errMsg, h, toast } from "@shared/dom";
import { icon } from "@shared/icons";
import { t } from "@shared/i18n";
import { cancelRecording, DEFAULT_IMPROVE_PROMPT, isRecording, startRecording, stopRecording } from "@shared/voice";
import { apiReady } from "./readAloud";
import { loadSharedConfig, onSharedConfig, sharedConfig, type WebVoiceCfg } from "./sharedConfig";

/** Pressed longer than this = hold to talk (release stops); shorter = tap to toggle */
const HOLD_MS = 450;

// ---------------------------------------------------------------- what is set up

export function dictationReady(v: WebVoiceCfg | undefined): boolean {
  const p = v?.stt?.provider;
  if (p === "api") return apiReady(v?.stt);
  return p === "command" && !!v?.stt?.command?.trim();
}

export function improveReady(v: WebVoiceCfg | undefined): boolean {
  return !!v?.improve?.enabled && apiReady(v.improve);
}

/**
 * Buttons that depend on the settings. Before the settings are loaded a button is created hidden and shown once they
 * say it is set up; after an admin changes them, buttons still on the page follow.
 */
const tracked = new Set<{ el: HTMLElement; ready: (v: WebVoiceCfg | undefined) => boolean; born: number }>();
let tracking = false;

function track(el: HTMLElement, ready: (v: WebVoiceCfg | undefined) => boolean) {
  tracked.add({ el, ready, born: Date.now() });
  if (tracking) return;
  tracking = true;
  onSharedConfig((c) => {
    for (const x of tracked) {
      // buttons of a chat that was closed: forget them (a fresh one may not be in the page yet)
      if (!x.el.isConnected && Date.now() - x.born > 10_000) tracked.delete(x);
      else x.el.hidden = !x.ready(c.voice);
    }
  });
}

/** null = settings loaded and the part is not set up; otherwise a button (hidden until it is known) */
function gate(ready: (v: WebVoiceCfg | undefined) => boolean, el: HTMLElement): HTMLElement | null {
  const cfg = sharedConfig();
  if (cfg && !ready(cfg.voice)) return null;
  el.hidden = !cfg;
  if (!cfg) void loadSharedConfig();
  track(el, ready);
  return el;
}

// ---------------------------------------------------------------- dictation

function improvePrompt(v: WebVoiceCfg | undefined): string {
  return v?.improve?.prompt?.trim() || DEFAULT_IMPROVE_PROMPT;
}

/** A microphone button that records, transcribes and hands the text over; null = dictation not configured */
export function createDictationButton(onText: (text: string) => void): HTMLElement | null {
  const label = h("span", { class: "vi-time" });
  const btn = h(
    "button",
    {
      type: "button",
      class: "icon-btn vi-mic",
      title: t("Dictate: hold to talk, or tap to start and stop"),
      "aria-label": t("Dictation"),
    },
    icon("mic", 20, "vi-icon"),
    label,
  );
  let pressAt = 0;
  let startedByPress = false;
  let starting: Promise<boolean> | null = null;
  let timer = 0;
  let busy = false;

  const showTime = (from: number) => {
    const s = Math.floor((Date.now() - from) / 1000);
    label.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  };
  const stopUi = () => {
    clearInterval(timer);
    btn.classList.remove("rec");
    btn.setAttribute("aria-pressed", "false");
    label.textContent = "";
    document.removeEventListener("keydown", onKey, true);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== "Escape" || !isRecording()) return;
    e.preventDefault();
    e.stopPropagation();
    cancelRecording();
    stopUi();
  };

  const begin = (): Promise<boolean> =>
    startRecording()
      .then(() => {
        const from = Date.now();
        btn.classList.add("rec");
        btn.setAttribute("aria-pressed", "true");
        showTime(from);
        timer = window.setInterval(() => showTime(from), 500);
        document.addEventListener("keydown", onKey, true);
        return true;
      })
      .catch((e: unknown) => {
        const name = (e as { cause?: { name?: string } }).cause?.name;
        toast(
          name === "NotAllowedError" || name === "SecurityError"
            ? t("No access to the microphone – allow it for this page in the browser settings.")
            : errMsg(e),
          "err",
        );
        return false;
      });

  const finish = async () => {
    if (starting && !(await starting)) return;
    if (!isRecording()) return;
    stopUi();
    busy = true;
    btn.classList.add("busy");
    try {
      const rec = await stopRecording();
      if (!rec) {
        toast(t("Recording too short."));
        return;
      }
      let text = await api.transcribe(rec.data, rec.mime);
      const v = sharedConfig()?.voice;
      if (text && improveReady(v) && v?.improve?.afterDictation) {
        try {
          text = await api.improveText(text, improvePrompt(v));
        } catch (e) {
          toast(`${t("Text improvement")}: ${errMsg(e)}`, "err");
        }
      }
      if (text.trim()) onText(text.trim());
      else toast(t("Nothing recognised."));
    } catch (e) {
      toast(`${t("Dictation")}: ${errMsg(e)}`, "err");
    } finally {
      busy = false;
      btn.classList.remove("busy");
    }
  };

  btn.addEventListener("pointerdown", (e) => {
    if (busy || e.button > 0) return;
    // keep the focus (and the iPhone keyboard) in the input
    e.preventDefault();
    pressAt = Date.now();
    startedByPress = !isRecording() && !starting;
    if (startedByPress) {
      starting = begin().finally(() => (starting = null));
    }
  });
  btn.addEventListener("pointerup", () => {
    if (busy || (!isRecording() && !starting)) return;
    // a short tap that started the recording keeps it running until the next tap
    if (startedByPress && Date.now() - pressAt < HOLD_MS) return;
    void finish();
  });
  btn.addEventListener("mousedown", (e) => e.preventDefault());
  // keyboard (Enter/Space) has no pointer events: toggle
  btn.addEventListener("click", (e) => {
    if (e.detail !== 0 || busy) return;
    if (isRecording()) void finish();
    else starting ??= begin().finally(() => (starting = null));
  });
  btn.addEventListener("contextmenu", (e) => e.preventDefault());
  return gate(dictationReady, btn);
}

// ---------------------------------------------------------------- call mode

/** Phone button that starts or ends a call with the session (call.ts); null = dictation not configured */
export function createCallButton(onClick: () => void): HTMLElement | null {
  const btn = h(
    "button",
    { type: "button", class: "icon-btn vi-call", title: t("Call mode: talk with this session"), "aria-label": t("Call mode") },
    icon("phone", 20),
  );
  btn.addEventListener("mousedown", (e) => e.preventDefault());
  btn.addEventListener("click", onClick);
  return gate(dictationReady, btn);
}

// ---------------------------------------------------------------- improve

/** Button that rewrites the input's text with the second LLM; null = text improvement not configured */
export function createImproveButton(input: HTMLTextAreaElement | HTMLInputElement): HTMLElement | null {
  const btn = h(
    "button",
    { type: "button", class: "icon-btn vi-improve", title: t("Improve the text with the second LLM"), "aria-label": t("Text improvement") },
    icon("sparkle", 20),
  );
  btn.addEventListener("mousedown", (e) => e.preventDefault());
  btn.addEventListener("click", () => {
    const text = input.value.trim();
    if (!text || btn.classList.contains("busy")) return;
    btn.classList.add("busy");
    api
      .improveText(text, improvePrompt(sharedConfig()?.voice))
      .then((better) => {
        input.value = better;
        input.dispatchEvent(new Event("input", { bubbles: true }));
      })
      .catch((e: unknown) => toast(`${t("Text improvement")}: ${errMsg(e)}`, "err"))
      .finally(() => btn.classList.remove("busy"));
  });
  return gate(improveReady, btn);
}

// ---------------------------------------------------------------- read aloud

/** Reading aloud (readAloud.ts): the answer, and ⏸/▶ for the call mode of a running call */
export {
  canSpeak,
  isSpeechPaused,
  isSpeaking,
  pauseSpeaking,
  resumeSpeaking,
  speakReady,
  speakText,
  stopSpeaking,
  unlockAudio,
} from "./readAloud";
