// Call mode: a spoken conversation with the Pi session on screen – listen (auto or push-to-talk), transcribe, send,
// read the answer aloud, listen again; speaking can interrupt the answer (barge-in). Plus the phone control of
// specification 2.4: ⏸/▶ pause and play in every phase, 🔒 latched push-to-talk, the running time of a recording,
// long recordings in segments (callAudio.ts, callSegments.ts), the question after 30 minutes. The microphone (and
// its segments) is callAudio.ts, the voice activity callVad.ts; sending, transcription, speech, drafts and questions
// come from the app (CallHost), so the desktop window and the webapp share this module.
import { t } from "./i18n";
import { CallAudio, CallRecorder, IDLE_RESTART_MS, wavAudio, type Recording } from "./callAudio";
import { ASK_TIMEOUT_MS, type PausePart, pausePart, RecordingClock } from "./callSegments";
import { callCfg, type CallCfg, Vad } from "./callVad";

export type CallPhase = "starting" | "listening" | "recording" | "transcribing" | "waiting" | "speaking" | "ended";

/** The answer to a question of the call: go on, or end the recording */
export type CallAsk = "continue" | "stop";

export interface CallHost {
  /** Send the text to Pi; false = not sent */
  send(text: string): Promise<boolean>;
  transcribe(data: string, mime: string): Promise<string>;
  /** Read aloud; resolves when finished or stopped */
  speak(text: string): Promise<void>;
  stopSpeaking(): void;
  /** Hold the reading aloud where it is (⏸, table 2.4) */
  pauseSpeaking(): void;
  /** Read on at the same place (▶, table 2.4) */
  resumeSpeaking(): void;
  /** Put a text into the input of the session as a draft; it is never sent to Pi */
  draft(text: string): void;
  /** Ask something while the call runs (the question after 30 minutes); resolves with the answer */
  ask(question: string): Promise<CallAsk>;
  /** Phase, level or mode changed */
  onChange(): void;
  onError(msg: string): void;
}

/** The running time in the bar and the 30-minute question are checked this often */
const CLOCK_MS = 1000;

export class CallController {
  phase: CallPhase = "starting";
  mode: CallCfg["listen"];
  /** Paused (⏸): the microphone is ignored and the reading aloud holds (table 2.4) */
  paused = false;
  /** Latched (🔒 in push-to-talk): the recording goes on without holding the button */
  latched = false;
  /** Microphone level 0…1 for the meter */
  level = 0;
  /** What was heard last (shown in the bar) */
  heard = "";
  /** An answer arrived while the call was paused and is not read yet ("Answer ready ▶") */
  answerReady = false;
  /** A hint for the bar (e.g. that a recording ended and its text lies in the input) */
  note = "";
  /** When the running recording began (0 = none); the bar shows its time */
  recordingSince = 0;

  private cfg: CallCfg;
  private vad: Vad;
  private clock = new RecordingClock();
  private audio: CallAudio;
  private rec: CallRecorder;
  private pendingAnswer = "";
  private pausedFrom: CallPhase | null = null;
  private asking = false;
  private askTimer = 0;
  private clockTimer = 0;
  private speakToken = 0;
  private pttHeld = false;

  constructor(
    cfg: Partial<CallCfg> | undefined,
    private host: CallHost,
  ) {
    this.cfg = callCfg(cfg);
    this.mode = this.cfg.listen;
    this.vad = new Vad(this.cfg.silenceMs);
    this.audio = new CallAudio();
    this.rec = new CallRecorder(
      () => this.audio.source,
      async (blob) => (await this.transcribe(blob)).trim(),
      (text) => {
        // what has been transcribed so far, shown while the recording goes on
        if (this.phase === "recording" || this.latched) this.heard = text;
      },
      (msg) => this.host.onError(msg),
    );
  }

  get active(): boolean {
    return this.phase !== "ended";
  }

  /** How long the running recording has been going (the paused time left out) */
  runningMs(now = Date.now()): number {
    return this.clock.elapsed(now);
  }

  /** Open the microphone and listen; call it from a click (browsers need a user gesture for audio) */
  async start() {
    try {
      await this.audio.open((db, dt) => this.onLevel(db, dt));
    } catch (e) {
      this.audio.release();
      throw e;
    }
    if (this.phase === "ended") return this.release();
    clearInterval(this.clockTimer);
    this.clockTimer = window.setInterval(() => this.tickClock(), CLOCK_MS);
    this.listen();
  }

  /** End the call; what was recorded goes into the input as a draft, never as a message */
  hangUp() {
    if (this.phase === "ended") return;
    this.phase = "ended";
    this.paused = false;
    this.pausedFrom = null;
    this.answerReady = false;
    this.pendingAnswer = "";
    this.speakToken++;
    this.host.stopSpeaking();
    const rec = this.rec.take();
    this.release();
    this.draft(rec);
    this.host.onChange();
  }

  setMode(mode: CallCfg["listen"]) {
    if (mode === this.mode) return;
    this.mode = mode;
    if (mode !== "ptt") {
      this.latched = false;
      this.pttHeld = false;
    }
    if (this.phase === "listening" || this.phase === "recording") {
      this.rec.drop();
      this.listen();
    } else this.host.onChange();
  }

  // ------------------------------------------------------------ pause / play (table 2.4)

  /** ⏸ Pause (table 2.4): the microphone is ignored, a segment ends and is transcribed, an answer waits unread, the reading holds */
  pause() {
    if (this.phase === "ended" || this.paused) return;
    this.paused = true;
    this.pausedFrom = this.phase;
    this.level = 0;
    const part: PausePart | null = pausePart(this.phase);
    if (part === "recording") this.rec.hold();
    else if (part === "speech") this.host.pauseSpeaking();
    this.clock.pause(Date.now());
    this.host.onChange();
  }

  /** ▶ Play: go on in the phase the call was paused in; an answer that arrived meanwhile is read now (table 2.4) */
  resume() {
    if (this.phase === "ended" || !this.paused) return;
    const from = this.pausedFrom ?? this.phase;
    this.paused = false;
    this.pausedFrom = null;
    this.clock.resume(Date.now());
    if (this.answerReady) {
      const say = this.pendingAnswer;
      this.answerReady = false;
      this.pendingAnswer = "";
      this.readAloud(say);
      return;
    }
    if (from === "speaking") this.host.resumeSpeaking();
    else if (from === "recording") {
      if (!this.rec.recording) this.rec.begin();
      this.noteStart();
    } else if (from === "listening" && this.mode === "auto") this.listen();
    this.host.onChange();
  }

  // ------------------------------------------------------------ push-to-talk, latched

  /** Push-to-talk pressed (also interrupts the answer that is read aloud) */
  pttDown() {
    if (this.pttHeld || this.paused) return;
    if (this.latched) return this.unlatch();
    if (this.phase === "speaking") this.interrupt();
    else if (this.phase !== "listening") return;
    this.pttHeld = true;
    if (!this.rec.recording) this.rec.begin();
    this.phase = "recording";
    this.noteStart();
    this.host.onChange();
  }

  pttUp() {
    if (this.latched || !this.pttHeld) return;
    this.pttHeld = false;
    if (this.phase === "recording") void this.finish();
  }

  /** 🔒 in push-to-talk: the recording goes on without holding the button */
  latch() {
    if (this.mode !== "ptt" || this.paused || this.latched) return;
    if (this.phase === "speaking") this.interrupt();
    else if (this.phase !== "listening") return;
    this.latched = true;
    this.pttHeld = false;
    if (!this.rec.recording) this.rec.begin();
    this.phase = "recording";
    this.noteStart();
    this.host.onChange();
  }

  /** 🔒 again (or the talk button): the latched recording ends and what was said is sent */
  unlatch() {
    if (!this.latched) return;
    this.latched = false;
    if (this.phase === "recording") void this.finish();
    else this.host.onChange();
  }

  /** Pi's answer is complete (agent settled): read it aloud, then listen again */
  answered(text: string) {
    if (this.phase === "ended" || this.phase === "recording" || this.phase === "transcribing") return;
    const say = text.trim();
    if (!say) return this.listen();
    if (this.paused) {
      // paused: the answer is kept but not read ("Answer ready ▶")
      this.answerReady = true;
      this.pendingAnswer = say;
      return this.host.onChange();
    }
    this.readAloud(say);
  }

  // ------------------------------------------------------------ internals

  private interrupt() {
    this.speakToken++;
    this.host.stopSpeaking();
  }

  private readAloud(say: string) {
    const token = ++this.speakToken;
    this.rec.drop();
    this.phase = "speaking";
    if (this.mode === "auto" && this.cfg.bargeIn) {
      this.vad.reset(true);
      this.rec.begin();
    }
    this.host.onChange();
    this.host
      .speak(say)
      .catch((e: unknown) => this.host.onError(e instanceof Error ? e.message : String(e)))
      .finally(() => {
        if (token === this.speakToken && this.phase === "speaking" && !this.paused) this.listen();
      });
  }

  private listen() {
    if (this.phase === "ended") return;
    this.phase = "listening";
    this.vad.reset(false);
    this.rec.drop();
    if (this.mode === "auto" && !this.paused) this.rec.begin();
    this.host.onChange();
  }

  /** Once a second: the running time in the bar and the question after 30 minutes */
  private tickClock() {
    if (this.phase === "ended") return;
    if (this.recordingSince) this.host.onChange();
    if (this.paused || this.asking) return;
    const due = this.clock.due(Date.now());
    if (due === "timeout") void this.timeUp();
    else if (due === "ask") void this.askStillThere();
  }

  private onLevel(db: number, dtMs: number) {
    if (this.phase === "ended") return;
    const lvl = this.paused ? 0 : Math.max(0, Math.min(1, (db + 60) / 50));
    const moved = Math.abs(lvl - this.level) > 0.04;
    this.level = lvl;
    if (this.paused) {
      if (moved) this.host.onChange();
      return;
    }
    if (this.mode === "auto") {
      const auto =
        this.phase === "listening" || this.phase === "recording" || (this.phase === "speaking" && this.cfg.bargeIn);
      if (auto) this.onVad(this.vad.feed(db, dtMs));
    } else if (this.latched && this.phase === "recording") {
      // latched: the voice activity only finds the soft spots, the recording ends with unlatch()
      this.vad.feed(db, dtMs);
    }
    if (this.phase === "recording") this.rec.tick(db, dtMs, this.vad.floor);
    if (moved) this.host.onChange();
  }

  private onVad(ev: "start" | "end" | "discard" | null) {
    if (ev === "start") {
      if (this.phase === "speaking") this.interrupt();
      if (!this.rec.recording) this.rec.begin();
      this.phase = "recording";
      this.noteStart();
      this.host.onChange();
    } else if (ev === "end" && this.phase === "recording") {
      void this.finish();
    } else if (ev === "discard" && this.phase === "recording") {
      this.listen();
    } else if (
      this.phase === "listening" &&
      !this.vad.speaking &&
      this.rec.recording &&
      Date.now() - this.rec.since > IDLE_RESTART_MS
    ) {
      this.rec.drop();
      this.rec.begin();
    }
  }

  /** The running recording begins (or goes on): the bar shows its time, the 30-minute clock starts, the note goes */
  private noteStart() {
    if (this.recordingSince) return;
    this.recordingSince = Date.now();
    this.clock.start(this.recordingSince);
    this.note = "";
  }

  /** The running recording ends here: no running time and no 30-minute clock any more */
  private stopClock() {
    this.recordingSince = 0;
    this.clock.stop();
  }

  /** What was recorded goes into the input as a draft (never sent): hanging up, or a recording that ended */
  private draft(rec: Recording) {
    void this.rec.collect(rec).then((text) => text && this.host.draft(text));
  }

  /** The end of what was said: all segments, then the message (auto mode, released push-to-talk, unlatched 🔒) */
  private async finish() {
    this.phase = "transcribing";
    this.stopClock();
    this.host.onChange();
    const text = await this.rec.collect(this.rec.take()); // all segments, in order
    if (this.phase !== "transcribing") return;
    if (!text) return this.listen();
    this.heard = text;
    this.phase = "waiting";
    this.host.onChange();
    try {
      if (!(await this.host.send(text)) && this.phase === "waiting") this.listen();
    } catch (e) {
      this.host.onError(e instanceof Error ? e.message : String(e));
      if (this.phase === "waiting") this.listen();
    }
  }

  private async transcribe(blob: Blob): Promise<string> {
    const wav = await wavAudio(blob);
    return (await this.host.transcribe(wav.data, wav.mime)).trim();
  }

  /** 30 minutes of recording: ask whether the user is still there; no answer in 5 minutes ends the recording */
  private async askStillThere() {
    this.asking = true;
    this.clock.shown(Date.now());
    try {
      const answer = await Promise.race([
        this.host.ask(t("Recording has been running for 30 minutes – still there?")),
        new Promise<CallAsk>((resolve) => {
          this.askTimer = window.setTimeout(() => resolve("stop"), ASK_TIMEOUT_MS);
        }),
      ]);
      if (this.phase === "ended") return;
      if (answer === "continue") this.clock.continued(Date.now());
      else await this.timeUp();
    } finally {
      clearTimeout(this.askTimer);
      this.asking = false;
    }
  }

  /** No answer in 5 minutes: the recording stops, is transcribed and lies in the input as a draft */
  private async timeUp() {
    const rec = this.rec.take();
    this.latched = false;
    this.pttHeld = false;
    this.stopClock();
    if (this.phase === "recording") this.listen();
    this.note = t("Recording ended – the text is in the input field.");
    this.host.onChange();
    this.draft(rec);
  }

  /** Close the call: microphone, timers and the running time of the recording */
  private release() {
    clearInterval(this.clockTimer);
    clearTimeout(this.askTimer);
    this.audio.release();
    this.stopClock();
    this.level = 0;
  }
}
