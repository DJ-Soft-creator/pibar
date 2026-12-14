// Microphone of a running call (call.ts): opens it once, measures the level in an audio worklet
// (callLevel.worklet.js runs in the audio thread, so a hidden window keeps hearing; a timer is only the fallback) and
// records the current piece. The controller decides when a piece starts, is thrown away or is cut (callSegments.ts
// cuts the long recordings); the capture and the restart happen synchronously so that no piece is lost.
/// <reference types="vite/client" />
import { levelDb } from "./callVad";
import { toWav } from "./wav";
// a file of its own: the app's CSP allows scripts only from itself, not inlined as data: URL
import levelWorkletUrl from "./callLevel.worklet.js?url&no-inline";

/** How often the level is read (ms); the worklet pushes every 50 ms */
export const TICK_MS = 50;

export function pickMime(): string {
  for (const m of ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg"])
    if (typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported?.(m)) return m;
  return "";
}

export function toBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(",")[1] ?? "");
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

/** A recording as base64 WAV (16 kHz mono), the format the transcription reads */
export async function toWavBase64(blob: Blob): Promise<{ data: string; mime: string }> {
  const wav = await toWav(blob);
  return { data: await toBase64(wav), mime: wav.type || blob.type };
}

export class CallAudio {
  /** Level of the microphone (dBFS) and the tick length; null stops the readings */
  onLevel: ((db: number, dtMs: number) => void) | null = null;
  private stream: MediaStream | null = null;
  private ctx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private buf: Float32Array<ArrayBuffer> = new Float32Array(1024);
  private timer = 0;
  private worklet: AudioWorkletNode | null = null;
  private rec: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  /** When the recording started: the runtime shown in the bar and the question after 30 minutes */
  private recAt = 0;
  /** When the current piece started: how long the piece is (callSegments.ts cuts it) */
  private pieceAt = 0;
  /** close() came while the microphone was still being asked for */
  private closing = false;
  /** Where the level comes from (diagnosis line of the bar): the worklet, the timer fallback or nothing yet */
  levelSource: "" | "worklet" | "timer" = "";
  /** Level readings since the microphone opened, and the loudest one (the watchdog and the diagnosis) */
  ticks = 0;
  loudest = -100;
  private watchdog = 0;
  private rebuilt = false;
  /** A tap or key wakes a suspended audio context (see wake) */
  private gestureWatch = false;
  private readonly onGesture = () => this.wake();

  /** True while a piece is being recorded */
  get recording(): boolean {
    return !!this.rec;
  }

  /** When the running recording started (0 = none); pieces of one recording keep this time */
  get recordingSince(): number {
    return this.recAt;
  }

  /** When the current piece started (0 = none); a cut starts the next piece */
  get pieceSince(): number {
    return this.pieceAt;
  }

  /** Open the microphone; call it from a click (browsers need a user gesture for audio). Throws if denied. */
  async open(): Promise<void> {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error("getUserMedia");
    const AC =
      window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    this.closing = false;
    this.ctx = new AC();
    void this.ctx.resume();
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
    } catch (e) {
      this.close();
      throw e;
    }
    if (this.closing) return this.close(); // hung up while the microphone was asked for
    const source = this.ctx.createMediaStreamSource(this.stream);
    this.ticks = 0;
    this.loudest = -100;
    this.rebuilt = false;
    // fallback: a timer reads the level (throttled while the window is in the background)
    if (await this.startWorklet(this.ctx, source)) this.levelSource = "worklet";
    else this.startTimer(this.ctx, source);
    this.watchdog = window.setTimeout(() => this.checkLevels(), 3000);
    if (this.closing) return this.close();
    // iOS/Safari: a context made outside a tap (the journal's 📞) or interrupted by the switch to recording stays
    // suspended – no level reaches the voice detection, so the automatic mode never hears the end of what was said
    this.ctx.onstatechange = () => this.wake();
    this.wake();
  }

  /**
   * Keep the audio context running: resume it when it is suspended or interrupted, and until that works the next
   * tap or key on the page resumes it (browsers only allow it from a user gesture, a running capture lifts that).
   */
  wake() {
    const ctx = this.ctx;
    if (!ctx || this.closing) return this.unwatchGestures();
    const state = ctx.state as string | undefined;
    if (!state || state === "running" || state === "closed") return this.unwatchGestures();
    this.watchGestures();
    void ctx
      .resume()
      .then(() => {
        if (ctx.state === "running") this.unwatchGestures();
      })
      .catch(() => {});
  }

  private watchGestures() {
    if (this.gestureWatch || typeof document === "undefined") return;
    this.gestureWatch = true;
    for (const ev of ["pointerdown", "touchend", "keydown"])
      document.addEventListener(ev, this.onGesture, { capture: true, passive: true });
  }

  private unwatchGestures() {
    if (!this.gestureWatch || typeof document === "undefined") return;
    this.gestureWatch = false;
    for (const ev of ["pointerdown", "touchend", "keydown"])
      document.removeEventListener(ev, this.onGesture, { capture: true });
  }

  /** Stop the microphone, the level readings and a running recording; safe while open() is still running */
  close() {
    this.closing = true;
    window.clearTimeout(this.watchdog);
    this.watchdog = 0;
    this.dropLevel();
    this.dropRec();
    this.stream?.getTracks().forEach((tr) => tr.stop());
    this.stream = null;
    this.levelSource = "";
    this.unwatchGestures();
    if (this.ctx) this.ctx.onstatechange = null;
    void this.ctx?.close().catch(() => {});
    this.ctx = null;
  }

  /** Level from the audio thread, so a window in the background keeps hearing */
  private async startWorklet(ctx: AudioContext, source: MediaStreamAudioSourceNode): Promise<boolean> {
    try {
      if (!ctx.audioWorklet) return false;
      await ctx.audioWorklet.addModule(levelWorkletUrl);
      const node = new AudioWorkletNode(ctx, "pibar-call-level");
      node.port.onmessage = (e: MessageEvent<number>) => this.level(e.data);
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

  private tick() {
    if (!this.analyser) return;
    this.analyser.getFloatTimeDomainData(this.buf);
    this.level(levelDb(this.buf));
  }

  private level(db: number) {
    this.ticks++;
    this.loudest = Math.max(this.loudest, db);
    this.onLevel?.(db, TICK_MS);
  }

  /** State of the audio context (diagnosis line of the bar) */
  get contextState(): string {
    return (this.ctx?.state as string | undefined) ?? "";
  }

  /**
   * No level, or only digital silence, a few seconds after the microphone opened: some Safari versions deliver
   * nothing to a context made before the microphone. A fresh context with the timer reading replaces it once.
   */
  private checkLevels() {
    this.watchdog = 0;
    if (this.closing || this.rebuilt || !this.stream) return;
    if (this.ticks > 0 && this.loudest > -95) return;
    this.rebuilt = true;
    this.dropLevel();
    void this.ctx?.close().catch(() => {});
    const AC =
      window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    this.ctx = new AC();
    this.startTimer(this.ctx, this.ctx.createMediaStreamSource(this.stream));
    this.ctx.onstatechange = () => this.wake();
    this.wake();
  }

  private startTimer(ctx: AudioContext, source: MediaStreamAudioSourceNode) {
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 1024;
    this.buf = new Float32Array(this.analyser.fftSize);
    source.connect(this.analyser);
    this.timer = window.setInterval(() => this.tick(), TICK_MS);
    this.levelSource = "timer";
  }

  /** Stop the level readings (worklet or timer) without touching the microphone */
  private dropLevel() {
    clearInterval(this.timer);
    this.timer = 0;
    if (this.worklet) this.worklet.port.onmessage = null;
    this.worklet?.disconnect();
    this.worklet = null;
    this.analyser = null;
  }

  /** Start a new recording; a running one is kept (the caller decides to drop it first) */
  beginRec() {
    if (!this.stream || this.rec) return;
    this.start();
    this.recAt = Date.now();
  }

  /** Throw a running recording away (its audio is lost: a click, a pause that was not long enough) */
  dropRec() {
    if (!this.rec) return;
    this.stop();
    this.chunks = [];
    this.recAt = this.pieceAt = 0;
  }

  /**
   * Throw the running piece away and start a new one while the recording goes on (nobody spoke for a while: the
   * recording keeps its start, so its runtime and the 30-minute question do not begin again).
   */
  restartPiece() {
    if (!this.rec || !this.stream) return;
    const run = this.recAt;
    this.stop();
    this.chunks = [];
    this.start();
    this.recAt = run;
  }

  /**
   * Cut a piece out of a long recording: the running recording is stopped and its audio handed over, and with `keep`
   * the next piece starts right away – both at once, so nothing said in between is lost and no pause or hang-up can
   * slip in. The recording keeps its start time, so the shown runtime and the 30-minute question do not start again.
   */
  cutPiece(keep: boolean): Promise<Blob | null> {
    if (!this.rec) return Promise.resolve(null);
    const run = this.recAt;
    const blob = this.stop();
    if (keep && this.stream) {
      this.start(); // start() gives the new piece its own start time
      this.recAt = run;
    } else this.recAt = this.pieceAt = 0;
    return blob;
  }

  private start() {
    const mime = pickMime();
    const rec = new MediaRecorder(this.stream as MediaStream, mime ? { mimeType: mime } : undefined);
    // the recorder fills this very array, so stopping the recording hands its audio over
    const chunks: Blob[] = [];
    rec.ondataavailable = (e) => {
      if (e.data.size) chunks.push(e.data);
    };
    this.chunks = chunks;
    rec.start(250);
    this.rec = rec;
    this.pieceAt = Date.now();
  }

  /** Stop the running recording and hand its audio over (the recorder is gone at once) */
  private stop(): Promise<Blob | null> {
    const rec = this.rec;
    if (!rec) return Promise.resolve(null);
    this.rec = null;
    const chunks = this.chunks;
    this.chunks = [];
    return new Promise((resolve) => {
      rec.onstop = () => {
        const type = rec.mimeType || "audio/mp4";
        resolve(chunks.length ? new Blob(chunks, { type }) : null);
      };
      rec.stop();
    });
  }
}
