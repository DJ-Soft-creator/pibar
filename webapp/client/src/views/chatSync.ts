// Keeps the open chat in step with other devices, like src/main/sessionSync.ts of the desktop: looks at the session file
// on the host while the chat is on screen, when the page comes back and before a message is sent, and shows what a
// desktop app wrote into the session. What follows from a look decides @shared/sessionSync; the chat carries it out.
import { api } from "@shared/api";
import { branchMessages, type SessionLock } from "@shared/sessionLock";
import { freshSync, lockOf, syncStep, turnDone, type SyncMode } from "@shared/sessionSync";

/** A read-only view follows the other device this often; an own session is only checked every third time */
const TICK_MS = 5000;
const LIVE_EVERY = 3;
/** Before a message: a look this recent is enough, and an unreachable host does not hold the message back */
const FRESH_MS = 2000;
const SEND_WAIT_MS = 5000;
/** Looks after Pi stopped by itself: a device that takes the session over needs a moment to start its own */
const AFTER_EXIT_MS = [1000, 2000, 4000];

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export interface SyncedChat {
  /** Session file and host; null = no file yet, or something of the chat's own is going on (an answer, a start) */
  target(): { hostId: string; path: string } | null;
  mode(): SyncMode;
  /** Show the file of the session read only; a Pi of the webapp that still runs for it ends */
  readOnly(lock: SessionLock, text: string): Promise<void>;
  /** Follow the run in the background that works on the session */
  background(): Promise<void>;
  /** Start Pi again on the session file */
  reload(): Promise<void>;
}

export class ChatSync {
  private mem = freshSync();
  private epoch = 0;
  private running: Promise<void> | null = null;
  private lookedAt = 0;
  private reloading = false;
  private tick = 0;
  /** The read-only view ends with a complete answer */
  private done = true;
  private readonly timer: number;
  private readonly onVisible = () => {
    if (document.visibilityState === "visible") void this.now();
  };

  constructor(private readonly chat: SyncedChat) {
    document.addEventListener("visibilitychange", this.onVisible);
    this.timer = window.setInterval(() => {
      this.tick++;
      if (document.visibilityState !== "visible") return;
      if (chat.mode() === "reading" || this.tick % LIVE_EVERY === 0) void this.now();
    }, TICK_MS);
  }

  stop() {
    window.clearInterval(this.timer);
    document.removeEventListener("visibilitychange", this.onVisible);
  }

  /** The chat changes the session itself: compare the file only with what comes after that */
  reset() {
    this.mem = freshSync();
    this.epoch++;
  }

  /** What the read-only view shows now */
  shown(text: string) {
    this.done = turnDone(branchMessages(text));
  }

  /** Look now and catch up; a look under way is shared. Errors (host not reachable) are ignored */
  now(): Promise<void> {
    this.running ??= this.look()
      .catch((e: unknown) => console.warn("session sync failed", e))
      .finally(() => (this.running = null));
    return this.running;
  }

  async beforeSend(): Promise<void> {
    if (Date.now() - this.lookedAt < FRESH_MS) return;
    await Promise.race([this.now(), wait(SEND_WAIT_MS)]);
    // the host answered late: the session is being loaded again, the message has to wait for that
    if (this.reloading) await this.running;
  }

  async afterExit(): Promise<void> {
    for (const ms of AFTER_EXIT_MS) {
      await wait(ms);
      if (this.chat.mode() !== "stopped") return;
      await this.now();
    }
  }

  private async reload() {
    this.reloading = true;
    try {
      await this.chat.reload();
    } finally {
      this.reloading = false;
    }
    await this.look();
  }

  private async look(): Promise<void> {
    const at = this.chat.target();
    if (!at) return;
    const epoch = this.epoch;
    const same = () => this.epoch === epoch && this.chat.target()?.path === at.path;
    const now = await api.sessionWatch(at.hostId, at.path);
    if (!same()) return;
    const { step, mem } = syncStep(this.chat.mode(), this.mem, now, this.done);
    this.mem = mem;
    this.lookedAt = Date.now();
    if (step === "none") return;
    if (step === "free") return this.reload();
    if (step === "background") return this.chat.background();
    const text = await api.readSessionFile(at.hostId, at.path);
    if (!same()) return;
    // a complete answer from elsewhere: start Pi again, it then knows the new messages; otherwise read along until it is
    if (step === "changed" && turnDone(branchMessages(text))) return this.reload();
    await this.chat.readOnly(lockOf(now), text);
  }
}
