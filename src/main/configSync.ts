// Config-save hooks and the pure auto-sync helpers (decision + trailing-edge debounce with injectable timers).
// state.ts calls prepareConfigSave() before and notifyConfigSaved() after every save; configExchange.ts registers
// its updatedAt stamping and the debounced webapp sync here without a runtime import cycle.
import type { AppConfig } from "../shared/api";

/** A staged write stamps the draft first and the committed state only after success, with the same clock. */
interface StagedSave {
  draft: AppConfig;
  at: number;
}

type Listener = (staged?: StagedSave) => void;
const listeners = new Set<Listener>();
const preparers = new Set<Listener>();

/** Register a hook that runs right before every config save (the sync stamps changed entries there) */
export function onBeforeConfigSave(cb: Listener): () => void {
  preparers.add(cb);
  return () => preparers.delete(cb);
}

/** Called by saveConfig() in state.ts before the config goes to the Rust core */
export function prepareConfigSave(staged?: StagedSave) {
  for (const cb of preparers) cb(staged);
}

/** Register a listener for config saves; returns a function that removes it again */
export function onConfigSaved(cb: Listener): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/** Called by saveConfig() in state.ts after every successful config save */
export function notifyConfigSaved(staged?: StagedSave) {
  for (const cb of listeners) cb(staged);
}

/** Whether a silent auto-sync may run at all: toggle on and a webapp URL set */
export function shouldAutoSync(enabled: boolean, url: string): boolean {
  return enabled && url.trim() !== "";
}

/** Timer functions of a debounce; injectable for tests (defaults to the window timers) */
export interface DebounceTimers {
  set(fn: () => void, ms: number): number;
  clear(handle: number): void;
}

/**
 * Trailing-edge debounce: every trigger() resets the timer, fn runs once after `ms` without a new trigger.
 * cancel() drops a pending run (e.g. when the toggle goes off or the URL is cleared).
 */
export function trailingDebounce(
  fn: () => void,
  ms: number,
  timers: DebounceTimers = { set: (f, m) => window.setTimeout(f, m), clear: (h) => window.clearTimeout(h) },
) {
  let handle: number | null = null;
  return {
    trigger() {
      if (handle !== null) timers.clear(handle);
      handle = timers.set(() => {
        handle = null;
        fn();
      }, ms);
    },
    cancel() {
      if (handle !== null) timers.clear(handle);
      handle = null;
    },
  };
}
