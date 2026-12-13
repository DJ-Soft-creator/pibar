// Tests for the question after 30 minutes of a recording (callAsk.ts) with fake timers: when it is due, that only one
// is open at a time, and what the answer does – including the 5-minute timeout (the three required cases).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AskWatch, type AskHooks } from "./callAsk";
import { ASK_AFTER_MS, ASK_TIMEOUT_MS } from "./callTiming";

const MIN = 60_000;

interface Env {
  hooks: AskHooks;
  asked: string[];
  ended: number;
  errors: string[];
  changes: number;
  /** The answer the app gives (a test holds the promise until then) */
  answer: (a: "continue" | "end") => void;
  /** The recording that runs (0 = none) */
  since: number;
  fail: boolean;
}

function makeEnv(over: Partial<Env> = {}) {
  const env: Env = {
    hooks: null as unknown as AskHooks,
    asked: [],
    ended: 0,
    errors: [],
    changes: 0,
    answer: () => undefined,
    since: Date.now(),
    fail: false,
    ...over,
  };
  env.hooks = {
    ask: async (text) => {
      env.asked.push(text);
      if (env.fail) throw new Error("no question could be shown");
      return new Promise<"continue" | "end">((resolve) => (env.answer = resolve));
    },
    end: () => {
      env.ended++;
    },
    onError: (e) => env.errors.push(e instanceof Error ? e.message : String(e)),
    change: () => env.changes++,
    since: () => env.since,
  };
  return env;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-12T10:00:00Z"));
});

afterEach(() => vi.useRealTimers());

describe("AskWatch", () => {
  it("asks after 30 minutes of one recording", async () => {
    const env = makeEnv();
    const watch = new AskWatch(env.hooks);
    watch.start(Date.now());
    await vi.advanceTimersByTimeAsync(ASK_AFTER_MS - 1);
    expect(watch.due(Date.now())).toBe(null);
    expect(watch.due(Date.now() + 1)).toBe("ask");
    void watch.check();
    await vi.advanceTimersByTimeAsync(0);
    expect(env.asked).toHaveLength(1);
    expect(env.asked[0]).toContain("30");
  });

  it("asks again 30 minutes later when the answer is Continue", async () => {
    const env = makeEnv();
    const watch = new AskWatch(env.hooks);
    watch.start(Date.now());
    await vi.advanceTimersByTimeAsync(ASK_AFTER_MS);
    void watch.check();
    await vi.advanceTimersByTimeAsync(0);
    env.answer("continue");
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(ASK_AFTER_MS - MIN);
    expect(watch.due(Date.now())).toBe(null);
    await vi.advanceTimersByTimeAsync(MIN);
    expect(watch.due(Date.now())).toBe("ask");
  });

  it("concurrency: a second question while one is open is dropped", async () => {
    const env = makeEnv();
    const watch = new AskWatch(env.hooks);
    watch.start(Date.now());
    await vi.advanceTimersByTimeAsync(ASK_AFTER_MS);
    void watch.check();
    void watch.check();
    void watch.check();
    await vi.advanceTimersByTimeAsync(0);
    expect(env.asked).toHaveLength(1);
    expect(watch.isOpen).toBe(true);
  });

  it("concurrency: an answer that arrives after the timeout changes nothing", async () => {
    const env = makeEnv();
    const watch = new AskWatch(env.hooks);
    watch.start(Date.now());
    await vi.advanceTimersByTimeAsync(ASK_AFTER_MS);
    void watch.check();
    await vi.advanceTimersByTimeAsync(0);
    expect(watch.isOpen).toBe(true);
    await vi.advanceTimersByTimeAsync(ASK_TIMEOUT_MS);
    expect(watch.due(Date.now())).toBe("timeout");
    // on the timeout the call ends the recording and stops the question; the late answer is of no consequence
    watch.stop();
    env.answer("continue");
    await vi.advanceTimersByTimeAsync(0);
    expect(env.ended).toBe(0);
    expect(env.errors).toEqual([]);
    expect(watch.isOpen).toBe(false);
  });

  it("rollback: End ends the recording, and a recording that ended is not asked about again", async () => {
    const env = makeEnv();
    const watch = new AskWatch(env.hooks);
    watch.start(Date.now());
    await vi.advanceTimersByTimeAsync(ASK_AFTER_MS);
    void watch.check();
    await vi.advanceTimersByTimeAsync(0);
    env.answer("end");
    await vi.advanceTimersByTimeAsync(0);
    expect(env.ended).toBe(1);
    expect(watch.isOpen).toBe(false);
    // the recording ended: without a running recording there is no question
    env.since = 0;
    watch.stop();
    await vi.advanceTimersByTimeAsync(ASK_AFTER_MS * 2);
    expect(watch.due(Date.now())).toBe(null);
    await watch.check();
    expect(env.asked).toHaveLength(1);
  });

  it("error propagation: a question that cannot be shown is reported and asked about again later", async () => {
    const env = makeEnv({ fail: true });
    const watch = new AskWatch(env.hooks);
    watch.start(Date.now());
    await vi.advanceTimersByTimeAsync(ASK_AFTER_MS);
    await watch.check();
    expect(env.errors).toEqual(["no question could be shown"]);
    expect(watch.isOpen).toBe(false);
    // no spinning: the next question is 30 minutes later
    await vi.advanceTimersByTimeAsync(ASK_AFTER_MS - 1);
    expect(watch.due(Date.now())).toBe(null);
  });
});
