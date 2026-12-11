// Call mode: a spoken conversation with the Pi session on screen. Listens on the microphone (automatically with
// pause detection or push-to-talk), transcribes, sends the text as a message, reads the answer aloud and listens
// again; speaking while the answer is read can interrupt it (barge-in, setting). The app supplies sending,
// transcription and speech (CallHost), so the desktop window and the webapp share this module.
/// <reference types="vite/client" />
import { toWav } from "./wav";
// a file of its own: the app's CSP allows scripts only from itself, not inlined as data: URL
import levelWorkletUrl from "./callLevel.worklet.js?url&no-inline";

/** Settings → Voice → "Call mode" (Rust: CallCfg in config.rs) */
export interface CallCfg {
  /** "auto": a pause ends what was said · "ptt": hold the button (or Space) to talk */
  listen: "auto" | "ptt";
  /** Speaking while an answer is read aloud stops it and is heard as the next message */
  bargeIn: boolean;
  /** Pause in ms that ends what was said (auto) */
  silenceMs: number;
}

export const DEFAULT_CALL: CallCfg = { listen: "auto", bargeIn: false, silenceMs: 1200 };

/** The stored settings with defaults for missing or broken fields */
export function callCfg(c: Partial<CallCfg> | undefined): CallCfg {
  const silence = Number(c?.silenceMs);
  return {
    listen: c?.listen === "ptt" ? "ptt" : "auto",
    bargeIn: !!c?.bargeIn,
    silenceMs: Number.isFinite(silence) && silence >= 300 ? Math.min(silence, 5000) : DEFAULT_CALL.silenceMs,
  };
}

// ---------------------------------------------------------------- voice activity (pure)

export type VadEvent = "start" | "end" | "discard" | null;

/**
 * Detects speech in a stream of levels (dBFS, one per tick): the first 500 ms measure the room, then the noise floor
 * follows the quiet parts, speech is a
 * level clearly above it. "start" after 150 ms of speech, "end" after `silenceMs` of quiet, "discard" when the sound
 * was too short to be speech (a click, a cough).
 */
export class Vad {
  floor = -60;
  speaking = false;
  private above = 0;
  private below = 0;
  private voiced = 0;
  /** The first ticks only measure the room */
  private calibrate = 500;
  private calSum = 0;
  private calN = 0;
  /** Extra margin in dB while an answer is read aloud (its echo must not count as speech) */
  strict = false;

  constructor(public silenceMs = DEFAULT_CALL.silenceMs) {}

  reset(strict = false) {
    this.speaking = false;
    this.above = this.below = this.voiced = 0;
    this.strict = strict;
  }

  threshold(): number {
    return Math.max(this.floor + (this.strict ? 22 : 12), this.strict ? -38 : -48);
  }

  feed(db: number, dtMs: number): VadEvent {
    if (this.calibrate > 0) {
      this.calibrate -= dtMs;
      this.calSum += db;
      this.calN++;
      this.floor = Math.max(-90, Math.min(this.calSum / this.calN, -20));
      return null;
    }
    const loud = db > this.threshold();
    if (!this.speaking) {
      // the floor drops at once and rises slowly, so speech does not lift it
      if (db < this.floor) this.floor = db;
      else if (!loud) this.floor += (db - this.floor) * 0.02;
      this.floor = Math.max(-90, Math.min(this.floor, -20));
    }
    if (loud) {
      this.above += dtMs;
      this.below = 0;
      if (this.speaking) {
        this.voiced += dtMs;
        // a minute without a pause is a noise, not a sentence: end it anyway
        if (this.voiced >= 60_000) {
          this.reset(this.strict);
          return "end";
        }
      } else if (this.above >= 150) {
        this.speaking = true;
        this.voiced = this.above;
        return "start";
      }
      return null;
    }
    this.above = 0;
    if (!this.speaking) return null;
    this.below += dtMs;
    if (this.below < this.silenceMs) return null;
    const enough = this.voiced >= 350;
    this.reset(this.strict);
    return enough ? "end" : "discard";
  }
}

/** Level of audio samples in dBFS */
export function levelDb(samples: Float32Array): number {
  let sum = 0;
  for (const s of samples) sum += s * s;
  const rms = Math.sqrt(sum / Math.max(1, samples.length));
  return rms > 0 ? Math.max(-100, 20 * Math.log10(rms)) : -100;
}

// ---------------------------------------------------------------- the call

export type CallPhase = "starting" | "listening" | "recording" | "transcribing" | "waiting" | "speaking" | "ended";

export interface CallHost {
  /** Send the text to Pi; false = not sent */
  send(text: string): Promise<boolean>;
  transcribe(data: string, mime: string): Promise<string>;
  /** Read aloud; resolves when finished or stopped */
  speak(text: string): Promise<void>;
  stopSpeaking(): void;
  /** Phase, level or mode changed */
  onChange(): void;
  onError(msg: string): void;
}

const TICK_MS = 50;
/** Listening without speech this long: start the recording again (keeps uploads small) */
const IDLE_RESTART_MS = 15_000;

function pickMime(): string {
  for (const m of ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg"])
    if (typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported?.(m)) return m;
  return "";
}

function toBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(",")[1] ?? "");
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

export class CallController {
  phase: CallPhase = "starting";
  mode: CallCfg["listen"];
  muted = false;
  /** Microphone level 0…1 for the meter */
  level = 0;
  /** What was heard last (shown in the bar) */
  heard = "";

  private cfg: CallCfg;
  private vad: Vad;
  private stream: MediaStream | null = null;
  private ctx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private buf: Float32Array<ArrayBuffer> = new Float32Array(1024);
  private timer = 0;
  private worklet: AudioWorkletNode | null = null;
  private rec: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private recAt = 0;
  private speakToken = 0;
  private pttHeld = false;

  constructor(
    cfg: Partial<CallCfg> | undefined,
    private host: CallHost,
  ) {
    this.cfg = callCfg(cfg);
    this.mode = this.cfg.listen;
    this.vad = new Vad(this.cfg.silenceMs);
  }

  get active(): boolean {
    return this.phase !== "ended";
  }

  /** Open the microphone and listen; call it from a click (browsers need a user gesture for audio) */
  async start() {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error("getUserMedia");
    const AC =
      window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    this.ctx = new AC();
    void this.ctx.resume();
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
    } catch (e) {
      void this.ctx.close();
      this.ctx = null;
      throw e;
    }
    if (this.phase === "ended") return this.release();
    const source = this.ctx.createMediaStreamSource(this.stream);
    if (!(await this.startWorklet(this.ctx, source))) {
      // fallback: a timer reads the level (throttled while the window is in the background)
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 1024;
      this.buf = new Float32Array(this.analyser.fftSize);
      source.connect(this.analyser);
      this.timer = window.setInterval(() => this.tick(), TICK_MS);
    }
    if ((this.phase as CallPhase) === "ended") return this.release();
    this.listen();
  }

  /** Level from the audio thread (callLevel.worklet.js), so a window in the background keeps hearing */
  private async startWorklet(ctx: AudioContext, source: MediaStreamAudioSourceNode): Promise<boolean> {
    try {
      if (!ctx.audioWorklet) return false;
      await ctx.audioWorklet.addModule(levelWorkletUrl);
      const node = new AudioWorkletNode(ctx, "pibar-call-level");
      node.port.onmessage = (e: MessageEvent<number>) => this.onLevel(e.data, TICK_MS);
      // a node is only run when its output leads to the speakers: through a muted gain
      const mute = ctx.createGain();
      mute.gain.value = 0;
      source.connect(node);
      node.connect(mute).connect(ctx.destination);
      this.worklet = node;
      return true;
    } catch {
      return false;
    }
  }

  hangUp() {
    if (this.phase === "ended") return;
    this.phase = "ended";
    this.speakToken++;
    this.host.stopSpeaking();
    this.release();
    this.host.onChange();
  }

  setMode(mode: CallCfg["listen"]) {
    if (mode === this.mode) return;
    this.mode = mode;
    if (this.phase === "listening" || this.phase === "recording") {
      this.dropRec();
      this.listen();
    } else this.host.onChange();
  }

  toggleMute() {
    this.muted = !this.muted;
    if (this.muted && this.phase === "recording") {
      this.dropRec();
      this.listen();
    } else this.host.onChange();
  }

  /** Push-to-talk pressed (also interrupts the answer that is read aloud) */
  pttDown() {
    if (this.pttHeld || this.muted) return;
    if (this.phase === "speaking") this.interrupt();
    else if (this.phase !== "listening") return;
    this.pttHeld = true;
    if (!this.rec) this.beginRec();
    this.phase = "recording";
    this.host.onChange();
  }

  pttUp() {
    if (!this.pttHeld) return;
    this.pttHeld = false;
    if (this.phase === "recording") void this.finish();
  }

  /** Pi's answer is complete (agent settled): read it aloud, then listen again */
  answered(text: string) {
    if (this.phase === "ended" || this.phase === "recording" || this.phase === "transcribing") return;
    const say = text.trim();
    if (!say) return this.listen();
    const token = ++this.speakToken;
    this.dropRec();
    this.phase = "speaking";
    if (this.mode === "auto" && this.cfg.bargeIn && !this.muted) {
      this.vad.reset(true);
      this.beginRec();
    }
    this.host.onChange();
    this.host
      .speak(say)
      .catch((e: unknown) => this.host.onError(e instanceof Error ? e.message : String(e)))
      .finally(() => {
        if (token === this.speakToken && this.phase === "speaking") this.listen();
      });
  }

  // ------------------------------------------------------------ internals

  private interrupt() {
    this.speakToken++;
    this.host.stopSpeaking();
  }

  private listen() {
    if (this.phase === "ended") return;
    this.phase = "listening";
    this.vad.reset(false);
    this.dropRec();
    if (this.mode === "auto" && !this.muted) this.beginRec();
    this.host.onChange();
  }

  private tick() {
    if (!this.analyser) return;
    this.analyser.getFloatTimeDomainData(this.buf);
    this.onLevel(levelDb(this.buf), TICK_MS);
  }

  private onLevel(db: number, dtMs: number) {
    if (this.phase === "ended") return;
    const lvl = this.muted ? 0 : Math.max(0, Math.min(1, (db + 60) / 50));
    const moved = Math.abs(lvl - this.level) > 0.04;
    this.level = lvl;
    if (this.mode === "auto" && !this.muted) {
      const auto =
        this.phase === "listening" || this.phase === "recording" || (this.phase === "speaking" && this.cfg.bargeIn);
      if (auto) this.onVad(this.vad.feed(db, dtMs));
    }
    if (moved) this.host.onChange();
  }

  private onVad(ev: VadEvent) {
    if (ev === "start") {
      if (this.phase === "speaking") this.interrupt();
      if (!this.rec) this.beginRec();
      this.phase = "recording";
      this.host.onChange();
    } else if (ev === "end" && this.phase === "recording") {
      void this.finish();
    } else if (ev === "discard" && this.phase === "recording") {
      this.listen();
    } else if (
      this.phase === "listening" &&
      !this.vad.speaking &&
      this.rec &&
      Date.now() - this.recAt > IDLE_RESTART_MS
    ) {
      this.dropRec();
      this.beginRec();
    }
  }

  private beginRec() {
    if (!this.stream || this.rec) return;
    const mime = pickMime();
    const rec = new MediaRecorder(this.stream, mime ? { mimeType: mime } : undefined);
    this.chunks = [];
    rec.ondataavailable = (e) => {
      if (e.data.size) this.chunks.push(e.data);
    };
    rec.start(250);
    this.rec = rec;
    this.recAt = Date.now();
  }

  private dropRec() {
    const rec = this.rec;
    this.rec = null;
    this.chunks = [];
    if (!rec) return;
    rec.ondataavailable = null;
    rec.onstop = null;
    if (rec.state !== "inactive") rec.stop();
  }

  private endRec(): Promise<Blob | null> {
    const rec = this.rec;
    this.rec = null;
    if (!rec) return Promise.resolve(null);
    return new Promise((resolve) => {
      rec.onstop = () => {
        const blob = new Blob(this.chunks, { type: rec.mimeType || "audio/mp4" });
        this.chunks = [];
        resolve(blob);
      };
      rec.stop();
    });
  }

  private async finish() {
    this.phase = "transcribing";
    this.host.onChange();
    try {
      const blob = await this.endRec();
      if (this.phase !== "transcribing") return;
      if (!blob || blob.size < 800) return this.listen();
      const wav = await toWav(blob);
      const text = (await this.host.transcribe(await toBase64(wav), wav.type || blob.type)).trim();
      if (this.phase !== "transcribing") return;
      if (!text) return this.listen();
      this.heard = text;
      this.phase = "waiting";
      this.host.onChange();
      if (!(await this.host.send(text)) && this.phase === "waiting") this.listen();
    } catch (e) {
      this.host.onError(e instanceof Error ? e.message : String(e));
      if (this.phase === "transcribing" || this.phase === "waiting") this.listen();
    }
  }

  private release() {
    clearInterval(this.timer);
    if (this.worklet) this.worklet.port.onmessage = null;
    this.worklet?.disconnect();
    this.worklet = null;
    this.dropRec();
    this.stream?.getTracks().forEach((tr) => tr.stop());
    this.stream = null;
    this.analyser = null;
    void this.ctx?.close().catch(() => {});
    this.ctx = null;
    this.level = 0;
  }
}
