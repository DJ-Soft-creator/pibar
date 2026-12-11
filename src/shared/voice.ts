// Voice in both windows: record (microphone) → text (Rust: voice.rs), optional improvement by a second LLM,
// and reading answers aloud (system voice or API), which can be held and continued (pauseSpeaking/resumeSpeaking,
// the ⏸/▶ of a call). The settings live in AppConfig.voice.
import { api, VoiceCfg } from "./api";
import { t } from "./i18n";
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
/** The reading is held (⏸); stopSpeaking always clears it */
let paused = false;
/** stopSpeaking() and not pauseSpeaking(): the promise of speak() has to end */
let stopping = false;
/** The text is read sentence by sentence, so a held reading can be continued at the same sentence */
let sentences: string[] = [];
let sentenceAt = 0;
/** Says this sentence again (WebKit sometimes ignores speechSynthesis.resume()) */
let rereadAt = -1;
let pauseGate: (() => void) | null = null;

/** How long after resume() the system voice is checked (WebKit's known quirk) */
const RESUME_CHECK_MS = 300;

export function isSpeaking(): boolean {
  return !!audio || (typeof speechSynthesis !== "undefined" && speechSynthesis.speaking);
}

/** Is the reading aloud held (⏸)? */
export function isSpeechPaused(): boolean {
  return paused;
}

export function stopSpeaking() {
  speakingId++;
  stopping = true;
  paused = false;
  releaseGate();
  audio?.pause();
  audio = null;
  if (typeof speechSynthesis !== "undefined") speechSynthesis.cancel();
}

/** Hold the reading aloud where it is (⏸ of a call) */
export function pauseSpeaking() {
  if (paused || !isSpeaking()) return;
  paused = true;
  if (audio) audio.pause();
  else if (typeof speechSynthesis !== "undefined") speechSynthesis.pause();
}

/** Go on reading at the same place (▶ of a call) */
export function resumeSpeaking() {
  if (!paused) return;
  paused = false;
  releaseGate();
  if (audio) {
    void audio.play().catch(() => {});
    return;
  }
  if (typeof speechSynthesis === "undefined") return;
  speechSynthesis.resume();
  const id = speakingId;
  window.setTimeout(() => {
    if (paused || id !== speakingId || speechSynthesis.speaking) return;
    // WebKit did not go on: the sentence that is being read is said again
    rereadAt = sentenceAt;
    speechSynthesis.cancel();
  }, RESUME_CHECK_MS);
}

function releaseGate() {
  const gate = pauseGate;
  pauseGate = null;
  gate?.();
}

/** Wait as long as the reading is held (only while it runs) */
function waitWhilePaused(id: number): Promise<void> {
  if (!paused || id !== speakingId) return Promise.resolve();
  return new Promise((resolve) => {
    pauseGate = () => {
      pauseGate = null;
      resolve();
    };
  });
}

/** Split a text into sentences: a held reading continues at the sentence it was held in */
export function splitSentences(text: string): string[] {
  return (text.match(/[^.!?…]+[.!?…]*|[^.!?…]$/g) ?? []).map((s) => s.trim()).filter(Boolean);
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

/** Read a text aloud; resolves when it has finished, was held and gone on, or was stopped */
export async function speak(voice: VoiceCfg | undefined, text: string, lang = "en"): Promise<void> {
  stopSpeaking();
  const id = speakingId;
  stopping = false;
  sentences = [];
  sentenceAt = 0;
  rereadAt = -1;
  const say = speakableText(text).slice(0, 4000);
  if (!say) return;
  if (voice?.tts.provider === "api") {
    const a = await api.speakText(say);
    if (id !== speakingId) return;
    audio = new Audio(`data:${a.mimeType};base64,${a.data}`);
    const el = audio;
    await new Promise<void>((resolve) => {
      el.onended = el.onerror = () => resolve();
      // a pause holds the audio; stopping or a new reading ends it
      el.onpause = () => (stopping || audio !== el) && resolve();
      el.play().catch(() => resolve());
    });
    if (audio === el) audio = null;
    return;
  }
  if (typeof speechSynthesis === "undefined") throw new Error(t("No system voice available."));
  sentences = splitSentences(say);
  await speakSentences(id, sentences, lang, voice?.tts.voice.trim() ?? "");
}

/** Say the sentences one after another; a held reading waits, a reread sentence is said again */
async function speakSentences(id: number, list: string[], lang: string, voiceName: string) {
  let i = 0;
  while (i < list.length) {
    if (id !== speakingId) return;
    if (rereadAt >= 0) {
      i = rereadAt;
      rereadAt = -1;
    }
    sentenceAt = i;
    await waitWhilePaused(id);
    if (id !== speakingId) return;
    await saySentence(list[i], lang, voiceName);
    i++;
  }
}

function saySentence(text: string, lang: string, voiceName: string): Promise<void> {
  return new Promise((resolve) => {
    if (typeof speechSynthesis === "undefined") return resolve();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = lang;
    if (voiceName) {
      const v = speechSynthesis.getVoices().find((x) => x.name.toLowerCase().includes(voiceName.toLowerCase()));
      if (v) u.voice = v;
    }
    u.onend = u.onerror = () => resolve();
    speechSynthesis.speak(u);
  });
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
  /** Called after dictation was inserted into the input (the quick bar's collecting store, spec 2.6) */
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
      if (text) insertText(ui.input, text);
      ui.onText?.();
      if (text) ui.onDictated?.(); // collecting store: the whole input becomes one entry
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
