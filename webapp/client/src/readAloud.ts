// Reading an answer aloud in the webapp (spec 2.4, package P2): the API voice as an audio element or the system
// voice, with ⏸ holding the reading where it is and ▶ going on there. It stands apart from voiceInput.ts (the
// buttons of the chat input), which re-exports it – the pause rules are the same as in src/shared/voice.ts.
import { api } from "@shared/api";
import { errMsg, toast } from "@shared/dom";
import { getLang, t } from "@shared/i18n";
import { PauseMark, sentenceStart } from "@shared/speechPause";
import { speakableText } from "@shared/voice";
import { sharedConfig, type WebVoiceCfg } from "./sharedConfig";

/** Whether a voice service in the settings has a key or its own base URL */
export function apiReady(o: { baseUrl?: string; apiKeySet?: boolean } | undefined): boolean {
  return !!o && (!!o.apiKeySet || !!o.baseUrl?.trim());
}

export function speakReady(v: WebVoiceCfg | undefined): boolean {
  const p = v?.tts?.provider;
  if (p === "api") return apiReady(v?.tts);
  return p === "system" && typeof speechSynthesis !== "undefined";
}

/** Whether reading aloud is available (a TTS service is configured) */
export function canSpeak(): boolean {
  return speakReady(sharedConfig()?.voice);
}

let audio: HTMLAudioElement | null = null;
let audioUrl = "";
let speakId = 0;
/** ⏸ holds the reading: a pause we asked for is not the end of the reading */
const held = new PauseMark();
/** What the system voice reads, its language and the character it is at (for the WebKit restart) */
let spoken = { text: "", voice: "" };
let spokenAt = 0;
let utterance: SpeechSynthesisUtterance | null = null;
let finishSpeak: (() => void) | null = null;

/**
 * 0.1 s of silence: played inside the tap, so iOS lets the same element play the real audio later. 16-bit PCM at
 * 22.05 kHz with a complete header – the old file lacked the fmt size and Safari refused it ("The operation is not
 * supported").
 */
const SILENCE = (() => {
  const rate = 22050;
  const n = (rate / 10) * 2; // samples × 2 bytes
  const b = new Uint8Array(44 + n); // 16-bit silence is all zeros
  const v = new DataView(b.buffer);
  const str = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, "RIFF");
  v.setUint32(4, 36 + n, true);
  str(8, "WAVEfmt ");
  v.setUint32(16, 16, true); // size of the fmt chunk
  v.setUint16(20, 1, true); // PCM
  v.setUint16(22, 1, true); // mono
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true); // bytes per second
  v.setUint16(32, 2, true); // block align
  v.setUint16(34, 16, true); // bits per sample
  str(36, "data");
  v.setUint32(40, n, true);
  let bin = "";
  for (let i = 0; i < b.length; i += 4096) bin += String.fromCharCode(...b.subarray(i, i + 4096));
  return `data:audio/wav;base64,${btoa(bin)}`;
})();

function base64Blob(data: string, type: string): Blob {
  const bin = atob(data);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type });
}

export function isSpeaking(): boolean {
  return !!audio || (typeof speechSynthesis !== "undefined" && speechSynthesis.speaking);
}

/** True while the reading is held by ⏸ */
export function isSpeechPaused(): boolean {
  if (audio) return audio.paused;
  return typeof speechSynthesis !== "undefined" && speechSynthesis.paused;
}

/** ⏸: the reading holds where it is – the audio element or speechSynthesis */
export function pauseSpeaking() {
  if (!isSpeaking()) return;
  held.pause();
  // only the voice that reads is paused: the system voice and the audio element are not both running
  if (audio) audio.pause();
  else if (typeof speechSynthesis !== "undefined") speechSynthesis.pause();
}

/** ▶: the reading goes on where it held. WebKit often ignores resume(), so the sentence is read again */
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
  const id = speakId;
  speechSynthesis.resume();
  window.setTimeout(() => {
    if (id !== speakId || !speechSynthesis.paused) return;
    speechSynthesis.cancel(); // the paused utterance is dropped and its sentence read again
    speakSentence(sentenceStart(spoken.text, spokenAt), id);
  }, 300);
}

export function stopSpeaking() {
  speakId++;
  held.onEnd();
  const done = finishSpeak;
  finishSpeak = null;
  utterance = null;
  if (audio) {
    audio.onended = audio.onerror = audio.onpause = null;
    audio.pause();
  }
  audio = null;
  if (audioUrl) URL.revokeObjectURL(audioUrl);
  audioUrl = "";
  if (typeof speechSynthesis !== "undefined") speechSynthesis.cancel();
  done?.();
}

/**
 * Read a text aloud (Markdown and code left out); resolves when it has finished, was stopped, or is held by ⏸.
 * Calling it while something is read stops that first. Errors are shown as a toast.
 */
export async function speakText(text: string): Promise<void> {
  stopSpeaking();
  const id = speakId;
  const v = sharedConfig()?.voice;
  const say = speakableText(text).slice(0, 4000);
  if (!say || !speakReady(v)) return;
  try {
    if (v?.tts?.provider === "api") {
      // created and started synchronously in the tap: iOS only allows playback that a user gesture began
      const el = new Audio(SILENCE);
      audio = el;
      // only an attempt to unlock the element: outside a tap (an answer in a call) the browser refuses it, and the new
      // source below aborts it – the real play() decides and reports its own error
      el.play().catch(() => {});
      const a = await api.speakText(say);
      if (id !== speakId) return;
      audioUrl = URL.createObjectURL(base64Blob(a.data, a.mimeType));
      el.src = audioUrl;
      if (held.paused) el.pause(); // ⏸ came while the voice was asked for
      await new Promise<void>((resolve) => {
        el.onended = el.onerror = () => resolve();
        // a pause we asked for (⏸) is not the end of the reading
        el.onpause = () => {
          if (!held.onPause()) resolve();
        };
        void el.play().catch((e: unknown) => {
          toast(`${t("Read aloud")}: ${errMsg(e)}`, "err");
          resolve();
        });
      });
      if (id === speakId) stopSpeaking();
      return;
    }
    spoken = { text: say, voice: v?.tts?.voice?.trim().toLowerCase() ?? "" };
    spokenAt = 0;
    await new Promise<void>((resolve) => {
      finishSpeak = resolve;
      speakSentence(0, id);
    });
  } catch (e) {
    if (id === speakId) toast(`${t("Read aloud")}: ${errMsg(e)}`, "err");
  }
}

/** Read the rest of the text with the system voice; the sentence it starts at is kept for the WebKit restart */
function speakSentence(from: number, id: number) {
  const u = new SpeechSynthesisUtterance(spoken.text.slice(from));
  utterance = u;
  u.lang = getLang();
  if (spoken.voice) {
    const match = speechSynthesis.getVoices().find((x) => x.name.toLowerCase().includes(spoken.voice));
    if (match) u.voice = match;
  }
  u.onboundary = (e) => {
    if (id === speakId) spokenAt = from + (e.charIndex ?? 0);
  };
  u.onend = u.onerror = () => {
    // an older utterance (a restart replaced it) and a stopped reading finish nothing
    if (id !== speakId || utterance !== u) return;
    utterance = null;
    const done = finishSpeak;
    finishSpeak = null;
    done?.();
  };
  speechSynthesis.speak(u);
}