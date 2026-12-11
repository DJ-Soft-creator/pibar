// The pure parts of a long call (no microphone, no DOM, no timers – the caller supplies "now"): when a recording is
// cut into segments (about a minute at a soft spot, at the latest after two minutes, see the call specification 2.4),
// the texts of the segments in the order in which they were spoken, the running time of a recording, and the
// 30-minute question with its 5-minute answer timeout. Shared by the desktop window and the webapp, tested in
// callSegments.test.ts.
import type { CallPhase } from "./call";

/** A segment is cut at the first soft spot after this long */
export const SEGMENT_TARGET_MS = 60_000;
/** A segment never gets longer than this: a 30-minute WAV would be far too big for the transcription services */
export const SEGMENT_MAX_MS = 120_000;
/** Unbroken quiet (voice activity) that lets a segment be cut at a soft spot */
export const SEGMENT_QUIET_MS = 300;
/** How far below the noise floor of the room a level counts as quiet */
export const QUIET_MARGIN_DB = 8;
/** A recording this long makes PiBar ask whether the user is still there */
export const ASK_AFTER_MS = 30 * 60_000;
/** No answer to that question within this long: the recording ends and its text becomes a draft */
export const ASK_TIMEOUT_MS = 5 * 60_000;
/** A recording smaller than this holds no speech */
export const MIN_SPEECH_BYTES = 800;

/** Why a segment was cut: at a soft spot, or because it got too long */
export type CutReason = "quiet" | "max";

/**
 * Should the running segment be cut now? At a soft spot (the microphone has been quiet for at least
 * SEGMENT_QUIET_MS) once it is about a minute old, and even in the middle of a sentence at the latest after
 * SEGMENT_MAX_MS.
 */
export function segmentCut(
  elapsedMs: number,
  quietMs: number,
  targetMs = SEGMENT_TARGET_MS,
  maxMs = SEGMENT_MAX_MS,
): CutReason | null {
  if (elapsedMs >= maxMs) return "max";
  if (elapsedMs >= targetMs && quietMs >= SEGMENT_QUIET_MS) return "quiet";
  return null;
}

/** How long the microphone has been unbroken quiet: a soft spot to cut a recording at (`floorDb` = noise floor) */
export class Quiet {
  private ms = 0;

  feed(db: number, dtMs: number, floorDb: number): number {
    this.ms = db < floorDb + QUIET_MARGIN_DB ? this.ms + dtMs : 0;
    return this.ms;
  }

  reset() {
    this.ms = 0;
  }
}

/**
 * The texts of the segments of one recording, kept in the order in which they were spoken. A segment that is still
 * being transcribed or that failed stops the text: what was transcribed before it stays (it goes into the input as a
 * draft instead of being lost).
 */
export class SegmentText {
  /** undefined = still being transcribed · null = transcription failed · string = the text of that segment */
  private parts: (string | null | undefined)[] = [];

  /** A new segment; its index is the place of its text in the order */
  push(): number {
    this.parts.push(undefined);
    return this.parts.length - 1;
  }

  done(seq: number, text: string) {
    this.parts[seq] = text.trim();
  }

  failed(seq: number) {
    this.parts[seq] = null;
  }

  /** Everything that is finished, in order; stops at the first segment that is not finished */
  get text(): string {
    const out: string[] = [];
    for (const p of this.parts) {
      if (p === undefined || p === null) break;
      if (p) out.push(p);
    }
    return out.join(" ");
  }

  clear() {
    this.parts = [];
  }
}

/** A duration as "mm:ss" (the running time of a recording in the call bar) */
export function formatDuration(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

/** What pause (⏸) holds in a phase, and play (▶) lets go again (table 2.4); null = the call is over */
export type PausePart = "mic" | "recording" | "answer" | "speech";

export function pausePart(phase: CallPhase): PausePart | null {
  switch (phase) {
    case "starting":
    case "listening":
      return "mic";
    case "recording":
      return "recording";
    case "transcribing":
    case "waiting":
      return "answer";
    case "speaking":
      return "speech";
    default:
      return null;
  }
}

/**
 * The clock of a running recording: how long it has run (shown in the bar), the question after 30 minutes and the
 * 5 minutes to answer it. Pausing freezes the clock, "continue" starts the next 30 minutes without restarting the
 * running time. Pure: every method takes `now`.
 */
export class RecordingClock {
  constructor(
    private askAfter = ASK_AFTER_MS,
    private timeout = ASK_TIMEOUT_MS,
  ) {}

  private on = false;
  private since = 0;
  /** The running time of the question: "continue" moves it on without touching `since` */
  private asked = 0;
  private shownAt = 0;
  private pausedAt = 0;

  get running(): boolean {
    return this.on;
  }

  /** The recording has begun */
  start(now: number) {
    this.on = true;
    this.since = now;
    this.asked = now;
    this.shownAt = 0;
    this.pausedAt = 0;
  }

  stop() {
    this.on = false;
    this.since = this.asked = this.shownAt = this.pausedAt = 0;
  }

  pause(now: number) {
    if (this.running && !this.pausedAt) this.pausedAt = now;
  }

  resume(now: number) {
    if (!this.pausedAt) return;
    const held = now - this.pausedAt;
    this.since += held;
    this.asked += held;
    if (this.shownAt) this.shownAt += held;
    this.pausedAt = 0;
  }

  /** How long the recording has been running, the paused time left out */
  elapsed(now: number): number {
    if (!this.on) return 0;
    return now - this.since - (this.pausedAt ? now - this.pausedAt : 0);
  }

  /** What is due now: the question, or the timeout because the question was not answered in time */
  due(now: number): "ask" | "timeout" | null {
    if (!this.on || this.pausedAt) return null;
    if (this.shownAt) return now - this.shownAt >= this.timeout ? "timeout" : null;
    return now - this.asked >= this.askAfter ? "ask" : null;
  }

  /** The question has been shown */
  shown(now: number) {
    this.shownAt = now;
  }

  /** "Continue": the next question comes after another 30 minutes */
  continued(now: number) {
    this.asked = now;
    this.shownAt = 0;
  }
}
