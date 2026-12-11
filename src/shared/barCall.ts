// The quick bar's call (spec 2.4/2.5), pure decisions: what 📞 and the call shortcut do, the target a call works
// with (resolved when the call starts and held until it hangs up, so the switch time cannot move it), the ⇄ slot
// while a call runs, what a call leaves in the input as a draft, whether the bar may close when it loses focus
// while a call or a recording runs, and whether audio was blocked because the start had no user gesture.
// Tested in barCall.test.ts; used by src/quick/call.ts and src/quick/index.ts.
import { slotAfterSwitch, type SlotMark } from "./barPick";

/** What 📞 or the call shortcut (ui.bar.callTap) does while a call runs: hang it up instead of starting one */
export type CallTap = "start" | "hang-up";

/** The tap on 📞 or on the call shortcut (spec 2.5): a running call is hung up, otherwise a call starts. */
export function callTap(running: boolean): CallTap {
  return running ? "hang-up" : "start";
}

/**
 * The target a call works with (spec 1 "Anruf-Ziel"): resolved when the call starts and kept until it hangs up.
 * `held` is the target of the running call (null = no call runs); `resolve` finds the target the bar shows right
 * now and is only asked while no call runs – a changed ⇄ slot or a switched journal day cannot move a running
 * call.
 */
export function heldTarget<T>(held: T | null, resolve: () => T | null): T | null {
  return held ?? resolve();
}

/**
 * The ⇄ slot the bar shows (spec 2.3): back to the standard target at the switch time – except while a call runs,
 * whose target was resolved when it started and stays until it hangs up (spec 1 "Anruf-Ziel").
 */
export function slotForBar(saved: SlotMark | null, now: Date, switchAt: string, callRunning: boolean) {
  if (callRunning) return saved?.slot ?? "standard";
  return slotAfterSwitch(saved, now, switchAt);
}

/**
 * What a call leaves behind goes to the end of the input as a draft, never as a message (spec 2.4): appended with
 * a space, an empty input takes the text as it is, and an empty text changes nothing.
 */
export function joinDraft(current: string, add: string): string {
  const text = add.trim();
  if (!text) return current;
  if (!current.trim()) return text;
  return /\s$/.test(current) ? `${current}${text}` : `${current} ${text}`;
}

/**
 * May the bar close when it loses focus? A running call or recording keeps it open in any case (spec 2.5: never
 * while a call or a recording runs, pinned or not); otherwise 📌 (ui.bar.pinned) does.
 */
export function barStaysOpen(o: { pinned: boolean; callRunning?: boolean; recording?: boolean }): boolean {
  return !!(o.callRunning || o.recording || o.pinned);
}

/**
 * Was audio blocked because the start had no user gesture? Then the bar shows a big "Start call" button instead
 * (spec 2.5 "Start ohne Klick"): WKWebView and iOS refuse the microphone or the audio context without one.
 */
export function micBlocked(err: unknown): boolean {
  const name = (err as { name?: string } | null)?.name;
  return name === "NotAllowedError" || name === "SecurityError";
}
