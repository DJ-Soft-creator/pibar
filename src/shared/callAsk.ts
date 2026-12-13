// The question after 30 minutes of a running recording (spec 2.4, package P2): when it is due, that only one is open
// at a time, and what the answer does – "continue" counts another 30 minutes, "end" (or no answer within 5 minutes)
// ends the recording so the call can hand its text over as a draft. Owns nothing but its own clock.
import { t } from "./i18n";
import type { AskAnswer } from "./call";
import { askDue, askMinutes, askTimedOut } from "./callTiming";

export interface AskHooks {
  /** Show the question – the surface decides how, e.g. the call bar – and wait for the answer */
  ask(text: string): Promise<AskAnswer>;
  /** [End], or 5 minutes without an answer: the recording stops and its text becomes a draft */
  end(): Promise<void> | void;
  /** Something went wrong (the question could not be shown, no answer came) */
  onError(e: unknown): void;
  /** The bar shows the state again */
  change(): void;
  /** When the running recording started (0 = no recording) */
  since(): number;
}

export class AskWatch {
  /** When the current 30-minute window started (0 = no recording) */
  private window = 0;
  private open = false;
  private askedAt = 0;

  constructor(private hooks: AskHooks) {}

  /** True while a question waits for its answer */
  get isOpen(): boolean {
    return this.open;
  }

  /** A recording started: the next question is due 30 minutes from now */
  start(at: number) {
    this.window = at;
    this.open = false;
    this.askedAt = 0;
  }

  /** The recording ended: no question belongs to it any more */
  stop() {
    this.window = 0;
    this.open = false;
    this.askedAt = 0;
  }

  /** On every level tick of a running recording: ask now, or are the 5 minutes over? */
  due(now: number): "ask" | "timeout" | null {
    if (this.open) return askTimedOut(this.askedAt, now) ? "timeout" : null;
    return askDue(this.window, now, false) ? "ask" : null;
  }

  /** Ask once (a second question while one is open is dropped) and act on the answer */
  async check(): Promise<void> {
    if (this.open || this.hooks.since() === 0) return;
    this.open = true;
    this.askedAt = Date.now();
    const text = t("Recording has been running for {n} minutes – still there?", {
      n: askMinutes(Date.now() - this.window),
    });
    let answer: AskAnswer | null = null;
    let failed = false;
    try {
      answer = await this.hooks.ask(text);
    } catch (e) {
      // no question could be shown: go on and ask again later instead of spinning
      failed = true;
      this.hooks.onError(e);
    }
    if (!this.open) return; // the recording ended or was hung up meanwhile
    this.open = false;
    this.askedAt = 0;
    if (failed)
      this.window = Date.now(); // ask again in 30 minutes
    else if (answer === "end") await this.hooks.end();
    else if (answer === "continue") this.window = Date.now();
    else this.hooks.onError(new Error(t("The question about the running recording was not answered.")));
    this.hooks.change();
  }
}
