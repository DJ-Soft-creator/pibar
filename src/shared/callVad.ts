// Pure parts of the call mode (call.ts): the settings with defaults, voice activity detection on a stream of levels
// (dBFS) and the level of audio samples. No DOM, no audio: tested in call.test.ts.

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
  /** Speech this long without end is cut off (the call raises it: long recordings are sent in segments) */
  maxVoicedMs = 60_000;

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
        if (this.voiced >= this.maxVoicedMs) {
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
