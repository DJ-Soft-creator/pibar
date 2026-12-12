// Call mode: a spoken conversation with the Pi session on screen. Listens on the microphone (automatically with
// pause detection or push-to-talk), transcribes, sends the text as a message, reads the answer aloud and listens
// again; speaking while the answer is read can interrupt it (barge-in, setting). Pause/play holds what the phase is
// doing (the table in callSegments.ts), push-to-talk can be locked, a long recording is cut into segments
// (callRecording.ts) and a hang-up while recording keeps what was said as a draft. The app supplies sending,
// transcription, speech and the draft (CallHost), so the desktop window and the webapp share this module.
/// <reference types="vite/client" />
import { CallRecording } from "./callRecording";
import { draftOnHangUp, LatchWatch, latchTimes, pauseEffect, resumeEffect, type Transcript } from "./callSegments";
import { CallMic, TICK_MS } from "./callMic";
import { callCfg, type CallCfg, DEFAULT_CALL, levelDb, Vad, type VadEvent } from "./callVad";
import { t } from "./i18n";
import { playNotifySound } from "./notifySound";
import { toWav } from "./wav";

// settings and voice activity detection live in callVad.ts (pure, tested in call.test.ts)
export { callCfg, DEFAULT_CALL, levelDb, Vad };
export type { CallCfg, VadEvent };

// ---------------------------------------------------------------- the call

export type CallPhase = "starting" | "listening" | "recording" | "transcribing" | "waiting" | "speaking" | "ended";

export interface CallHost {
  /** Send the text to Pi; false = not sent */
  send(text: string): Promise<boolean>;
  transcribe(data: string, mime: string): Promise<string>;
  /** Read aloud; resolves when finished or stopped */
  speak(text: string): Promise<void>;
  stopSpeaking(): void;
  /** Hold the reading aloud where it is / go on there */
  pauseSpeaking(): void;
  resumeSpeaking(): void;
  /** Add text to the input field of the session as a draft (nothing is sent); `hint` tells the user where it went */
  draft(text: string, hint: string): void;
  /** Phase, level or mode changed */
  onChange(): void;
  onError(msg: string): void;
}

/** Listening without speech this long: start the recording again (keeps uploads small) */
const IDLE_RESTART_MS = 15_000;
/** Speech without a pause is cut off after this long (a long recording is sent in segments, callRecording.ts) */
const MAX_SPEECH_MS = 10 * 60_000;
/** Volume of the "still there?" tone (soft, quieter than the "Pi is done" sound) */
const ASK_VOLUME = 0.35;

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
  /** Paused (⏸): the microphone is ignored, a recording stands still, an answer is not read until play */
  paused = false;
  /** Push-to-talk is locked (🔒): recording goes on without holding the button */
  latched = false;
  /** The "recording for 30 minutes – still there?" question is open */
  asking = false;
  /** Microphone level 0…1 for the meter */
  level = 0;
  /** What was heard last (shown in the bar) */
  heard = "";
  /** Minutes after which a locked recording asks "still there?" (for the question's text) */
  readonly askedMin: number;

  private cfg: CallCfg;
  private vad: Vad;
  private mic = new CallMic();
  private rec: CallRecording;
  private watch: LatchWatch;
  private speakToken = 0;
  private pttHeld = false;
  /** Pi's answer that came while paused ("Answer ready ▶") */
  private held: string | null = null;

  constructor(
    cfg: Partial<CallCfg> | undefined,
    private host: CallHost,
  ) {
    this.cfg = callCfg(cfg);
    this.mode = this.cfg.listen;
    this.vad = new Vad(this.cfg.silenceMs);
    this.vad.maxVoicedMs = MAX_SPEECH_MS;
    this.rec = new CallRecording(
      () => this.mic.stream,
      (blob) => this.transcribeBlob(blob),
    );
    const [askMs, answerMs] = latchTimes();
    this.askedMin = Math.round(askMs / 60_000);
    this.watch = new LatchWatch(
      { ask: () => this.onLatchAsk(), timeout: () => this.onLatchTimeout(), end: () => this.unlatch() },
      askMs,
      answerMs,
    );
  }

  /** Pi's answer is waiting for ▶ */
  get answerHeld(): boolean {
    return this.held !== null;
  }

  /** How long the recording has run, without pauses (ms) */
  get recordedMs(): number {
    return this.rec.clock.elapsed(Date.now());
  }

  get active(): boolean {
    return this.phase !== "ended";
  }

  /** Open the microphone and listen; call it from a click (browsers need a user gesture for audio) */
  async start() {
    const open = await this.mic.open(
      (db) => this.onLevel(db, TICK_MS),
      () => this.phase === "ended",
    );
    if (open) this.listen();
  }

  /** Hang up. While recording (or understanding) what was said so far becomes a draft; Pi finishes its answer */
  hangUp() {
    if (this.phase === "ended") return;
    // the last segment is cut before the microphone is released
    const pending = draftOnHangUp(this.phase) && this.phase === "recording" ? this.rec.finish() : null;
    this.phase = "ended";
    this.speakToken++;
    this.latched = false;
    this.asking = false;
    this.held = null;
    this.watch.stop();
    this.host.stopSpeaking();
    this.release();
    this.host.onChange();
    if (pending) void pending.then((r) => this.toDraft(r, t("Call ended – what you said is in the input field")));
  }

  setMode(mode: CallCfg["listen"]) {
    // a recording is not thrown away by a click (it may be long)
    if (mode === this.mode || this.phase === "recording") return;
    this.mode = mode;
    if (this.phase === "listening") {
      this.rec.drop();
      this.listen();
    } else this.host.onChange();
  }

  /** ⏸ / ▶ */
  togglePause() {
    if (this.paused) this.resume();
    else this.pause();
  }

  /** Hold what the phase is doing: ignore the microphone, stand still while recording, hold the answer or the speech */
  pause() {
    if (this.paused || this.phase === "starting" || this.phase === "ended") return;
    const fx = pauseEffect(this.phase);
    this.paused = true;
    if (fx.ignoreMic) this.rec.drop();
    if (fx.holdRecording) {
      this.rec.pause();
      this.watch.pause();
    }
    if (fx.pauseSpeech) {
      this.host.pauseSpeaking();
      this.rec.drop(); // the barge-in recording
    }
    // fx.holdAnswer: answered() keeps the answer while paused
    this.host.onChange();
  }

  /** Go on where pause stopped */
  resume() {
    if (!this.paused) return;
    this.paused = false;
    const fx = resumeEffect(this.phase, this.held !== null);
    if (fx.readHeldAnswer) {
      const say = this.held ?? "";
      this.held = null;
      return this.read(say);
    }
    if (fx.listenAgain) {
      this.vad.reset(false);
      if (this.mode === "auto") this.rec.start();
    }
    if (fx.continueRecording) {
      this.rec.resume();
      this.watch.resume();
    }
    if (fx.resumeSpeech) {
      this.host.resumeSpeaking();
      this.startBargeIn();
    }
    this.host.onChange();
  }

  /** Push-to-talk pressed (also interrupts the answer that is read aloud; ends a locked recording and sends it) */
  pttDown() {
    if (this.latched) return this.unlatch();
    if (this.pttHeld || this.paused) return;
    if (this.phase === "speaking") this.interrupt();
    else if (this.phase !== "listening") return;
    this.pttHeld = true;
    this.enterRecording();
  }

  pttUp() {
    if (!this.pttHeld) return;
    this.pttHeld = false;
    if (this.phase === "recording") void this.finish();
  }

  /** 🔒: lock push-to-talk, the recording goes on without holding the button (also locks one that is held) */
  latch() {
    if (this.latched || this.mode !== "ptt" || this.paused) return;
    if (this.phase === "speaking") this.interrupt();
    else if (this.phase !== "listening" && this.phase !== "recording") return;
    this.pttHeld = false;
    this.latched = true;
    if (this.phase !== "recording") this.enterRecording();
    this.watch.start();
    this.host.onChange();
  }

  /** 🔒 again or the talk button: the locked recording ends and is sent */
  unlatch() {
    if (!this.latched) return;
    this.latched = false;
    this.asking = false;
    this.watch.stop();
    if (this.phase === "recording") void this.finish();
    else this.host.onChange();
  }

  /** The "still there?" question: true = go on (asks again in 30 minutes), false = end the recording and send it */
  answerLatch(keepGoing: boolean) {
    if (!this.asking) return;
    this.asking = false;
    this.watch.answer(keepGoing);
    this.host.onChange();
  }

  /** Pi's answer is complete (agent settled): read it aloud, then listen again (held while paused) */
  answered(text: string) {
    if (this.phase === "ended" || this.phase === "recording" || this.phase === "transcribing") return;
    const say = text.trim();
    if (!say) return this.listen();
    if (this.paused) {
      this.held = say;
      return this.host.onChange();
    }
    this.read(say);
  }

  // ------------------------------------------------------------ internals

  private read(say: string) {
    const token = ++this.speakToken;
    this.rec.drop();
    this.phase = "speaking";
    this.startBargeIn();
    this.host.onChange();
    this.host
      .speak(say)
      .catch((e: unknown) => this.host.onError(e instanceof Error ? e.message : String(e)))
      .finally(() => {
        if (token === this.speakToken && this.phase === "speaking") this.listen();
      });
  }

  /** While an answer is read, speech can interrupt it: the recording and a stricter detection run */
  private startBargeIn() {
    if (this.mode === "auto" && this.cfg.bargeIn && !this.paused) {
      this.vad.reset(true);
      this.rec.start();
    }
  }

  private interrupt() {
    this.speakToken++;
    this.host.stopSpeaking();
  }

  private listen() {
    if (this.phase === "ended") return;
    this.phase = "listening";
    this.vad.reset(false);
    this.rec.drop();
    if (this.mode === "auto" && !this.paused) this.rec.start();
    this.host.onChange();
  }

  private onLevel(db: number, dtMs: number) {
    if (this.phase === "ended") return;
    const lvl = this.paused ? 0 : Math.max(0, Math.min(1, (db + 60) / 50));
    const moved = Math.abs(lvl - this.level) > 0.04;
    this.level = lvl;
    if (!this.paused) {
      if (this.mode === "auto") {
        const auto =
          this.phase === "listening" || this.phase === "recording" || (this.phase === "speaking" && this.cfg.bargeIn);
        if (auto) this.onVad(this.vad.feed(db, dtMs));
      }
      // long recordings are cut into segments at quiet moments (push-to-talk too: its detection keeps the default floor)
      if (this.phase === "recording") this.rec.level(db > this.vad.threshold());
    }
    if (moved) this.host.onChange();
  }

  private onVad(ev: VadEvent) {
    if (ev === "start") {
      if (this.phase === "speaking") this.interrupt();
      this.enterRecording();
    } else if (ev === "end" && this.phase === "recording") {
      void this.finish();
    } else if (ev === "discard" && this.phase === "recording") {
      this.listen();
    } else if (this.phase === "listening" && !this.vad.speaking && this.rec.open && this.rec.openMs > IDLE_RESTART_MS) {
      this.rec.drop();
      this.rec.start();
    }
  }

  /** Speech or the talk button starts the recording of an utterance */
  private enterRecording() {
    this.rec.begin();
    this.phase = "recording";
    this.host.onChange();
  }

  private onLatchAsk() {
    this.asking = true;
    playNotifySound("soft", ASK_VOLUME);
    this.host.onChange();
  }

  /** Nobody answered "still there?": the recording stops and its text becomes a draft, nothing is sent */
  private onLatchTimeout() {
    this.asking = false;
    this.latched = false;
    if (this.phase === "recording") void this.finish(true);
    else this.host.onChange();
  }

  private async transcribeBlob(blob: Blob): Promise<string> {
    const wav = await toWav(blob);
    return (await this.host.transcribe(await toBase64(wav), wav.type || blob.type)).trim();
  }

  /** What a recording with a failed segment leaves: the text up to it as a draft, the error shown */
  private toDraft(r: Transcript | null, hint: string) {
    if (!r) return;
    if (r.failedAt !== null) this.host.onError(r.error instanceof Error ? r.error.message : String(r.error));
    if (r.text)
      this.host.draft(
        r.text,
        r.failedAt === null
          ? hint
          : t("A part of the recording could not be understood – the text up to there is in the input field"),
      );
  }

  /** End of what was said: understand it (all segments) and send it – or only keep it as a draft */
  private async finish(draftOnly = false) {
    this.latched = false;
    this.asking = false;
    this.watch.stop();
    this.phase = "transcribing";
    this.host.onChange();
    try {
      const r = await this.rec.finish();
      if ((this.phase as CallPhase) === "ended")
        return this.toDraft(r, t("Call ended – what you said is in the input field"));
      if (this.phase !== "transcribing") return;
      if (draftOnly || (r && r.failedAt !== null)) {
        this.toDraft(r, t("Recording ended – the text is in the input field"));
        return this.listen();
      }
      const text = r?.text ?? "";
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
    this.mic.release();
    this.rec.drop();
    this.level = 0;
  }
}
