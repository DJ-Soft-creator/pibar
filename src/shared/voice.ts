// Voice in both windows: record (microphone) → text (Rust: voice.rs), optional improvement by a second LLM,
// and reading answers aloud (system voice or API). The settings live in AppConfig.voice.
import { api, VoiceCfg } from "./api";
import { h, toast, errMsg } from "./dom";
import { t } from "./i18n";
import { levelAudio, voiceVolume } from "./loudness";
import { PauseMark, sentenceStart } from "./speechPause";
import { toWav } from "./wav";

/** Prompt for the text improvement when none is set */
export const DEFAULT_IMPROVE_PROMPT =
  "You improve texts before they are sent to an AI coding agent. Fix spelling, grammar and punctuation, remove " +
  "filler words and repetitions from dictation, and make the request clear and precise. Keep the language, the " +
  "meaning, all technical terms, names, paths and code exactly. Do not answer the text and do not add anything. " +
  "Return only the improved text.";

// ---------- Recording ----------

let stream: MediaStream | null = null;
let recorder: MediaRecorder | null = null;
let chunks: Blob[] = [];

export function isRecording(): boolean {
  return !!recorder && recorder.state === "recording";
}

function pickMime(): string {
  for (const m of ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg"])
    if (typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported?.(m)) return m;
  return "";
}

export async function startRecording() {
  if (isRecording()) return;
  if (!navigator.mediaDevices?.getUserMedia) throw new Error(t("Microphone not available in this window."));
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch (e) {
    const err = new Error(
      `${t("No access to the microphone (System Settings → Privacy & Security → Microphone).")} ${String(e)}`,
    );
    (err as Error & { cause?: unknown }).cause = e;
    throw err;
  }
  const mime = pickMime();
  recorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
  chunks = [];
  recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  recorder.start(250);
}

function release() {
  stream?.getTracks().forEach((tr) => tr.stop());
  stream = null;
  recorder = null;
}

/** Stop and return the recording as base64; null if nothing was recorded */
export function stopRecording(): Promise<{ data: string; mime: string } | null> {
  const rec = recorder;
  if (!rec) return Promise.resolve(null);
  return new Promise((resolve, reject) => {
    rec.onstop = async () => {
      const mime = rec.mimeType || "audio/mp4";
      release();
      const raw = new Blob(chunks, { type: mime });
      chunks = [];
      if (raw.size < 800) return resolve(null);
      try {
        // as WAV: whisper.cpp and similar servers read nothing else
        const blob = await toWav(raw);
        resolve({ data: await toBase64(blob), mime: blob.type || mime });
      } catch (e) {
        reject(e);
      }
    };
    rec.stop();
  });
}

export function cancelRecording() {
  if (!recorder) return;
  recorder.onstop = null;
  try {
    recorder.stop();
  } catch {
    /* already stopped */
  }
  chunks = [];
  release();
}

function toBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(",")[1] ?? "");
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

// ---------- Text improvement ----------

export function improve(voice: VoiceCfg | undefined, text: string): Promise<string> {
  return api.improveText(text, voice?.improve.prompt.trim() || DEFAULT_IMPROVE_PROMPT);
}

// ---------- Read aloud ----------

let audio: HTMLAudioElement | null = null;
let speakingId = 0;
/** ⏸ holds the reading: a pause we asked for is not the end of the reading (see speak) */
const held = new PauseMark();
/** The resolving function of the reading that runs (stopSpeaking and a finished sentence use it) */
let finishSpeak: (() => void) | null = null;
/** The utterance that is spoken now: an older one was superseded by a restart */
let utterance: SpeechSynthesisUtterance | null = null;
/** What the system voice reads: the text, its language, the voice, and the character it is at */
let spoken = { text: "", lang: "en", voice: "", volume: 1 };
let spokenAt = 0;

export function isSpeaking(): boolean {
  return !!audio || (typeof speechSynthesis !== "undefined" && speechSynthesis.speaking);
}

/** True while the reading is held by ⏸ */
export function isSpeechPaused(): boolean {
  if (audio) return audio.paused;
  return typeof speechSynthesis !== "undefined" && speechSynthesis.paused;
}

/** ⏸: the reading holds where it is – the audio element or speechSynthesis, and the call knows it is not finished */
export function pauseSpeaking() {
  if (!isSpeaking()) return;
  held.pause();
  // only the voice that reads is paused: the system voice and the audio element are not both running
  if (audio) audio.pause();
  else if (typeof speechSynthesis !== "undefined") speechSynthesis.pause();
}

/** ▶: the reading goes on where it held. WebKit often ignores resume(), so the sentence is read again (known flaw) */
export function resumeSpeaking() {
  held.resume();
  if (audio) {
    void audio.play().catch((e: unknown) => {
      stopSpeaking();
      toast(`${t("Read aloud")}: ${errMsg(e)}`, "err");
    });
    return;
  }
  if (typeof speechSynthesis === "undefined") return;
  const id = speakingId;
  speechSynthesis.resume();
  setTimeout(() => {
    if (id !== speakingId || !speechSynthesis.paused) return;
    speechSynthesis.cancel(); // the paused utterance is dropped and its sentence read again
    speakSentence(sentenceStart(spoken.text, spokenAt), id);
  }, 300);
}

export function stopSpeaking() {
  speakingId++;
  held.onEnd();
  const done = finishSpeak;
  finishSpeak = null;
  utterance = null;
  audio?.pause();
  audio = null;
  if (typeof speechSynthesis !== "undefined") speechSynthesis.cancel();
  done?.();
}

/** Plain text for speech: no code blocks, no Markdown symbols */
export function speakableText(md: string): string {
  return md
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^[#>\-*+\s]+/gm, "")
    .replace(/[*_~|]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** The audio of the speech service at a usual loudness (loudness.ts), as a data URL for the audio element */
async function levelled(a: { data: string; mimeType: string }, volume: number): Promise<string> {
  const bytes = Uint8Array.from(atob(a.data), (c) => c.charCodeAt(0));
  const raw = new Blob([bytes], { type: a.mimeType });
  const blob = await levelAudio(raw, volume);
  return `data:${blob.type};base64,${blob === raw ? a.data : await toBase64(blob)}`;
}

/** Slider for the volume of the voice with its value in percent; the system voice cannot go over 100 % */
export function volumeSlider(value: unknown, max: 1 | 2, set: (v: number) => void): HTMLElement {
  const now = Math.min(max, voiceVolume(value));
  const label = h("span", { class: "muted small" });
  const show = (v: number) => (label.textContent = ` ${Math.round(v * 100)} %`);
  const input = h("input", { type: "range", min: "0.2", max: String(max), step: "0.1", value: String(now) });
  input.title = t("Volume");
  input.style.width = "160px";
  input.addEventListener("input", () => {
    set(Number(input.value));
    show(Number(input.value));
  });
  show(now);
  return h("span", {}, input, label);
}

/** Read a text aloud; resolves when it has finished or was stopped (⏸ holds it and does not finish it) */
export async function speak(voice: VoiceCfg | undefined, text: string, lang = "en"): Promise<void> {
  stopSpeaking();
  const id = speakingId;
  const say = speakableText(text).slice(0, 4000);
  if (!say) return;
  if (voice?.tts.provider === "api") {
    const a = await api.speakText(say);
    if (id !== speakingId) return;
    const el = new Audio(await levelled(a, voiceVolume(voice.tts.volume)));
    if (id !== speakingId) return;
    audio = el;
    if (held.paused) el.pause(); // ⏸ came while the voice was asked for
    await new Promise<void>((resolve) => {
      el.onended = el.onerror = () => resolve();
      // a pause we asked for (⏸) is not the end of the reading – only another one is
      el.onpause = () => {
        if (!held.onPause()) resolve();
      };
      void el.play().catch((e: unknown) => {
        toast(`${t("Read aloud")}: ${errMsg(e)}`, "err");
        resolve();
      });
    });
    if (audio === el) audio = null;
    return;
  }
  if (typeof speechSynthesis === "undefined") throw new Error(t("No system voice available."));
  spoken = { text: say, lang, voice: voice?.tts.voice.trim() ?? "", volume: voiceVolume(voice?.tts.volume) };
  spokenAt = 0;
  await new Promise<void>((resolve) => {
    finishSpeak = resolve;
    speakSentence(0, id);
  });
}

/** Read the rest of the text with the system voice; the sentence it starts at is kept for the WebKit restart */
function speakSentence(from: number, id: number) {
  const u = new SpeechSynthesisUtterance(spoken.text.slice(from));
  utterance = u;
  u.lang = spoken.lang;
  u.volume = Math.min(1, spoken.volume);
  const name = spoken.voice.toLowerCase();
  if (name) {
    const v = speechSynthesis.getVoices().find((x) => x.name.toLowerCase().includes(name));
    if (v) u.voice = v;
  }
  u.onboundary = (e) => {
    if (id === speakingId) spokenAt = from + (e.charIndex ?? 0);
  };
  u.onend = u.onerror = () => {
    // an older utterance (a restart replaced it) and a stopped reading finish nothing
    if (id !== speakingId || utterance !== u) return;
    utterance = null;
    const done = finishSpeak;
    finishSpeak = null;
    done?.();
  };
  speechSynthesis.speak(u);
}

// ---------- Buttons (main window and quick bar) ----------

export interface VoiceUi {
  input: HTMLTextAreaElement;
  mic: HTMLButtonElement;
  improveBtn: HTMLButtonElement;
  /** Current settings (read fresh, the quick bar may be out of date otherwise) */
  config: () => Promise<VoiceCfg | undefined>;
  onError: (msg: string) => void;
  /** Called after the input text changed (resize etc.) */
  onText?: () => void;
  /** The dictation ended and its text is in the input: the quick bar turns the whole input into one collected
   * note (spec 2.6). A recording that transcribed nothing does not call it. */
  onDictated?: () => void;
}

function setBusy(btn: HTMLButtonElement, busy: boolean) {
  btn.classList.toggle("busy", busy);
  btn.disabled = busy;
}

function insertText(input: HTMLTextAreaElement, text: string) {
  const cur = input.value;
  input.value = cur && !/\s$/.test(cur) ? `${cur} ${text}` : cur + text;
  input.focus();
  input.setSelectionRange(input.value.length, input.value.length);
  input.dispatchEvent(new Event("input"));
}

/** Show the mic (dictation set up) and the improve button (improvement on) */
export function showVoiceButtons(ui: Pick<VoiceUi, "mic" | "improveBtn">, voice: VoiceCfg | undefined) {
  ui.mic.hidden = !voice || voice.stt.provider === "off";
  ui.improveBtn.hidden = !voice?.improve.enabled;
}

/** Mic: click starts, second click stops and transcribes (Escape cancels); the improve button rewrites the input text */
export function wireVoice(ui: VoiceUi) {
  let timer = 0;
  const started = { at: 0 };
  const showTime = () => {
    const s = Math.floor((Date.now() - started.at) / 1000);
    ui.mic.dataset.time = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  };
  const stopUi = () => {
    clearInterval(timer);
    ui.mic.classList.remove("rec");
    delete ui.mic.dataset.time;
  };

  ui.mic.addEventListener("click", async () => {
    if (!isRecording()) {
      try {
        await startRecording();
        started.at = Date.now();
        ui.mic.classList.add("rec");
        showTime();
        timer = window.setInterval(showTime, 500);
      } catch (e) {
        ui.onError(e instanceof Error ? e.message : String(e));
      }
      return;
    }
    stopUi();
    setBusy(ui.mic, true);
    try {
      const rec = await stopRecording();
      if (!rec) return;
      let text = await api.transcribe(rec.data, rec.mime);
      const voice = await ui.config();
      if (text && voice?.improve.enabled && voice.improve.afterDictation) {
        try {
          text = await improve(voice, text);
        } catch (e) {
          ui.onError(`${t("Text improvement")}: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
      if (text) {
        insertText(ui.input, text);
        ui.onDictated?.();
      }
      ui.onText?.();
    } catch (e) {
      ui.onError(`${t("Dictation")}: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(ui.mic, false);
    }
  });

  ui.input.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && isRecording()) {
      e.preventDefault();
      e.stopPropagation();
      cancelRecording();
      stopUi();
    }
  });

  ui.improveBtn.addEventListener("click", async () => {
    const text = ui.input.value.trim();
    if (!text) return;
    setBusy(ui.improveBtn, true);
    try {
      const better = await improve(await ui.config(), text);
      ui.input.value = better;
      ui.input.focus();
      ui.input.dispatchEvent(new Event("input"));
      ui.onText?.();
    } catch (e) {
      ui.onError(`${t("Text improvement")}: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(ui.improveBtn, false);
    }
  });
}
