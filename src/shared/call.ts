// Call mode: a spoken conversation with the Pi session on screen. Listens on the microphone (automatically with
// pause detection or push-to-talk), transcribes, sends the text as a message, reads the answer aloud and listens
// again; speaking while the answer is read can interrupt it (barge-in, setting). A long recording is cut into pieces
// (callSegments.ts), the talk button can be latched with 🔒 (callLatch.ts), ⏸ pauses in every phase without throwing
// anything away, and a recording that runs for 30 minutes asks whether it goes on (callTiming.ts). The app supplies
// sending, transcription, speech and the draft (CallHost), so the desktop window and the webapp share this module.
import { AskWatch } from "./callAsk";
import { CallAudio } from "./callAudio";
import { CallDraft } from "./callDraft";
import { CallSpeech } from "./callSpeech";
import { PttLatch } from "./callLatch";
import { cutSegment, SEGMENT_CHECK_MS } from "./callSegments";
import { callCfg, Vad, type CallCfg, type VadEvent } from "./callVad";

export type CallPhase = "starting" | "listening" | "recording" | "transcribing" | "waiting" | "speaking" | "ended";

/** The answer to the question after 30 minutes: "continue" records on, "end" stops the recording and drafts it */
export type AskAnswer = "continue" | "end";

/** Why the running recording ends: a long recording is cut, ⏸ holds, the end of what was said sends it */
type PieceEnd = "cut" | "pause" | "send" | "draft";

/** Something the bar should point out: "drafted" = a recording ended and its text lies in the input */
export type CallHint = "" | "drafted";

export interface CallHost {
  /** Send the text to Pi; false = not sent */
  send(text: string): Promise<boolean>;
  transcribe(data: string, mime: string): Promise<string>;
  /** Read aloud; resolves when it has finished, was stopped, or is paused by us (pauseSpeaking) */
  speak(text: string): Promise<void>;
  stopSpeaking(): void;
  /** ⏸ while an answer is read: the reading holds at this place */
  pauseSpeaking(): void;
  /** ▶: the reading goes on where it held */
  resumeSpeaking(): void;
  /** Put what was heard into the input as a draft – not sent (hang up, a recording that ended on its own) */
  draft(text: string): void | Promise<void>;
  /** The recording has been running for 30 minutes: ask whether it goes on; the answer may take 5 minutes */
  ask(text: string): Promise<AskAnswer>;
  /** Phase, level, mode or pause changed */
  onChange(): void;
  onError(msg: string): void;
}

/** Listening without speech this long: start the recording again (keeps the pieces small) */
const IDLE_RESTART_MS = 15_000;
/** Pieces in a row that could not be transcribed: the recording then ends with what was heard so far */
const PIECE_FAILS = 2;

function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export class CallController {
  phase: CallPhase = "starting";
  mode: CallCfg["listen"];
  /** ⏸ was pressed: the microphone is ignored and the reading holds until ▶ (replaces the old "mute") */
  paused = false;
  /** A recording ended on its own and its text lies in the input */
  hint: CallHint = "";
  /** Microphone level 0…1 for the meter */
  level = 0;
  /** What was heard last (shown in the bar) */
  heard = "";
  /** The last level in dBFS (diagnosis line of the bar) */
  db = -100;

  private cfg: CallCfg;
  private vad: Vad;
  private audio = new CallAudio();
  private latchState = new PttLatch();
  private words!: CallDraft;
  private ask!: AskWatch;
  private speech!: CallSpeech;
  private segTimer = 0;
  private cutting = false;
  private recEnding = false;
  private pieceFails = 0;
  private starts: Promise<void> | null = null;
  private ends: Promise<boolean> | null = null;

  constructor(
    cfg: Partial<CallCfg> | undefined,
    private host: CallHost,
  ) {
    this.cfg = callCfg(cfg);
    this.mode = this.cfg.listen;
    this.vad = new Vad(this.cfg.silenceMs);
    this.audio.onLevel = (db, dt) => this.onLevel(db, dt);
    // the pieces of a recording and the reading of an answer (both need the app, so they are built here)
    this.words = new CallDraft(this.host);
    this.ask = new AskWatch({
      ask: (text) => this.host.ask(text),
      end: () => this.endRecording(),
      onError: (e) => this.host.onError(errText(e)),
      change: () => this.host.onChange(),
      since: () => this.audio.recordingSince,
    });
    this.speech = new CallSpeech({
      speak: (text) => this.host.speak(text),
      stop: () => this.host.stopSpeaking(),
      pause: () => this.host.pauseSpeaking(),
      resume: () => this.host.resumeSpeaking(),
      paused: () => this.paused,
      listening: () => this.bargeIn(),
      done: () => this.listen(),
      change: () => this.host.onChange(),
      onError: (e) => this.host.onError(errText(e)),
    });
  }

  get active(): boolean {
    return this.phase !== "ended";
  }

  /** Hang up was pressed and the last words are still being transcribed (the microphone is closed already) */
  get ending(): boolean {
    return !!this.ends;
  }

  /** 🔒 keeps the recording running without holding the talk button (push-to-talk only) */
  get latched(): boolean {
    return this.latchState.latched;
  }

  /** The answer arrived while the call was paused and is not read yet – the bar shows "Answer ready ▶" */
  get ready(): boolean {
    return this.speech.ready;
  }

  /** When the running recording started (0 = none): the bar shows "Recording mm:ss" from it */
  get recordingSince(): number {
    return this.audio.recordingSince;
  }

  /** One line for the diagnosis in the bar: level, floor, threshold, phase and where the level comes from */
  diag(): string {
    const r = (n: number) => Math.round(n);
    const a = this.audio;
    const speech = this.vad.speaking ? " · speech" : "";
    return (
      `${r(this.db)} dB · floor ${r(this.vad.floor)} · thr ${r(this.vad.threshold())} · ${this.phase}${speech} · ` +
      `${a.levelSource || "-"} ${a.contextState} · n=${a.ticks} · max ${r(a.loudest)}`
    );
  }

  /** Open the microphone and listen; call it from a click (browsers need a user gesture for audio) */
  start(): Promise<void> {
    if (this.phase === "ended") return Promise.resolve();
    // one microphone for the whole call: a second start() waits for the first one instead of opening another
    this.starts ??= this.open().catch((e: unknown) => {
      this.starts = null;
      throw e;
    });
    return this.starts;
  }

  private async open(): Promise<void> {
    try {
      await this.audio.open();
    } catch (e) {
      this.stop();
      throw e; // no microphone, no call: the caller shows the reason
    }
    if (this.phase === "ended")
      this.stop(); // hung up while the microphone was asked for
    else this.listen();
  }

  /** ⏸ in every phase: nothing is heard, read or sent, and nothing that was transcribed is thrown away */
  pause() {
    if (this.paused || this.phase === "ended" || this.ends) return;
    this.paused = true;
    this.hint = "";
    if (this.phase === "recording") {
      // a pause is the end of the piece: what was said is transcribed and kept, the recording stops here
      this.stopSegTimer();
      this.phase = "listening";
      void this.endPiece("pause");
    } else if (this.phase === "speaking") this.speech.pause();
    else {
      this.latchState.reset();
      this.stopSegTimer();
      // a piece that is on its way to the transcription is not touched, only a recorder that still runs
      if (!this.cutting && !this.recEnding) this.audio.dropRec();
    }
    this.host.onChange();
  }

  /** ▶: listening, recording, reading and the answer that waited go on where they held */
  resume() {
    if (!this.paused || this.phase === "ended" || this.ends) return;
    this.paused = false;
    this.hint = "";
    if (this.speech.readWaiting()) return; // "Answer ready ▶": the answer that waited is read now
    if (this.phase === "speaking") this.speech.resume();
    else if (this.phase !== "transcribing") this.listen();
    this.host.onChange();
  }

  /** Push-to-talk pressed (also interrupts the answer that is read aloud) */
  pttDown() {
    if (!this.talkable()) return;
    if (this.phase === "speaking") this.speech.stop();
    else if (this.phase !== "listening") return;
    const act = this.latchState.down();
    if (act === "record") this.startRecording();
    else if (act === "send") this.endUtterance();
  }

  /** The held button was released: what was said is finished and sent */
  pttUp() {
    if (this.ends || this.phase === "ended") return;
    if (this.latchState.up() === "send") this.endUtterance();
  }

  /** 🔒 was tapped: the recording runs without holding – again (or the talk button) ends it */
  latch() {
    if (!this.talkable() || this.latched) return;
    if (this.phase === "speaking") this.speech.stop();
    else if (this.phase !== "listening" && this.phase !== "recording") return;
    if (this.latchState.toggle() === "record") this.startRecording();
    else this.endUtterance();
  }

  /** 🔒 or the talk button again: the latched recording ends and what was said is sent */
  unlatch() {
    if (this.ends || !this.latchState.active) return;
    if (this.latchState.toggle() === "send") this.endUtterance();
  }

  private talkable(): boolean {
    return !this.paused && !this.ends && this.mode === "ptt" && this.phase !== "ended";
  }

  /** Two hang-ups at once end the call once; the promise says whether it really ended */
  hangUp(): Promise<boolean> {
    if (this.phase === "ended") return Promise.resolve(true);
    if (!this.ends) {
      this.ends = this.endCall().finally(() => {
        this.ends = null;
        if (this.active) this.listen(); // the draft was refused: the call goes on
      });
      this.host.onChange(); // the first click shows at once, even while the last words are transcribed
    }
    return this.ends;
  }

  setMode(mode: CallCfg["listen"]) {
    if (mode === this.mode) return;
    this.mode = mode;
    this.latchState.reset();
    if (this.phase === "listening" || this.phase === "recording") this.listen();
    else this.host.onChange();
  }

  /** Pi's answer is complete (agent settled): read it aloud, then listen again */
  answered(text: string) {
    if (this.ends || this.phase === "ended" || this.phase === "recording" || this.phase === "transcribing") return;
    const say = text.trim();
    if (!say) return this.listen();
    this.stopSegTimer();
    this.audio.dropRec();
    this.phase = this.paused ? "waiting" : "speaking";
    this.speech.read(say);
  }

  /** Speak while an answer is read (setting): listen for the interruption without leaving the "speaking" phase */
  private bargeIn() {
    if (this.mode !== "auto" || !this.cfg.bargeIn || this.paused) return;
    this.vad.reset(true);
    this.beginPiece();
  }

  private listen() {
    if (this.phase === "ended") return;
    this.phase = this.latchState.active ? "recording" : "listening";
    // the reading of an answer can interrupt the audio context (iOS): without levels nothing is heard
    this.audio.wake();
    this.vad.reset(false);
    this.audio.dropRec();
    this.stopSegTimer();
    if (this.latchState.active || (this.mode === "auto" && !this.paused)) this.beginPiece();
    this.host.onChange();
  }

  /** Start recording: the phase becomes "recording" and the piece, its timers and the 30-minute clock start */
  private startRecording() {
    if (this.phase === "ended" || this.paused || this.phase === "recording") return;
    // automatic mode records already while listening (the start of what was said is kept): the piece goes on,
    // only the phase changes – without it the end of what was said is never noticed
    this.phase = "recording";
    this.beginPiece();
    this.host.onChange();
  }

  private beginPiece() {
    if (this.paused || this.ends || this.audio.recording) return;
    this.audio.beginRec();
    this.ask.start(Date.now());
    this.startSegTimer();
  }

  private onLevel(db: number, dtMs: number) {
    if (this.phase === "ended" || this.ends) return;
    this.db = db;
    const lvl = this.paused ? 0 : Math.max(0, Math.min(1, (db + 60) / 50));
    const moved = Math.abs(lvl - this.level) > 0.04;
    this.level = lvl;
    if (!this.paused) {
      // also in push-to-talk: the voice activity tells where the room is quiet and a piece can be cut there
      const ev = this.vad.feed(db, dtMs);
      if (this.mode === "auto" && this.autoMode()) this.onVad(ev);
    }
    this.checkTime();
    if (moved) this.host.onChange();
  }

  /** Whether the voice activity decides what happens now (automatic mode, also while an answer is read) */
  private autoMode(): boolean {
    return this.phase === "listening" || this.phase === "recording" || (this.phase === "speaking" && this.cfg.bargeIn);
  }

  private onVad(ev: VadEvent) {
    if (ev === "start") {
      if (this.phase === "speaking") this.speech.stop();
      this.startRecording();
    } else if (ev === "end" && this.phase === "recording") this.endUtterance();
    else if (ev === "discard" && this.phase === "recording") this.listen();
    else if (this.phase === "listening" && !this.vad.speaking && this.audio.recording) {
      // nobody speaks for a while: a new piece keeps the uploads small – the recording and its 30 minutes go on
      if (Date.now() - this.audio.pieceSince > IDLE_RESTART_MS) {
        this.audio.restartPiece();
        this.startSegTimer();
      }
    }
  }

  /** Length of the running recording and the 30-minute question (callTiming.ts), checked on every level tick */
  private checkTime() {
    if (this.paused || this.phase === "ended" || this.ends) return;
    if (this.audio.recordingSince === 0) return;
    if (!this.cutting && !this.recEnding && cutSegment(Date.now() - this.audio.pieceSince, this.vad.quietMs))
      this.cutPiece();
    const ask = this.ask.due(Date.now());
    if (ask === "ask") void this.ask.check();
    else if (ask === "timeout") void this.endRecording();
  }

  private startSegTimer() {
    this.stopSegTimer();
    if (this.audio.recordingSince === 0) return;
    this.segTimer = window.setInterval(() => this.checkTime(), SEGMENT_CHECK_MS);
  }

  private stopSegTimer() {
    clearInterval(this.segTimer);
    this.segTimer = 0;
  }

  /** What was said is finished (a pause in automatic mode, the button released, 🔒 ended): send it */
  private endUtterance() {
    if (this.phase !== "recording") return this.listen();
    void this.endPiece("send");
  }

  /**
   * A long recording is cut here (callSegments.ts): the piece is transcribed and the recording goes on. After a few
   * failures in a row the recording ends with what was heard so far.
   */
  private cutPiece() {
    if (this.cutting || this.recEnding || this.audio.pieceSince === 0) return;
    this.cutting = true;
    void this.endPiece("cut");
  }

  /** Whether the recording goes on: push-to-talk needs the held button or 🔒, automatic mode keeps listening */
  private wantRec(): boolean {
    if (this.paused || this.ends || this.phase === "ended") return false;
    return this.mode === "ptt" ? this.latchState.active : this.phase === "listening" || this.phase === "recording";
  }

  /**
   * End the recording that is running and hand its piece to the words (callDraft.ts): a long recording is cut ("cut"),
   * ⏸ holds ("pause"), the end of what was said sends it ("send") and a recording that ended on its own puts it into
   * the input ("draft"). The audio leaves the recorder at once, so a pause or a hang-up cannot take it away.
   */
  private endPiece(why: PieceEnd): Promise<void> {
    if (this.audio.recordingSince === 0) return Promise.resolve();
    const blob = this.audio.cutPiece(why === "cut" && this.wantRec());
    this.stopSegTimer();
    if (why === "send") {
      this.latchState.reset();
      this.phase = "transcribing";
    } else if (why === "pause") this.phase = "listening";
    else if (why === "draft") {
      this.ask.stop();
      this.latchState.reset();
    }
    this.host.onChange();
    return this.words
      .add(blob)
      .then(() => this.afterPiece(why, true))
      .catch((e: unknown) => {
        this.host.onError(errText(e));
        return this.afterPiece(why, false);
      });
  }

  /** What happens with the piece that was handed over: the recording goes on, holds, is sent or lies in the input */
  private async afterPiece(why: PieceEnd, ok: boolean): Promise<void> {
    if (this.phase === "ended") return;
    if (why === "cut") {
      this.cutting = false;
      this.pieceFails = ok ? 0 : this.pieceFails + 1;
      if (!ok && this.pieceFails >= PIECE_FAILS && this.wantRec()) return void this.endPiece("send");
      if (this.audio.recording) this.startSegTimer();
      this.host.onChange();
      return;
    }
    if (why === "pause") {
      if (this.paused) this.audio.dropRec();
      this.host.onChange();
      return;
    }
    if (why === "send") {
      if (ok) {
        const text = this.words.take();
        if (text) {
          this.heard = text;
          this.phase = "waiting";
          this.host.onChange();
          void this.send(text);
          return;
        }
      } else if (this.words.heard) {
        // the piece could not be transcribed: what was heard before lies in the input instead of being lost
        await this.draftWords();
        return;
      }
    } else await this.draftWords();
    this.recEnding = false;
    this.listen();
  }

  /** Hand the words that were heard over as a draft and point at them in the bar */
  private async draftWords(): Promise<void> {
    try {
      await this.words.handOver();
      this.hint = "drafted";
    } catch (e) {
      // the app refused the draft: the words stay and can be handed over again
      this.host.onError(errText(e));
    }
  }

  private async send(text: string) {
    try {
      if (!(await this.host.send(text)) && this.phase === "waiting") this.listen();
    } catch (e) {
      this.host.onError(errText(e));
      if (this.phase === "waiting") this.listen();
    }
  }

  /**
   * Hang up: the reading and the microphone stop at once, what was heard goes into the input FIRST and the call is
   * torn down only after that (rule 2a). While nobody speaks the running piece is only silence: it is thrown away,
   * because a transcription makes up words for it and keeps the hang-up waiting.
   */
  private async endCall(): Promise<boolean> {
    if (this.phase !== "recording") this.audio.dropRec();
    this.latchState.reset();
    this.stopSegTimer();
    this.ask.stop();
    this.speech.stop();
    this.level = 0;
    const piece = this.audio.cutPiece(false);
    try {
      // the recorder hands its last audio over before the microphone goes away
      const blob = await piece;
      this.audio.close();
      await this.words.add(blob);
    } catch (e) {
      // the piece that is still running could not be transcribed; what was heard before still goes over
      this.host.onError(errText(e));
    }
    try {
      await this.words.handOver();
    } catch (e) {
      // the app refused the draft: the words stay and the call stays alive, so it can be hung up again
      this.host.onError(errText(e));
      await this.audio.open().catch((err: unknown) => this.host.onError(errText(err)));
      return false;
    }
    this.stop();
    return true;
  }

  /** No answer to the question (or [End]): the recording stops, its text becomes a draft, the call listens on */
  private endRecording(): Promise<void> {
    if (this.recEnding || this.audio.recordingSince === 0) return Promise.resolve();
    this.recEnding = true;
    return this.endPiece("draft");
  }

  /** Tear the call down: microphone, level readings, timers, speech and the phase */
  private stop() {
    this.phase = "ended";
    this.paused = false;
    this.latchState.reset();
    this.ask.stop();
    this.speech.stop();
    this.stopSegTimer();
    this.audio.close();
    this.host.stopSpeaking();
    this.level = 0;
    this.host.onChange();
  }
}
