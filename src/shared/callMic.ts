// The microphone of the call mode (call.ts): opens it and reports its level in dBFS every 50 ms. The level comes from
// an audio worklet (callLevel.worklet.js) that runs in the audio thread, so a window in the background keeps hearing;
// where worklets are missing a timer reads it (throttled in the background).
/// <reference types="vite/client" />
import { levelDb } from "./callVad";
// a file of its own: the app's CSP allows scripts only from itself, not inlined as data: URL
import levelWorkletUrl from "./callLevel.worklet.js?url&no-inline";

/** Time between two level readings */
export const TICK_MS = 50;

export class CallMic {
  /** The open microphone (also what the recorder records) */
  stream: MediaStream | null = null;
  private ctx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private buf: Float32Array<ArrayBuffer> = new Float32Array(1024);
  private timer = 0;
  private worklet: AudioWorkletNode | null = null;

  /**
   * Open the microphone and report levels; call it from a click (browsers need a user gesture for audio). Throws when
   * there is no access. false = `aborted()` became true meanwhile (the call was hung up), everything is released again.
   */
  async open(onLevel: (db: number) => void, aborted: () => boolean): Promise<boolean> {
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
      void this.ctx?.close(); // (null when the call was hung up meanwhile)
      this.ctx = null;
      throw e;
    }
    if (aborted()) return this.drop();
    const source = this.ctx.createMediaStreamSource(this.stream);
    if (!(await this.startWorklet(this.ctx, source, onLevel))) {
      // fallback: a timer reads the level (throttled while the window is in the background)
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 1024;
      this.buf = new Float32Array(this.analyser.fftSize);
      source.connect(this.analyser);
      this.timer = window.setInterval(() => this.tick(onLevel), TICK_MS);
    }
    return aborted() ? this.drop() : true;
  }

  /** Close everything (also after a failed or aborted `open`) */
  release(): void {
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

  private drop(): false {
    this.release();
    return false;
  }

  /** Level from the audio thread (callLevel.worklet.js), so a window in the background keeps hearing */
  private async startWorklet(
    ctx: AudioContext,
    source: MediaStreamAudioSourceNode,
    onLevel: (db: number) => void,
  ): Promise<boolean> {
    try {
      if (!ctx.audioWorklet) return false;
      await ctx.audioWorklet.addModule(levelWorkletUrl);
      const node = new AudioWorkletNode(ctx, "pibar-call-level");
      node.port.onmessage = (e: MessageEvent<number>) => onLevel(e.data);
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

  private tick(onLevel: (db: number) => void) {
    if (!this.analyser) return;
    this.analyser.getFloatTimeDomainData(this.buf);
    onLevel(levelDb(this.buf));
  }
}
