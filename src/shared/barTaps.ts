// The two double-tap bindings of the quick bar in the settings: the bar itself (`ui.doubleTap`) and the one
// that starts a call (`ui.bar.callTap`). What the dialog may commit is decided here before anything is written
// (a pair on the same key is refused), and the commit itself runs one after the other, so two dialogs or two
// clicks cannot interleave and leave half of one choice behind. Pure and injected, tested in barTaps.test.ts.

import { tapConflict, tapKey } from "./barTarget";

/** The two bindings as they are stored */
export interface TapPair {
  /** Double tap of the bar: a name of `TAP_KEYS`, "off" = none */
  bar: string;
  /** Double tap that starts a call: same names, "off" = none */
  call: string;
}

/** Why a pair may not be committed: the bar already uses the key for its own double tap */
export type TapRefusal = "conflict";

/**
 * The pair as the settings offer it: both names cleaned, and `null` when they clash ("option" and
 * "rightOption" fire under either hand). `null` means nothing is committed at all.
 */
export function checkTapPair(
  bar: unknown,
  call: unknown,
): { ok: true; pair: TapPair } | { ok: false; why: TapRefusal } {
  const pair: TapPair = { bar: tapKey(bar), call: tapKey(call) };
  return tapConflict(pair.bar, pair.call) ? { ok: false, why: "conflict" } : { ok: true, pair };
}

/** What the commit needs from the app: both commands of the Rust core (`src-tauri/src/lib.rs`) */
export interface TapDeps {
  /** Arm the bar's double tap (does not save) */
  setDoubleTap: (key: string) => Promise<unknown>;
  /** Save and arm the call's double tap; refuses a key the bar already uses */
  setCallTap: (key: string) => Promise<string>;
}

/** One commit at a time: the next waits for the running one, also when that one failed */
let queue: Promise<unknown> = Promise.resolve();

/**
 * Commit both bindings: the bar first (arming only), then the call tap (Rust saves and arms it). On an error
 * nothing is stored and the error reaches the caller, which keeps the configuration it has; on success the
 * returned pair is what Rust stored.
 */
export function commitTaps(next: TapPair, deps: TapDeps): Promise<TapPair> {
  const run = queue.then(async () => {
    // refuse before the first command, so a clash never changes anything (the settings show why)
    const check = checkTapPair(next.bar, next.call);
    if (!check.ok) throw new Error(check.why);
    await deps.setDoubleTap(next.bar);
    const call = await deps.setCallTap(next.call);
    return { bar: next.bar, call: tapKey(call) };
  });
  // a failed commit must not block the next one, but its error stays with its own caller
  queue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}
