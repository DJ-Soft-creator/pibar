// Long recordings in segments (spec 2.4, package P2): one 30-minute WAV would be far too big for the transcription
// APIs, so a running recording is cut about every 60 s at a quiet spot – at the latest after 120 s – and the pieces
// are transcribed in the background and put back together in order. Pause ends a segment too. Pure decisions about
// time and text, no DOM and no audio; tested in callSegments.test.ts.

/** A segment is cut about this long, but only where the room is quiet */
export const SEGMENT_TARGET_MS = 60_000;
/** A segment is cut at the latest after this long, even while someone keeps talking */
export const SEGMENT_MAX_MS = 120_000;
/** Silence that counts as a quiet spot to cut at (ms) */
export const SEGMENT_QUIET_MS = 300;
/** How often the length of a running recording is checked (ms) */
export const SEGMENT_CHECK_MS = 500;

/**
 * Whether a recording that has been running `elapsedMs` is cut now: at the latest after 120 s, before that only at
 * about 60 s and only where the room has been quiet for `quietMs` (the voice activity, callVad.ts).
 */
export function cutSegment(elapsedMs: number, quietMs: number): boolean {
  if (elapsedMs >= SEGMENT_MAX_MS) return true;
  return elapsedMs >= SEGMENT_TARGET_MS && quietMs >= SEGMENT_QUIET_MS;
}

/**
 * The transcribed segments of one recording, in the order they were recorded. Empty pieces (a cut inside a silence)
 * are left out; anything already transcribed stays until it is taken or cleared on purpose, so a pause or a failed
 * piece cannot throw it away.
 */
export class SegmentTexts {
  private parts: string[] = [];

  /** Pieces that carry text (empty cuts are not counted) */
  get count(): number {
    return this.parts.length;
  }

  /** Nothing was heard yet */
  get empty(): boolean {
    return this.parts.length === 0;
  }

  /** Add one transcribed piece; an empty one changes nothing */
  push(text: string) {
    const t = text.trim();
    if (t) this.parts.push(t);
  }

  /** The text of all pieces in order ("" while nothing was heard) */
  joined(): string {
    return this.parts.join(" ");
  }

  /** Take the text out (a recording ends as a draft): the pieces are gone afterwards */
  take(): string {
    const text = this.joined();
    this.parts = [];
    return text;
  }

  /** Forget the pieces without handing them over (the call was stopped by an error) */
  clear() {
    this.parts = [];
  }
}
