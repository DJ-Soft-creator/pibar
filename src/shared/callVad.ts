// Pure parts of the call mode (call.ts): the settings with their defaults (Settings → Voice → "Call mode", Rust:
// CallCfg in config.rs) and the voice activity detection that finds the start and the end of what was said, plus how
// long the room was quiet – the call segments are cut at such a quiet spot. No DOM, no audio; tested in callVad.test.ts.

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

export type VadEvent = "start" | "end" | "discard" | null;

/** Exact digital silence (a microphone that is still starting, noise suppression that gates): not the room */
const DIGITAL_SILENCE = -95;
/** How long a microphone may deliver only digital silence before the room is measured anyway */
const WARMUP_MS = 2000;
/** While speaking, a level this far below the loudest part of what was said counts as quiet */
const DROP_DB = 18;
/** A "speech" whose level hardly moves for this long is a steady noise (fan, AGC hiss), not a voice */
const STEADY_MS = 2500;
const STEADY_DB = 6;

/**
 * Detects speech in a stream of levels (dBFS, one per tick): the first 500 ms measure the room, then the noise floor
 * follows the quiet parts, speech is a level clearly above it. "start" after 150 ms of speech, "end" after `silenceMs`
 * of quiet, "discard" when the sound was too short to be speech (a click, a cough) or a steady noise. `quietMs` is how
 * long the room has been quiet without a break (a segment is cut there, see callSegments.ts).
 *
 * Safari starts the microphone with a moment of digital silence and its gain control lifts the room afterwards: that
 * silence is not measured, a level far below the loudest part of what was said is quiet, and the quiet after an
 * utterance lifts the floor – otherwise the room counts as speech for good and the end is never heard.
 */
export class Vad {
  floor = -60;
  speaking = false;
  /** Continuous quiet in ms, also while nobody speaks */
  quietMs = 0;
  private above = 0;
  private voiced = 0;
  /** The first ticks only measure the room */
  private calibrate = 500;
  private calSum = 0;
  private calN = 0;
  private warm = 0;
  /** Loudest level of what is said now, and the range of its levels (steady noise check) */
  private peak = -100;
  private low = 0;
  private high = -100;
  /** Levels of the quiet stretch at the end of what was said (lifts the floor) */
  private quietSum = 0;
  private quietN = 0;
  /** Extra margin in dB while an answer is read aloud (its echo must not count as speech) */
  strict = false;

  constructor(public silenceMs = DEFAULT_CALL.silenceMs) {}

  reset(strict = false) {
    this.speaking = false;
    this.above = this.quietMs = this.voiced = 0;
    this.peak = this.high = -100;
    this.low = 0;
    this.quietSum = this.quietN = 0;
    this.strict = strict;
  }

  threshold(): number {
    return Math.max(this.floor + (this.strict ? 22 : 12), this.strict ? -38 : -48);
  }

  feed(db: number, dtMs: number): VadEvent {
    if (this.calibrate > 0) {
      // a microphone that only delivers digital silence is still starting: the room is measured after it
      if (db <= DIGITAL_SILENCE && this.calN === 0 && this.warm < WARMUP_MS) {
        this.warm += dtMs;
        return null;
      }
      this.calibrate -= dtMs;
      this.calSum += db;
      this.calN++;
      this.floor = Math.max(-90, Math.min(this.calSum / this.calN, -20));
      return null;
    }
    let loud = db > this.threshold();
    // far below the loudest part of what was said: a pause, even when the room is above the floor
    if (this.speaking && db < this.peak - DROP_DB) loud = false;
    if (!this.speaking) {
      // the floor drops at once and rises slowly, so speech does not lift it; digital silence is not the room
      if (db < this.floor && db > DIGITAL_SILENCE) this.floor = db;
      else if (!loud) this.floor += (db - this.floor) * 0.02;
      this.floor = Math.max(-90, Math.min(this.floor, -20));
    }
    if (loud) {
      this.above += dtMs;
      this.quietMs = 0;
      this.quietSum = this.quietN = 0;
      if (this.speaking) {
        this.voiced += dtMs;
        this.track(db);
        // a level that hardly moves is a steady noise, not a voice: it becomes the floor and is thrown away
        if (this.voiced >= STEADY_MS && this.high - this.low < STEADY_DB) {
          this.lift((this.low + this.high) / 2);
          this.reset(this.strict);
          return "discard";
        }
        // a minute without a pause is a noise, not a sentence: end it anyway
        if (this.voiced >= 60_000) {
          this.reset(this.strict);
          return "end";
        }
      } else if (this.above >= 150) {
        this.speaking = true;
        this.voiced = this.above;
        this.low = this.high = this.peak = db;
        return "start";
      }
      return null;
    }
    this.above = 0;
    this.quietMs += dtMs;
    if (!this.speaking) return null;
    if (db > DIGITAL_SILENCE) {
      this.quietSum += db;
      this.quietN++;
    }
    if (this.quietMs < this.silenceMs) return null;
    const enough = this.voiced >= 350;
    // the quiet after what was said is the room as it is now (the gain control may have lifted it)
    if (this.quietN) this.lift(this.quietSum / this.quietN - 2);
    this.reset(this.strict);
    return enough ? "end" : "discard";
  }

  private track(db: number) {
    this.peak = Math.max(this.peak, db);
    this.low = Math.min(this.low, db);
    this.high = Math.max(this.high, db);
  }

  /** The room is at least this loud: the floor rises to it (never falls here) */
  private lift(db: number) {
    this.floor = Math.max(this.floor, Math.max(-90, Math.min(db, -20)));
  }
}

/** Level of audio samples in dBFS */
export function levelDb(samples: Float32Array): number {
  let sum = 0;
  for (const s of samples) sum += s * s;
  const rms = Math.sqrt(sum / Math.max(1, samples.length));
  return rms > 0 ? Math.max(-100, 20 * Math.log10(rms)) : -100;
}
