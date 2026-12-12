// Voice in both windows: record (microphone) → text (Rust: voice.rs), optional improvement by a second LLM,
// and reading answers aloud (system voice or API). The settings live in AppConfig.voice.
import { api, VoiceCfg } from "./api";
import { t } from "./i18n";
import { SentenceSpeech } from "./speechQueue";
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
/** Reading with the system voice, sentence by sentence (so it can pause and resume anywhere) */
let sysSpeech: SentenceSpeech | null = null;
/** Paused by pauseSpeaking(): the audio element stands still and its "pause" event does not end the reading */
let audioPaused = false;
/** The audio of an API voice is being fetched (a pause during that holds back the start) */
let fetching = false;
/** Ends the reading of the audio element (also when it was paused and nothing else would fire) */
let audioDone: (() => void) | null = null;

export function isSpeaking(): boolean {
  return (
    !!audio || fetching || !!sysSpeech?.active || (typeof speechSynthesis !== "undefined" && speechSynthesis.speaking)
  );
}

export function stopSpeaking() {
  speakingId++;
  audioPaused = false;
  fetching = false;
  audioDone?.();
  audioDone = null;
  audio?.pause();
  audio = null;
  sysSpeech?.stop();
  sysSpeech = null;
  if (typeof speechSynthesis !== "undefined") speechSynthesis.cancel();
}

/** Hold the reading at its place (call: "pause" while Pi's answer is read); resumeSpeaking() goes on there */
export function pauseSpeaking() {
  if (fetching) {
    audioPaused = true; // the audio is not there yet: it must not start when it arrives
  } else if (audio && !audio.paused && !audio.ended) {
    audioPaused = true;
    audio.pause();
  } else {
    sysSpeech?.pause();
  }
}

/** Go on where pauseSpeaking() held (the system voice speaks the current sentence again if it cannot resume) */
export function resumeSpeaking() {
  if (audioPaused) {
    audioPaused = false;
    if (audio) audio.play().catch(() => audioDone?.());
  } else {
    sysSpeech?.resume();
  }
}

export function isSpeechPaused(): boolean {
  return audioPaused || !!sysSpeech?.paused;
}

/** The system voice as a sentence-wise reader (also used by the webapp); `voiceName` picks a voice by (part of) its name */
export function systemSpeech(lang: string, voiceName?: string): SentenceSpeech {
  const name = voiceName?.trim().toLowerCase();
  const voice = name ? speechSynthesis.getVoices().find((x) => x.name.toLowerCase().includes(name)) : undefined;
  return new SentenceSpeech(speechSynthesis, (sentence, done) => {
    const u = new SpeechSynthesisUtterance(sentence);
    u.lang = lang;
    if (voice) u.voice = voice;
    u.onend = () => done(true);
    u.onerror = () => done(false);
    speechSynthesis.speak(u);
  });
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

/** Read a text aloud; resolves when it has finished or was stopped */
export async function speak(voice: VoiceCfg | undefined, text: string, lang = "en"): Promise<void> {
  stopSpeaking();
  const id = speakingId;
  const say = speakableText(text).slice(0, 4000);
  if (!say) return;
  if (voice?.tts.provider === "api") {
    fetching = true;
    let a: Awaited<ReturnType<typeof api.speakText>>;
    try {
      a = await api.speakText(say);
    } catch (e) {
      if (id === speakingId) {
        fetching = false;
        audioPaused = false;
      }
      throw e;
    }
    if (id !== speakingId) return;
    fetching = false;
    audio = new Audio(`data:${a.mimeType};base64,${a.data}`);
    const el = audio;
    await new Promise<void>((resolve) => {
      audioDone = resolve;
      el.onended = el.onerror = () => resolve();
      el.onpause = () => {
        if (!audioPaused) resolve();
      };
      if (!audioPaused) el.play().catch(() => resolve());
    });
    if (audio === el) {
      audio = null;
      audioPaused = false;
      audioDone = null;
    }
    return;
  }
  if (typeof speechSynthesis === "undefined") throw new Error(t("No system voice available."));
  const mine = systemSpeech(lang, voice?.tts.voice);
  sysSpeech = mine;
  await mine.speak(say);
  if (sysSpeech === mine) sysSpeech = null;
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
  /** Called when a dictation put text into the input (after the improvement, if on); the quick bar's collector takes it */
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
      if (text) ui.onDictated?.();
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
