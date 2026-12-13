// Push-to-talk of the call mode (spec 2.4, package P2): holding the talk button (or Space) records while it is held;
// tapping 🔒 latches the recording so it runs without holding, and tapping 🔒 again or pressing the talk button ends
// it and sends what was said. Pure state machine, no DOM; tested in callLatch.test.ts.

/** What the call (call.ts) has to do after a latch event */
export type LatchAction = "none" | "record" | "send";

/** "idle" = nothing is held, "held" = the button is held down, "latched" = 🔒 keeps the recording running */
export type LatchState = "idle" | "held" | "latched";

export class PttLatch {
  private state: LatchState = "idle";

  get latched(): boolean {
    return this.state === "latched";
  }

  /** True while the microphone has to record because of the button or the lock */
  get active(): boolean {
    return this.state !== "idle";
  }

  /** The talk button (or Space) was pressed: hold to record, and a latched recording ends here */
  down(): LatchAction {
    if (this.state === "held") return "none";
    if (this.state === "latched") {
      this.state = "idle";
      return "send";
    }
    this.state = "held";
    return "record";
  }

  /** The held button was released: what was said is finished and sent */
  up(): LatchAction {
    if (this.state !== "held") return "none";
    this.state = "idle";
    return "send";
  }

  /** 🔒 was tapped: the latch starts, or it (and a hold) ends and sends */
  toggle(): LatchAction {
    if (this.state === "idle") {
      this.state = "latched";
      return "record";
    }
    this.state = "idle";
    return "send";
  }

  /** The recording stops without sending (mode changed, pause, hang up) */
  reset() {
    this.state = "idle";
  }
}
