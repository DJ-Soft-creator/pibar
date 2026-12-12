// A call started in the quick bar (spec 2.4/2.5), pure logic shared by the bar window (src/quick/call.ts) and the main
// window (src/main/quickCall.ts): the events between them, what the call shortcut does in each state, whether a start
// may go on without a click, which target the call uses (worked out once at the start, then the same session until
// hang-up), the "one call at a time" rule and the acknowledgements the bar waits for. No DOM, no Tauri; tested in
// quickCall.test.ts.
import type { QuickSubmit, QuickTarget } from "./api";
import { t } from "./i18n";

// ---------- Events (Tauri events between the bar and the main window) ----------

export const CALL_EVENTS = {
  /** bar → main: a call starts (the main window ends its own call, pins the open session for the target "active") */
  begin: "quick-call-begin",
  /** bar → main: what was said, to send to the call's session without showing the main window */
  send: "quick-call-send",
  /** bar → main: the call is over */
  end: "quick-call-end",
  /** main → bar: answer to `begin` or `send` (by `seq`) */
  ack: "quick-call-ack",
  /** main → bar: Pi's answer to read aloud (the tab's call hook, SessionTab.call) */
  answer: "quick-call-answer",
  /** main → bar: the call cannot go on (its session was closed, or another call took over) */
  closed: "quick-call-closed",
} as const;

export interface CallBegin {
  id: string;
  seq: number;
  target: QuickTarget;
}

export interface CallSend extends Pick<QuickSubmit, "model" | "thinking" | "preset" | "text"> {
  id: string;
  seq: number;
  /** The target worked out when the call started (the journal day included): the same for every message */
  target: QuickTarget;
}

export interface CallEnd {
  id: string;
}

export interface CallAck {
  id: string;
  seq: number;
  ok: boolean;
  /** Why it did not work, for the user */
  error?: string;
}

export interface CallAnswer {
  id: string;
  answer: string;
  failed: boolean;
}

export interface CallClosed {
  id: string;
  reason: "session" | "other";
}

// ---------- The call shortcut (double tap, ui.bar.callTap) ----------

/** What the bar is doing about a call: nothing, waiting for the night answer, starting, waiting for a click, calling */
export type BarCallState = "idle" | "waiting" | "starting" | "need-click" | "calling";

export type ShortcutAction = "start" | "hang-up" | "ignore";

/**
 * What the call shortcut does: a call that runs is hung up, otherwise a call starts (for the night question it asks
 * again, so the question is in front). Something that is just starting, or the button that waits for a click, ignores
 * it – a double tap is no click and cannot start the audio.
 */
export function shortcutAction(state: BarCallState): ShortcutAction {
  switch (state) {
    case "calling":
      return "hang-up";
    case "idle":
    case "waiting":
      return "start";
    default:
      return "ignore";
  }
}

// ---------- Start without a click ----------

/**
 * A start that comes from the shortcut (Rust) is no user gesture: WKWebView may keep the audio from starting. It
 * goes on when the audio is allowed (or the start came from a click), else the bar shows a big "Start call" button.
 */
export function startGate(viaClick: boolean, audioRunning: boolean): "go" | "need-click" {
  return viaClick || audioRunning ? "go" : "need-click";
}

/** The microphone did not open: after a start without a click that is most likely the missing gesture, else an error */
export function startFailure(viaClick: boolean): "need-click" | "error" {
  return viaClick ? "error" : "need-click";
}

// ---------- The target of a call ----------

/**
 * Is the session of this target known when the call starts (the open one) and pinned right then? Every other target
 * is found – or created, like the day session – by the first message, so a call nobody speaks in leaves no session.
 */
export function resolvesAtStart(target: QuickTarget): boolean {
  return target.kind === "active";
}

/**
 * What the main window does with a message of a call: the first one resolves the target of the start (the journal day
 * in it was fixed then, also if the switch time passes before anybody speaks); every later one goes to the session
 * the first one found – so a "new session" target creates its session once, not once per sentence.
 */
export function sendStep<T>(
  target: QuickTarget,
  pinned: T | null,
): { act: "reuse"; tab: T } | { act: "resolve"; target: QuickTarget } {
  return pinned ? { act: "reuse", tab: pinned } : { act: "resolve", target };
}

// ---------- One call at a time ----------

/** Who calls: the main window (callMode.ts) or the quick bar (call.ts); both use the one microphone */
export type CallOwner = "main" | "bar";

/** `who` starts a call: it holds the slot now and the call of the other one (if any) has to end */
export function claimSlot(owner: CallOwner | null, who: CallOwner): { owner: CallOwner; end: CallOwner | null } {
  return { owner: who, end: owner && owner !== who ? owner : null };
}

/** `who` hung up: the slot is free if it was theirs (a call that was ended by the other one does not free it) */
export function releaseSlot(owner: CallOwner | null, who: CallOwner): CallOwner | null {
  return owner === who ? null : owner;
}

// ---------- Acknowledgements ----------

/** How long the bar waits for the main window (it may have to look the day session up on a host over SSH) */
export const ACK_TIMEOUT_MS = 120_000;

/** The requests of one call that wait for an answer from the main window; one that does not come fails after a while */
export class Acks {
  private seq = 0;
  private open = new Map<number, { done: (a: CallAck) => void; timer: ReturnType<typeof setTimeout> }>();

  constructor(
    private id: string,
    private timeoutMs = ACK_TIMEOUT_MS,
  ) {}

  /** The number of the next request and the promise of its answer */
  next(): { seq: number; reply: Promise<CallAck> } {
    const seq = ++this.seq;
    const reply = new Promise<CallAck>((done) => {
      const timer = setTimeout(
        () => this.settle({ id: this.id, seq, ok: false, error: t("The main window did not answer.") }),
        this.timeoutMs,
      );
      this.open.set(seq, { done, timer });
    });
    return { seq, reply };
  }

  /** An answer arrived; false = it is not for a request that waits (other call, answered already) */
  settle(ack: CallAck): boolean {
    if (ack.id !== this.id) return false;
    const waiting = this.open.get(ack.seq);
    if (!waiting) return false;
    this.open.delete(ack.seq);
    clearTimeout(waiting.timer);
    waiting.done(ack);
    return true;
  }

  /** The call is over: what waits fails now */
  failAll(error: string) {
    for (const seq of [...this.open.keys()]) this.settle({ id: this.id, seq, ok: false, error });
  }
}
