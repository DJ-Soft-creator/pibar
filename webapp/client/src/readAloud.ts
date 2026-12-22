// Reading an answer aloud in the webapp (spec 2.4, package P2): the API voice through Web Audio or the system
// voice, with ⏸ holding the reading where it is and ▶ going on there. It stands apart from voiceInput.ts (the
// buttons of the chat input), which re-exports it – the pause rules are the same as in src/shared/voice.ts.
import { api } from "@shared/api";
import { errMsg, toast } from "@shared/dom";
import { getLang, t } from "@shared/i18n";
import { levelSpeech, monoSamples, voiceVolume } from "@shared/loudness";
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

/** Web Audio plays the API voice: a context resumed in a tap may play later without one (the answers of a call) */
let ctx: AudioContext | null = null;
let source: AudioBufferSourceNode | null = null;
let speakId = 0;
/** ⏸ holds the reading: a pause we asked for is not the end of the reading */
const held = new PauseMark();
/** What the system voice reads, its language and the character it is at (for the WebKit restart) */
let spoken = { text: "", voice: "", volume: 1 };
let spokenAt = 0;
let utterance: SpeechSynthesisUtterance | null = null;
let finishSpeak: (() => void) | null = null;
let gestureWatch = false;

function audioCtx(): AudioContext | null {
  if (ctx && ctx.state !== "closed") return ctx;
  const AC =
    window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  ctx = AC ? new AC() : null;
  return ctx;
}

/**
 * Unlock the API voice: call it inside a tap (🔊, 📞). iOS/Safari only let audio start from a user gesture – once the
 * context ran, the answers of a call can be read without one. A silent buffer started here unlocks older iOS too.
 */
export function unlockAudio() {
  const c = audioCtx();
  if (!c) return;
  if (c.state !== "running" && !held.paused) void c.resume().catch(() => {});
  try {
    const s = c.createBufferSource();
    s.buffer = c.createBuffer(1, 1, 22050);
    s.connect(c.destination);
    s.start(0);
  } catch {
    // no unlock possible: the reading tries anyway
  }
}

/** A context the browser still holds back starts at the next tap or key on the page */
function resumeOnGesture() {
  if (gestureWatch || typeof document === "undefined") return;
  gestureWatch = true;
  const go = () => {
    if (held.paused) return; // ⏸ holds it on purpose
    for (const ev of ["pointerdown", "touchend", "keydown"]) document.removeEventListener(ev, go, true);
    gestureWatch = false;
    void ctx?.resume().catch(() => {});
  };
  for (const ev of ["pointerdown", "touchend", "keydown"]) document.addEventListener(ev, go, true);
}

function base64Bytes(data: string): ArrayBuffer {
  const bin = atob(data);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes.buffer;
}

/** decodeAudioData in its callback form (older Safari returns no promise and may reject with null) */
function decode(c: AudioContext, data: ArrayBuffer): Promise<AudioBuffer> {
  return new Promise((resolve, reject) => {
    const p = c.decodeAudioData(data, resolve, (e) => reject(e ?? new Error("decode")));
    void p?.catch(() => {}); // the callback reports it
  });
}

export function isSpeaking(): boolean {
  return !!source || (typeof speechSynthesis !== "undefined" && speechSynthesis.speaking);
}

/** True while the reading is held by ⏸ */
export function isSpeechPaused(): boolean {
  if (source) return held.paused;
  return typeof speechSynthesis !== "undefined" && speechSynthesis.paused;
}

/** ⏸: the reading holds where it is – the API voice or speechSynthesis */
export function pauseSpeaking() {
  if (!isSpeaking()) return;
  held.pause();
  // only the voice that reads is paused: the system voice and the API voice are not both running
  if (source) void ctx?.suspend().catch(() => {});
  else if (typeof speechSynthesis !== "undefined") speechSynthesis.pause();
}

/** ▶: the reading goes on where it held. WebKit often ignores resume(), so the sentence is read again */
export function resumeSpeaking() {
  held.resume();
  if (source) {
    void ctx?.resume().catch(() => resumeOnGesture());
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
  const wasHeld = held.paused;
  held.onEnd();
  const done = finishSpeak;
  finishSpeak = null;
  utterance = null;
  if (source) {
    source.onended = null;
    try {
      source.stop();
    } catch {
      // not started yet
    }
  }
  source = null;
  // a context ⏸ suspended runs again for the next reading
  if (wasHeld && ctx?.state === "suspended") void ctx.resume().catch(() => {});
  if (typeof speechSynthesis !== "undefined") speechSynthesis.cancel();
  done?.();
}

/**
 * Read a text aloud (Markdown and code left out); resolves when it has finished or was stopped (⏸ holds it).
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
      unlockAudio(); // synchronously: inside the tap of 🔊 this unlocks the voice
      const a = await api.speakText(say);
      if (id !== speakId) return;
      const c = audioCtx();
      if (!c) throw new Error("Web Audio");
      const raw = await decode(c, base64Bytes(a.data));
      if (id !== speakId) return;
      const samples = levelSpeech(monoSamples(raw), raw.sampleRate, voiceVolume(v.tts.volume));
      const buf = c.createBuffer(1, Math.max(1, samples.length), raw.sampleRate);
      buf.getChannelData(0).set(samples);
      const src = c.createBufferSource();
      src.buffer = buf;
      src.connect(c.destination);
      source = src;
      await new Promise<void>((resolve) => {
        finishSpeak = resolve;
        src.onended = () => {
          if (source !== src) return;
          finishSpeak = null;
          resolve();
        };
        src.start();
        if (held.paused) {
          void c.suspend().catch(() => {}); // ⏸ came while the voice was asked for
        } else if (c.state !== "running") {
          void c.resume().catch(() => {});
          resumeOnGesture();
        }
      });
      if (id === speakId) stopSpeaking();
      return;
    }
    spoken = { text: say, voice: v?.tts?.voice?.trim().toLowerCase() ?? "", volume: voiceVolume(v?.tts?.volume) };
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
  u.volume = Math.min(1, spoken.volume);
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