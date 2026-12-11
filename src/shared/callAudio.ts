// The microphone of a call: the level (an audio worklet in the audio thread, so a window in the background keeps
// hearing, an analyser with a timer only as fallback) and the recording of what was heard in segments – a long
// recording is cut about a minute at a soft spot, at the latest after two minutes, and every segment is transcribed
// in the background while the recording goes on; the texts stay in the order in which they were spoken
// (callSegments.ts decides when a segment is cut). Used by the call (call.ts).
/// <reference types="vite/client" />
import { toWav } from "./wav";
// a file of its own: the app's CSP allows scripts only from itself, not inlined as data: URL
import levelWorkletUrl from "./callLevel.worklet.js?url&no-inline";
import { MIN_SPEECH_BYTES, Quiet, segmentCut, SegmentText } from "./callSegments";
import { levelDb } from "./callVad";

const TICK_MS = 50;
/** Listening without speech this long: start the recording again (keeps uploads small) */
export const IDLE_RESTART_MS = 15_000;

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

/** What a running recording holds when it ends: its texts, the transcriptions still on the way and the last segment */
export interface Recording {
  parts: SegmentText;
  pending: (() => Promise<void>)[];
  blob: Promise<Blob | null>;
}

/** A recording as base64 WAV (what the transcription services read) with its MIME type */
export async function wavAudio(blob: Blob): Promise<{ data: string; mime: string }> {
  const wav = await toWav(blob);
  return { data: await toBase64(wav), mime: wav.type || blob.type };
}

/**
 * The microphone of a call: opens it and hands the level (dBFS, one value per 50 ms) to `onLevel`, from the audio
 * thread where the browser allows it. `open` throws when the user refuses the microphone.
 */
export class CallAudio {
  private stream: MediaStream | null = null;
  private ctx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private buf: Float32Array<ArrayBuffer> = new Float32Array(1024);
  private timer = 0;
  private worklet: AudioWorkletNode | null = null;

  /** The stream the recording is made from (null while the microphone is closed) */
  get source(): MediaStream | null {
    return this.stream;
  }

  async open(onLevel: (db: number, dtMs: number) => void): Promise<void> {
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
    const source = this.ctx.createMediaStreamSource(this.stream);
    if (!(await this.startWorklet(source, onLevel))) {
      // fallback: a timer reads the level (throttled while the window is in the background)
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 1024;
      this.buf = new Float32Array(this.analyser.fftSize);
      source.connect(this.analyser);
      this.timer = window.setInterval(() => {
        if (!this.analyser) return;
        this.analyser.getFloatTimeDomainData(this.buf);
        onLevel(levelDb(this.buf), TICK_MS);
      }, TICK_MS);
    }
  }

  /** Level from the audio thread (callLevel.worklet.js), so a window in the background keeps hearing */
  private async startWorklet(source: MediaStreamAudioSourceNode, onLevel: (db: number, dtMs: number) => void) {
    try {
      if (!this.ctx?.audioWorklet) return false;
      await this.ctx.audioWorklet.addModule(levelWorkletUrl);
      const node = new AudioWorkletNode(this.ctx, "pibar-call-level");
      node.port.onmessage = (e: MessageEvent<number>) => onLevel(e.data, TICK_MS);
      // a node is only run when its output leads to the speakers: through a muted gain
      const mute = this.ctx.createGain();
      mute.gain.value = 0;
      source.connect(node);
      node.connect(mute).connect(this.ctx.destination);
      this.worklet = node;
      return true;
    } catch {
      return false;
    }
  }

  release() {
    clearInterval(this.timer);
    if (this.worklet) this.worklet.port.onmessage = null;
    this.worklet?.disconnect();
    this.worklet = null;
    this.stream?.getTracks().forEach((tr) => tr.stop());
    this.stream = null;
    this.analyser = null;
    void this.ctx?.close().catch(() => {});
    this.ctx = null;
  }
}

/**
 * The recording of a call: a segment at a time, cut where the call says so (`cut`), thrown away where nothing was
 * said (`drop`), and transcribed in the background as soon as it ends. The caller supplies the transcription, is
 * told about the texts as they come (`onText`) and about errors.
 */
export class CallRecorder {
  private rec: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private parts = new SegmentText();
  private running: (() => Promise<void>)[] = [];
  private quiet = new Quiet();
  /** When the running segment began (0 = none) */
  private started = 0;

  constructor(
    private source: () => MediaStream | null,
    private transcribe: (blob: Blob) => Promise<string>,
    private onText: (text: string) => void,
    private onError: (msg: string) => void,
  ) {}

  /** Is something being recorded right now? */
  get recording(): boolean {
    return !!this.rec;
  }

  /** When the running segment began (0 = none) */
  get since(): number {
    return this.started;
  }

  /** Start recording (nothing happens without a microphone) */
  begin() {
    if (!this.source() || this.rec) return;
    const mime = pickMime();
    const rec = new MediaRecorder(this.source()!, mime ? { mimeType: mime } : undefined);
    this.chunks = [];
    rec.ondataavailable = (e) => {
      if (e.data.size) this.chunks.push(e.data);
    };
    rec.start(250);
    this.rec = rec;
    this.started = Date.now();
    this.quiet.reset();
  }

  /** Throw the running recording away: it was a click, a cough or the mode changed */
  drop() {
    const rec = this.rec;
    this.rec = null;
    this.chunks = [];
    this.started = 0;
    if (!rec) return;
    rec.ondataavailable = null;
    rec.onstop = null;
    if (rec.state !== "inactive") rec.stop();
  }

  /** End the running recorder and take what it holds */
  end(): Promise<Blob | null> {
    const rec = this.rec;
    const chunks = this.chunks;
    this.rec = null;
    this.chunks = [];
    this.started = 0;
    if (!rec) return Promise.resolve(null);
    return new Promise((resolve) => {
      rec.onstop = () => resolve(new Blob(chunks, { type: rec.mimeType || "audio/mp4" }));
      rec.stop();
    });
  }

  /** A long recording: cut the running segment at a soft spot (callSegments.segmentCut decides) */
  tick(db: number, dtMs: number, floorDb: number) {
    if (!this.rec) return false;
    const quiet = this.quiet.feed(db, dtMs, floorDb);
    if (!segmentCut(Date.now() - this.started, quiet)) return false;
    this.cut();
    return true;
  }

  /** End the running segment and transcribe it in the background (a pause ends a segment) */
  hold(): boolean {
    if (!this.rec) return false;
    const parts = this.parts;
    const blob = this.end();
    const seq = parts.push();
    // it starts at once – the transcription runs while the recording goes on – and is waited for when the call ends
    const task = (async () => {
      try {
        const data = await blob;
        parts.done(seq, data && data.size >= MIN_SPEECH_BYTES ? await this.transcribe(data) : "");
        this.onText(parts.text);
      } catch (e) {
        parts.failed(seq);
        this.onError(e instanceof Error ? e.message : String(e));
      }
    })();
    this.running.push(() => task);
    this.quiet.reset();
    return true;
  }

  /** Cut the recording: the segment goes on in the background, the next one starts at once */
  cut() {
    if (!this.hold()) return;
    this.begin();
  }

  /** Take the running recording (its texts and the transcriptions on the way) out of the call */
  take(): Recording {
    const rec: Recording = { parts: this.parts, pending: this.running, blob: this.end() };
    this.parts = new SegmentText();
    this.running = [];
    return rec;
  }

  /** All segments of a recording as one text, in the order in which they were spoken */
  async collect(rec: Recording): Promise<string> {
    try {
      await Promise.allSettled(rec.pending.map((p) => p()));
      const seq = rec.parts.push();
      const blob = await rec.blob;
      rec.parts.done(seq, blob && blob.size >= MIN_SPEECH_BYTES ? await this.transcribe(blob) : "");
    } catch (e) {
      this.onError(e instanceof Error ? e.message : String(e));
    }
    return rec.parts.text;
  }
}
