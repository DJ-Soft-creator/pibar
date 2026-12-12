// Pure logic of the phone control (spec 2.4), free of DOM, audio and Tauri so that main window, bar and webapp share
// it and it is tested on its own (callSegments.test.ts): what pause, play and hang up do in each phase of a call,
// when a long recording is cut into segments, how the segments are transcribed in the background and put together
// in order, the clock of a recording and the "still there?" check of a latched recording (30 + 5 minutes).
// Timers are the global ones, looked up when used, so tests drive them with fake timers.
import type { CallPhase } from "./call";

/** A long recording is cut about every minute at a quiet moment … */
export const SEGMENT_SOFT_MS = 60_000;
/** … at the latest after two minutes, even in the middle of a sentence */
export const SEGMENT_HARD_MS = 120_000;
/** How long it must be quiet for the soft cut */
export const SEGMENT_QUIET_MS = 300;
/** A latched recording asks "still there?" after this long … */
export const LATCH_ASK_MS = 30 * 60_000;
/** … and stops (text becomes a draft) if nobody answers within this long */
export const LATCH_ANSWER_MS = 5 * 60_000;

/**
 * The two times of the check, ask and answer. A dev switch shortens them for testing: localStorage
 * "pibar-dev-latch-ms" (at least 1000, e.g. 60000) is the time before the question, a sixth of it the time to answer.
 */
export function latchTimes(dev: unknown = globalThis.localStorage?.getItem("pibar-dev-latch-ms")): [number, number] {
  const ms = Number(dev);
  return ms >= 1000 ? [ms, Math.round(ms / 6)] : [LATCH_ASK_MS, LATCH_ANSWER_MS];
}

// ---------- Pause, play, hang up per phase (table of spec 2.4) ----------

/** What ⏸ does; in each phase exactly one part applies (nothing while the call starts or is over) */
export interface PauseEffect {
  /** hears: the microphone is ignored ("Paused") */
  ignoreMic: boolean;
  /** records: the recording stands still, what exists ends as a segment (transcribed already), the clock stops */
  holdRecording: boolean;
  /** understands / Pi thinks: the answer is not read aloud when it arrives ("Answer ready ▶") */
  holdAnswer: boolean;
  /** speaks: reading aloud stops at its place */
  pauseSpeech: boolean;
}

export function pauseEffect(phase: CallPhase): PauseEffect {
  return {
    ignoreMic: phase === "listening",
    holdRecording: phase === "recording",
    holdAnswer: phase === "transcribing" || phase === "waiting",
    pauseSpeech: phase === "speaking",
  };
}

/** What ▶ does */
export interface ResumeEffect {
  /** listens again */
  listenAgain: boolean;
  /** the recording goes on; it is sent at the end of the speech or when the latch is released, not now */
  continueRecording: boolean;
  /** the answer that arrived meanwhile is read now (one that has not arrived yet is read when it does) */
  readHeldAnswer: boolean;
  /** reading aloud goes on at the same place */
  resumeSpeech: boolean;
}

export function resumeEffect(phase: CallPhase, answerHeld: boolean): ResumeEffect {
  return {
    listenAgain: phase === "listening",
    continueRecording: phase === "recording",
    readHeldAnswer: answerHeld && (phase === "transcribing" || phase === "waiting" || phase === "listening"),
    resumeSpeech: phase === "speaking",
  };
}

/**
 * Does hanging up keep what was said as a draft in the input field (nothing is sent)? While recording yes; while
 * the text is being understood too (otherwise it would be lost). Pi is never interrupted: it finishes its answer in
 * the session, and a reading aloud is stopped by every hang up.
 */
export function draftOnHangUp(phase: CallPhase): boolean {
  return phase === "recording" || phase === "transcribing";
}

/** Text appended to what is in the input field already (a space between, or nothing if it ends with white space) */
export function joinDraft(current: string, text: string): string {
  if (!current) return text;
  return `${current}${/\s$/.test(current) ? "" : " "}${text}`;
}

// ---------- Cutting a long recording ----------

/** Cut now? `segmentMs` = length of the running segment, `quietMs` = how long it has been quiet */
export function shouldCutSegment(segmentMs: number, quietMs: number): boolean {
  return segmentMs >= SEGMENT_HARD_MS || (segmentMs >= SEGMENT_SOFT_MS && quietMs >= SEGMENT_QUIET_MS);
}

/** A segment that was cut */
export interface Cut {
  /** Length of the segment */
  ms: number;
  /** Any speech in it? A segment without speech is not worth transcribing (silence makes up text) */
  hadSpeech: boolean;
}

/** Decides from the level measurements when the running recording is cut into a segment */
export class SegmentCutter {
  private start = 0;
  private lastLoud = 0;
  private heard = false;

  /** A new segment begins (recording started or resumed after a pause) */
  begin(now: number): void {
    this.start = now;
    this.lastLoud = now;
    this.heard = false;
  }

  /** One level measurement (`loud` = above the speech threshold); returns the segment to cut now, if any */
  tick(now: number, loud: boolean): Cut | null {
    if (loud) {
      this.lastLoud = now;
      this.heard = true;
    }
    return shouldCutSegment(now - this.start, now - this.lastLoud) ? this.cut(now) : null;
  }

  /** End the segment here (pause, end of the recording) and start the next one */
  cut(now: number): Cut {
    const cut = { ms: now - this.start, hadSpeech: this.heard };
    this.start = now;
    this.heard = false;
    return cut;
  }
}

/** Result of all segments of a recording */
export interface Transcript {
  /** The texts in the order they were said, up to the first segment that failed */
  text: string;
  /** Number of the first segment that failed (0-based), null = all went well */
  failedAt: number | null;
  error?: unknown;
}

type Job = { ok: true; text: string } | { ok: false; error: unknown };

/**
 * Segments of one recording: each is transcribed in the background as soon as it is added, the texts are put
 * together in order whatever the order they finish in. A segment that fails keeps the text before it.
 */
export class SegmentQueue<A> {
  private jobs: Promise<Job>[] = [];

  constructor(private readonly transcribe: (audio: A, index: number) => Promise<string>) {}

  get count(): number {
    return this.jobs.length;
  }

  /** Start transcribing a segment; returns its number */
  add(audio: A): number {
    const index = this.jobs.length;
    this.jobs.push(
      new Promise<string>((resolve) => resolve(this.transcribe(audio, index))).then(
        (text): Job => ({ ok: true, text }),
        (error: unknown): Job => ({ ok: false, error }),
      ),
    );
    return index;
  }

  /** Wait for all segments and put the text together; the queue is empty afterwards (a new recording can begin) */
  async finish(): Promise<Transcript> {
    const jobs = this.jobs;
    this.jobs = [];
    const results = await Promise.all(jobs);
    const texts: string[] = [];
    for (const [i, r] of results.entries()) {
      if (!r.ok) return { text: texts.join(" "), failedAt: i, error: r.error };
      const text = r.text.trim();
      if (text) texts.push(text);
    }
    return { text: texts.join(" "), failedAt: null };
  }

  /** Forget everything (a new recording begins) */
  clear(): void {
    this.jobs = [];
  }
}

// ---------- Clock of the recording ----------

/** "02:14", from an hour on "1:02:14" */
export function formatClock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const sec = String(s % 60).padStart(2, "0");
  const min = Math.floor(s / 60);
  if (min < 60) return `${String(min).padStart(2, "0")}:${sec}`;
  return `${Math.floor(min / 60)}:${String(min % 60).padStart(2, "0")}:${sec}`;
}

/** How long a recording has run, without the time it was paused */
export class RecordingClock {
  private since: number | null = null;
  private before = 0;
  private started = false;

  start(now: number): void {
    this.started = true;
    this.before = 0;
    this.since = now;
  }

  pause(now: number): void {
    if (this.since === null) return;
    this.before += now - this.since;
    this.since = null;
  }

  resume(now: number): void {
    if (this.started && this.since === null) this.since = now;
  }

  stop(): void {
    this.started = false;
    this.since = null;
    this.before = 0;
  }

  get running(): boolean {
    return this.since !== null;
  }

  elapsed(now: number): number {
    return this.before + (this.since === null ? 0 : now - this.since);
  }
}

// ---------- "Still there?" for a latched recording ----------

export interface LatchHooks {
  /** 30 minutes latched: show the question and play the soft sound */
  ask(): void;
  /** Nobody answered in time: stop, transcribe, put the text into the input as a draft, tell the user */
  timeout(): void;
  /** The user chose "End": the recording ends as if the latch was released */
  end(): void;
}

/**
 * Watches a latched recording: after 30 minutes it asks, "Continue" asks again 30 minutes later, "End" ends it, no
 * answer within 5 minutes ends it as a draft. The 30 minutes count only while the recording runs (pause stops the
 * count); once the question is open, time runs on.
 */
export class LatchWatch {
  private state: "idle" | "counting" | "asking" = "idle";
  private timer: ReturnType<typeof setTimeout> | undefined;
  private deadline = 0;
  /** Time left of the count while it is paused */
  private left: number | null = null;

  constructor(
    private readonly hooks: LatchHooks,
    private readonly askMs = LATCH_ASK_MS,
    private readonly answerMs = LATCH_ANSWER_MS,
  ) {}

  /** The question is open */
  get asking(): boolean {
    return this.state === "asking";
  }

  /** The recording was latched */
  start(): void {
    if (this.state === "idle") this.arm("counting", this.askMs);
  }

  /** The latch was released or the recording ended */
  stop(): void {
    clearTimeout(this.timer);
    this.state = "idle";
    this.left = null;
  }

  /** The recording is paused: the count stands still */
  pause(): void {
    if (this.state !== "counting" || this.left !== null) return;
    clearTimeout(this.timer);
    this.left = Math.max(0, this.deadline - Date.now());
  }

  resume(): void {
    if (this.state !== "counting" || this.left === null) return;
    const left = this.left;
    this.left = null;
    this.arm("counting", left);
  }

  /** The user answered the question: true = "Continue", false = "End" */
  answer(keepGoing: boolean): void {
    if (this.state !== "asking") return;
    if (keepGoing) return this.arm("counting", this.askMs);
    this.stop();
    this.hooks.end();
  }

  private arm(state: "counting" | "asking", ms: number): void {
    clearTimeout(this.timer);
    this.state = state;
    this.deadline = Date.now() + ms;
    this.timer = setTimeout(() => this.fire(), ms);
  }

  private fire(): void {
    if (this.state === "counting") {
      this.arm("asking", this.answerMs);
      this.hooks.ask();
    } else if (this.state === "asking") {
      this.stop();
      this.hooks.timeout();
    }
  }
}
