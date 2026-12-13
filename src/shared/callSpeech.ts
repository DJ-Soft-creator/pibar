// Reading Pi's answer aloud during a call (spec 2.4, package P2): ⏸ holds the reading where it is and ▶ goes on
// there, an answer that arrives while the call is paused waits as "Answer ready ▶" instead of being read, and an
// answer interrupted by speaking is dropped. Owns the token that tells an old reading from a new one.
export interface SpeechHooks {
  /** Read the text aloud; resolves when it has finished, was stopped, or is paused by us */
  speak(text: string): Promise<void>;
  /** Stop the reading for good */
  stop(): void;
  /** ⏸: the reading holds at this place */
  pause(): void;
  /** ▶: the reading goes on where it held */
  resume(): void;
  /** True while the call is paused (⏸) */
  paused(): boolean;
  /** The reading starts: the call may listen for an interruption (barge-in) */
  listening(): void;
  /** The reading is finished: the call listens again */
  done(): void;
  /** The call shows its state again */
  change(): void;
  onError(e: unknown): void;
}

export class CallSpeech {
  /** Every reading gets its own token: an interrupted or superseded one changes nothing any more */
  private token = 0;
  /** The answer that waited because the call was paused ("" = none) */
  private waiting = "";
  private held = false;

  constructor(private hooks: SpeechHooks) {}

  /** "Answer ready ▶": an answer that was not read because the call was paused */
  get ready(): boolean {
    return this.waiting !== "";
  }

  /** Read an answer aloud; while the call is paused it waits instead */
  read(text: string) {
    if (this.hooks.paused()) return this.wait(text);
    this.waiting = "";
    this.held = false;
    const token = ++this.token;
    this.hooks.listening();
    this.hooks.change();
    void this.run(text, token);
  }

  /** ⏸ during the reading: it holds at this place */
  pause() {
    this.held = true;
    this.hooks.pause();
  }

  /** ▶ during the reading: it goes on where it held */
  resume() {
    this.held = false;
    this.hooks.resume();
  }

  /** Read the answer that waited (▶ after "Answer ready"); false when there is none */
  readWaiting(): boolean {
    const text = this.waiting;
    if (!text) return false;
    this.waiting = "";
    this.read(text);
    return true;
  }

  /** The reading is over for good (an interruption, the end of the call) */
  stop() {
    this.token++;
    this.held = false;
    this.waiting = "";
    this.hooks.stop();
  }

  private wait(text: string) {
    this.waiting = text;
    this.hooks.change();
  }

  private async run(text: string, token: number) {
    try {
      await this.hooks.speak(text);
    } catch (e) {
      if (token === this.token) this.hooks.onError(e);
    }
    if (token !== this.token) return; // interrupted, or a newer answer came
    if (this.held) return this.wait(text); // ⏸ stopped the reading instead of holding it
    this.hooks.done();
  }
}
