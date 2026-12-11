// Reading an answer aloud in the webapp chat (the system voice or the TTS service of the shared settings): one text
// at a time, and it can be held and continued (pauseSpeaking/resumeSpeaking, the ⏸/▶ of a call) – as in
// src/shared/voice.ts, but with the audio of the chat (an own element, iOS plays it inside the tap). Split out of
// voiceInput.ts (dictation and text improvement live there).
import { api } from "@shared/api";
import { errMsg, toast } from "@shared/dom";
import { getLang, t } from "@shared/i18n";
import { speakableText, splitSentences } from "@shared/voice";
import { speakReady } from "./voiceInput";
import { sharedConfig } from "./sharedConfig";

// ---------------------------------------------------------------- read aloud

/** Whether reading aloud is available (a TTS service is configured) */
export function canSpeak(): boolean {
  return speakReady(sharedConfig()?.voice);
}

let audio: HTMLAudioElement | null = null;
let audioUrl = "";
let speakId = 0;
/** The reading is held (⏸); stopSpeaking always clears it */
let paused = false;
/** stopSpeaking() and not pauseSpeaking(): the promise of speakText() has to end */
let stopping = false;
/** The text is read sentence by sentence, so a held reading continues at the same sentence */
let sentences: string[] = [];
let sentenceAt = 0;
/** Says this sentence again (WebKit sometimes ignores speechSynthesis.resume()) */
let rereadAt = -1;
let pauseGate: (() => void) | null = null;

/** How long after resume() the system voice is checked (WebKit's known quirk) */
const RESUME_CHECK_MS = 300;

/** A few milliseconds of silence: played inside the tap, so iOS lets the same element play the real audio later */
const SILENCE = (() => {
  const n = 160;
  const b = new Uint8Array(44 + n);
  const v = new DataView(b.buffer);
  const str = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, "RIFF");
  v.setUint32(4, 36 + n, true);
  str(8, "WAVEfmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, 8000, true);
  v.setUint32(28, 8000, true);
  v.setUint16(32, 1, true);
  v.setUint16(34, 8, true);
  str(36, "data");
  v.setUint32(40, n, true);
  b.fill(128, 44);
  return `data:audio/wav;base64,${btoa(String.fromCharCode(...b))}`;
})();

export function isSpeaking(): boolean {
  return !!audio || (typeof speechSynthesis !== "undefined" && speechSynthesis.speaking);
}

export function stopSpeaking() {
  speakId++;
  stopping = true;
  paused = false;
  releaseGate();
  if (audio) {
    audio.onended = audio.onerror = null;
    audio.pause();
  }
  audio = null;
  if (audioUrl) URL.revokeObjectURL(audioUrl);
  audioUrl = "";
  if (typeof speechSynthesis !== "undefined") speechSynthesis.cancel();
}

export function isSpeechPaused(): boolean {
  return paused;
}

/** Hold the reading aloud where it is (⏸ of a call, same as src/shared/voice.ts) */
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
  const id = speakId;
  window.setTimeout(() => {
    if (paused || id !== speakId || speechSynthesis.speaking) return;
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

/** Wait as long as the reading is held */
function waitWhilePaused(id: number): Promise<void> {
  if (!paused || id !== speakId) return Promise.resolve();
  return new Promise((resolve) => {
    pauseGate = () => {
      pauseGate = null;
      resolve();
    };
  });
}

function base64Blob(data: string, type: string): Blob {
  const bin = atob(data);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type });
}

/**
 * Read a text aloud (Markdown and code left out); resolves when it has finished or was stopped. Calling it while
 * something is read stops that first. Errors are shown as a toast.
 */
export async function speakText(text: string): Promise<void> {
  stopSpeaking();
  const id = speakId;
  const v = sharedConfig()?.voice;
  const say = speakableText(text).slice(0, 4000);
  if (!say || !speakReady(v)) return;
  stopping = false;
  paused = false;
  sentences = [];
  sentenceAt = 0;
  rereadAt = -1;
  try {
    if (v?.tts?.provider === "api") {
      // created and started synchronously in the tap: iOS only allows playback that a user gesture began
      const el = new Audio(SILENCE);
      audio = el;
      el.play().catch(() => {});
      const a = await api.speakText(say);
      if (id !== speakId) return;
      audioUrl = URL.createObjectURL(base64Blob(a.data, a.mimeType));
      el.src = audioUrl;
      await new Promise<void>((resolve) => {
        el.onended = el.onerror = () => resolve();
        // a pause holds the audio; stopping or a new reading ends it
        el.onpause = () => (stopping || audio !== el) && resolve();
        el.play().catch(() => resolve());
      });
      if (id === speakId) stopSpeaking();
      return;
    }
    sentences = splitSentences(say);
    let i = 0;
    while (i < sentences.length) {
      if (id !== speakId) return;
      if (rereadAt >= 0) {
        i = rereadAt;
        rereadAt = -1;
      }
      sentenceAt = i;
      await waitWhilePaused(id);
      if (id !== speakId) return;
      const u = new SpeechSynthesisUtterance(sentences[i]);
      u.lang = getLang();
      const name = v?.tts?.voice?.trim().toLowerCase();
      if (name) {
        const match = speechSynthesis.getVoices().find((x) => x.name.toLowerCase().includes(name));
        if (match) u.voice = match;
      }
      await new Promise<void>((resolve) => {
        u.onend = u.onerror = () => resolve();
        speechSynthesis.speak(u);
      });
      i++;
    }
  } catch (e) {
    if (id === speakId) toast(`${t("Read aloud")}: ${errMsg(e)}`, "err");
  }
}
