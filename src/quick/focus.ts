// When the quick bar closes itself because it lost the focus (spec 2.5): a pinned bar (📌, `ui.bar.pinned`)
// stays open, and so does one that has something running (`stayOpen` – a screenshot, the file dialog, an open
// dropdown, a recording; P7 adds "a call or a recording is running"). Esc and the bar's shortcut hide it in
// any case. The decision is pure and the handler takes its window access injected, so both are tested without
// a window (focus.test.ts).

export interface FocusState {
  /** `ui.bar.pinned`: the user pinned the bar */
  pinned: boolean;
  /** something is running that must not lose the bar */
  stayOpen: boolean;
}

/** True when the bar closes because it lost the focus: not pinned and nothing running */
export function hideOnBlur(s: FocusState): boolean {
  return !s.pinned && !s.stayOpen;
}

export interface FocusDeps {
  /** Is this window focused right now? (checked again after the delay – the focus is often back by then) */
  hasFocus: () => boolean;
  /** pinned and stayOpen as they are right now */
  state: () => FocusState;
  /** Hide the window (the Rust command `quick_hide`) */
  hide: () => Promise<void> | void;
  /** Wait; a plain setTimeout in the app, a fake clock in the tests */
  wait: (ms: number) => Promise<void>;
  /** How long the bar waits before it closes (default 120 ms, as before) */
  delayMs?: number;
}

/**
 * The focus handler: it returns a promise that says whether the bar closed. Every focus change gets its own
 * number, so an older, still waiting close is dropped when the focus comes back (and two changes at once
 * cannot hide the bar twice). An error of `hide` reaches the caller – nothing is changed and nothing is
 * pretended to have happened.
 */
export function focusHandler(deps: FocusDeps) {
  const delay = deps.delayMs ?? 120;
  let generation = 0;
  return (focused: boolean): Promise<boolean> => {
    const mine = ++generation;
    // focus back: whatever was still waiting for the close is dropped
    if (focused || !hideOnBlur(deps.state())) return Promise.resolve(false);
    return deps.wait(delay).then(async () => {
      if (mine !== generation || deps.hasFocus() || !hideOnBlur(deps.state())) return false;
      await deps.hide();
      return true;
    });
  };
}
