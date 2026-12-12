// Reading aloud sentence by sentence, so it can be paused and resumed even where speechSynthesis.resume() is broken
// (known WebKit quirk): if the voice does not come back after resume(), the current sentence is spoken again.
// Pure: the speech engine and the way a sentence is spoken are passed in, so everything is tested with a fake
// (speechQueue.test.ts). voice.ts (main window and bar) and webapp/client/src/voiceInput.ts build it with the real one.

const END = ".!?…。！？";
/** A sentence shorter than this is joined with the next one ("z. B.", "Ok.") */
const MIN_SENTENCE = 10;
/** A sentence longer than this is cut at a comma or space, so a repeat never re-reads a whole paragraph */
const MAX_SENTENCE = 240;

/** What the queue needs from `speechSynthesis` */
export interface SynthControl {
  cancel(): void;
  pause(): void;
  resume(): void;
  readonly speaking: boolean;
  readonly paused: boolean;
}

/** Speak one sentence; the engine calls `done(true)` when it ended and `done(false)` on an error */
export type SaySentence = (sentence: string, done: (ok: boolean) => void) => void;

function cutLong(s: string): string[] {
  const out: string[] = [];
  let rest = s;
  while (rest.length > MAX_SENTENCE) {
    const head = rest.slice(0, MAX_SENTENCE);
    let at = Math.max(head.lastIndexOf(", "), head.lastIndexOf("; "), head.lastIndexOf(": "));
    if (at < MAX_SENTENCE / 2) at = head.lastIndexOf(" ");
    if (at < MAX_SENTENCE / 2) at = MAX_SENTENCE - 1;
    out.push(rest.slice(0, at + 1).trim());
    rest = rest.slice(at + 1).trim();
  }
  if (rest) out.push(rest);
  return out;
}

/**
 * Split a text into sentences for speaking: at . ! ? … followed by a space (so "3.5" stays whole), very short ones
 * ("z. B.") joined with the next, very long ones cut at a comma or space.
 */
export function splitSentences(text: string): string[] {
  const s = text.replace(/\s+/g, " ").trim();
  const raw: string[] = [];
  let start = 0;
  for (let i = 0; i < s.length; i++) {
    if (!END.includes(s[i]!)) continue;
    let j = i + 1;
    while (j < s.length && END.includes(s[j]!)) j++;
    if (j >= s.length || s[j] === " ") {
      raw.push(s.slice(start, j).trim());
      start = j;
    }
    i = j - 1;
  }
  const tail = s.slice(start).trim();
  if (tail) raw.push(tail);
  const joined: string[] = [];
  let carry = "";
  raw.forEach((p, i) => {
    const cur = carry ? `${carry} ${p}` : p;
    if (cur.length < MIN_SENTENCE && i < raw.length - 1) carry = cur;
    else {
      joined.push(cur);
      carry = "";
    }
  });
  return joined.flatMap(cutLong);
}

/** One reading aloud with the system voice: sentence by sentence, with pause and resume */
export class SentenceSpeech {
  private sentences: string[] = [];
  private index = 0;
  /** Changes whenever the running sentence is given up (stop, repeat); late events of the old one are ignored */
  private token = 0;
  private isPaused = false;
  /** The sentence ended while paused: the next one starts on resume */
  private waiting = false;
  private finish: (() => void) | null = null;
  private check: ReturnType<typeof setTimeout> | undefined;

  /** `checkMs`: how long after resume() the voice must be going again before the sentence is spoken anew */
  constructor(
    private readonly synth: SynthControl,
    private readonly say: SaySentence,
    private readonly checkMs = 350,
  ) {}

  get paused(): boolean {
    return this.isPaused;
  }

  /** Reading (or paused) right now */
  get active(): boolean {
    return this.finish !== null;
  }

  /** Read a text; resolves when it was read to the end, failed or was stopped. Starting again stops the old one. */
  speak(text: string): Promise<void> {
    this.stop();
    this.sentences = splitSentences(text);
    this.index = 0;
    if (!this.sentences.length) return Promise.resolve();
    return new Promise<void>((resolve) => {
      this.finish = resolve;
      this.current();
    });
  }

  /** Stop at once; the promise of speak() resolves */
  stop(): void {
    this.token++;
    clearTimeout(this.check);
    const wasPaused = this.isPaused;
    const finish = this.finish;
    this.finish = null;
    this.isPaused = false;
    this.waiting = false;
    this.synth.cancel();
    // a cancelled voice can stay paused in some engines: the next sentence would never be spoken
    if (wasPaused) this.synth.resume();
    finish?.();
  }

  /** Hold at the current place */
  pause(): void {
    if (!this.finish || this.isPaused) return;
    this.isPaused = true;
    this.synth.pause();
  }

  /** Go on at the same place; if the engine does not, the current sentence is spoken again */
  resume(): void {
    if (!this.isPaused) return;
    this.isPaused = false;
    if (this.waiting) {
      this.waiting = false;
      this.current();
      return;
    }
    this.synth.resume();
    const token = this.token;
    clearTimeout(this.check);
    this.check = setTimeout(() => {
      if (token !== this.token || this.isPaused || !this.finish) return;
      if (this.synth.paused || !this.synth.speaking) this.repeat();
    }, this.checkMs);
  }

  private repeat(): void {
    this.token++;
    this.synth.cancel();
    this.synth.resume();
    this.current();
  }

  private current(): void {
    const token = ++this.token;
    this.say(this.sentences[this.index]!, (ok) => {
      if (token !== this.token) return;
      if (!ok) return this.stop();
      this.index++;
      if (this.index >= this.sentences.length) return this.stop();
      if (this.isPaused) this.waiting = true;
      else this.current();
    });
  }
}
