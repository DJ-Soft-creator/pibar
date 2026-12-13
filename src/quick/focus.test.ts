// Tests for the bar's focus handling: the pure decision (pinned, something running) and the handler itself –
// two focus changes at once, a failing hide and the error reaching the caller (spec 2.5, rule 3).
import { describe, expect, it } from "vitest";
import { focusHandler, hideOnBlur, type FocusDeps, type FocusState } from "./focus";

/** A handler with a clock that has to be flushed by hand, and counters for what it did */
function setup(initial: Partial<FocusState> = {}) {
  const state: FocusState = { pinned: false, stayOpen: false, ...initial };
  let focused = true;
  let hidden = 0;
  let failing = false;
  let waiting: (() => void)[] = [];
  const deps: FocusDeps = {
    hasFocus: () => focused,
    state: () => state,
    hide: () => {
      hidden++;
      return failing ? Promise.reject(new Error("quick_hide failed")) : Promise.resolve();
    },
    wait: (ms) =>
      new Promise<void>((resolve) => {
        expect(ms).toBeGreaterThan(0);
        waiting.push(resolve);
      }),
  };
  return {
    state,
    deps,
    /** let the window get (or lose) the focus without a focus event */
    setFocused(v: boolean) {
      focused = v;
    },
    /** make `quick_hide` fail, as a broken command would */
    fail(v = true) {
      failing = v;
    },
    get hidden() {
      return hidden;
    },
    get waiting() {
      return waiting.length;
    },
    /** run every waiting delay (the bar's 120 ms) */
    flush() {
      const jobs = waiting;
      waiting = [];
      for (const j of jobs) j();
    },
    /** a focus change whose delay is flushed right away (the window has the focus afterwards or not) */
    async change(handler: ReturnType<typeof focusHandler>, focused: boolean) {
      this.setFocused(focused);
      const out = handler(focused);
      this.flush();
      return out;
    },
    /** the bar loses the focus: the handler starts, the delay is still waiting */
    lose(handler: ReturnType<typeof focusHandler>) {
      this.setFocused(false);
      return handler(false);
    },
  };
}

describe("hideOnBlur", () => {
  it("closes an unpinned bar and keeps a pinned one", () => {
    expect(hideOnBlur({ pinned: false, stayOpen: false })).toBe(true);
    expect(hideOnBlur({ pinned: true, stayOpen: false })).toBe(false);
  });

  it("keeps the bar while something is running, pinned or not", () => {
    expect(hideOnBlur({ pinned: false, stayOpen: true })).toBe(false);
    expect(hideOnBlur({ pinned: true, stayOpen: true })).toBe(false);
  });
});

describe("focusHandler", () => {
  it("hides an unpinned bar after the delay", async () => {
    const s = setup();
    const h = focusHandler(s.deps);
    expect(await s.change(h, false)).toBe(true);
    expect(s.hidden).toBe(1);
  });

  it("keeps a pinned bar open", async () => {
    const s = setup({ pinned: true });
    const h = focusHandler(s.deps);
    expect(await s.change(h, false)).toBe(false);
    expect(s.hidden).toBe(0);
  });

  it("does not hide while something is running", async () => {
    const s = setup();
    const h = focusHandler(s.deps);
    s.state.stayOpen = true; // a recording starts while the bar is open
    expect(await s.change(h, false)).toBe(false);
    expect(s.hidden).toBe(0);
  });

  // Pflichtfall 1 – Concurrency: the focus comes back while the close is still waiting
  it("drops the close when the focus comes back", async () => {
    const s = setup();
    const h = focusHandler(s.deps);
    const running = s.lose(h); // the bar loses the focus, the close waits for the delay
    expect(s.waiting).toBe(1);
    expect(await h(true)).toBe(false); // focus back before the delay ran
    s.flush();
    expect(await running).toBe(false);
    expect(s.hidden).toBe(0);
  });

  it("hides only once for two focus changes", async () => {
    const s = setup();
    const h = focusHandler(s.deps);
    s.setFocused(false);
    const first = h(false);
    const second = h(false);
    expect(s.waiting).toBe(2);
    s.flush(); // the first close is already replaced by the second one
    expect(await first).toBe(false);
    expect(await second).toBe(true);
    expect(s.hidden).toBe(1);
  });

  it("checks the focus again after the delay", async () => {
    const s = setup();
    const h = focusHandler(s.deps);
    const running = s.lose(h);
    s.setFocused(true); // another window took the focus and gave it back in between
    s.flush();
    expect(await running).toBe(false);
    expect(s.hidden).toBe(0);
  });

  // Pflichtfall 3 – Fehler-Propagation: a failing `quick_hide` reaches the caller, nothing is pretended
  it("passes the error of the hide on", async () => {
    const s = setup();
    s.fail();
    const h = focusHandler(s.deps);
    await expect(s.change(h, false)).rejects.toThrow("quick_hide failed");
  });

  // Pflichtfall 2 – Rollback-Integrität: after a failing hide the bar is still open and keeps working
  it("stays usable after a failed hide", async () => {
    const s = setup();
    s.fail();
    const h = focusHandler(s.deps);
    await expect(s.change(h, false)).rejects.toThrow("quick_hide failed");
    expect(s.state.pinned).toBe(false); // nothing was changed on the way
    s.fail(false);
    expect(await s.change(h, false)).toBe(true); // the next focus change still closes the bar
    expect(s.hidden).toBe(2);
  });
});
