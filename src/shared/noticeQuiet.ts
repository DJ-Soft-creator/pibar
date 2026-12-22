// Notices of Pi extensions that nobody asked for: when a session opens, PiBar hands its saved settings to the
// extensions (one command per context section), and each command answers with a notice. This decides which of them
// stay hidden. Errors and warnings always show.

/** An extension may report back just after its command was answered */
const GRACE_MS = 1500;

export class QuietNotices {
  private running = 0;
  private until = 0;

  constructor(private now: () => number = Date.now) {}

  /** Run something PiBar does on its own; plain notices that arrive meanwhile (and shortly after) are hidden */
  async during<T>(work: () => Promise<T>): Promise<T> {
    this.running++;
    try {
      return await work();
    } finally {
      this.running--;
      this.until = this.now() + GRACE_MS;
    }
  }

  /** Should this request of an extension stay hidden? Only plain notices, never a dialog, an error or a warning */
  hides(req: { method?: string; notifyType?: string }): boolean {
    if (req.method !== "notify" || req.notifyType === "error" || req.notifyType === "warning") return false;
    return this.running > 0 || this.now() < this.until;
  }
}
