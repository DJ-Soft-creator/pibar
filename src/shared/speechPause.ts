// Pure support for pausing reading aloud (spec 2.4, package P2), used by src/shared/voice.ts (desktop) and
// webapp/client/src/readAloud.ts (webapp): a text is split into sentences, because WebKit cannot resume
// speechSynthesis – the sentence that was paused is read again instead – and a pause we asked for is told apart from
// one that ended the reading, so the call does not take it for "finished". No DOM; tested in speechPause.test.ts.

/** End of a sentence, quotes and brackets behind it included */
const STOP = /[.!?…]+["')\]]*/g;
/** A piece that only holds punctuation belongs to the sentence before it */
const PUNCTUATION_ONLY = /^[\s.,;:!?…"')\]]+$/;

/** A text as its sentences, without the empty ones (a long text without punctuation stays one sentence) */
export function splitSentences(text: string): string[] {
  const out: string[] = [];
  let start = 0;
  for (const m of text.matchAll(STOP)) {
    const end = (m.index ?? 0) + m[0].length;
    const piece = text.slice(start, end).trim();
    start = end;
    if (!piece) continue;
    const prev = out.length - 1;
    if (prev >= 0 && PUNCTUATION_ONLY.test(piece)) out[prev] = `${out[prev]}${piece}`;
    else out.push(piece);
  }
  const rest = text.slice(start).trim();
  if (rest) out.push(rest);
  return out;
}

/**
 * Start of the sentence that contains character `char` in `text`, so reading can go on there (0 when the position is
 * unknown). The length of the sentences is counted with one space between them, which is where a spoken text has its
 * sentence breaks anyway; a few characters of drift only move the restarting point a little.
 */
export function sentenceStart(text: string, char: number): number {
  if (char <= 0) return 0;
  let start = 0;
  let last = 0;
  for (const sentence of splitSentences(text)) {
    if (char < start + sentence.length) return start;
    last = start;
    start += sentence.length + 1; // the space between the sentences
  }
  return last; // behind the end of the text: the last sentence once more
}

/**
 * Whether a pause is ours. The audio element and speechSynthesis report "pause" both when we pause on purpose (⏸) and
 * when the reading really stopped; only the second one means "finished" for the call (call.ts).
 */
export class PauseMark {
  private ours = false;

  /** True while we have asked for the reading to stop at this place */
  get paused(): boolean {
    return this.ours;
  }

  /** ⏸: the next pause event belongs to us */
  pause() {
    this.ours = true;
  }

  /** ▶: pauses from now on are not ours any more */
  resume() {
    this.ours = false;
  }

  /** A "pause" event happened: true = our pause, the reading is not finished */
  onPause(): boolean {
    return this.ours;
  }

  /** The reading ended or was stopped: no pause is pending any more */
  onEnd() {
    this.ours = false;
  }
}
