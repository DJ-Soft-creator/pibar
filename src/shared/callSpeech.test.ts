// Tests for reading Pi's answer aloud during a call (callSpeech.ts): ⏸ holds the reading, ▶ goes on, an answer that
// arrived while paused waits, and an interrupted answer is dropped – with the three required cases (concurrency,
// rollback, error propagation).
import { describe, expect, it } from "vitest";
import { CallSpeech, type SpeechHooks } from "./callSpeech";

/** The app side of a reading: what it was asked to do and what it saw */
interface Env {
  hooks: SpeechHooks;
  spoke: string[];
  paused: number;
  resumed: number;
  stopped: number;
  done: number;
  changes: number;
  errors: string[];
  /** True while the call is paused (⏸) */
  callPaused: boolean;
  /** The reading that runs, so a test can finish it */
  finish: (() => void) | null;
  fail: boolean;
}

function makeEnv(over: Partial<Env> = {}): Env {
  const env = {
    hooks: null as unknown as SpeechHooks,
    spoke: [],
    paused: 0,
    resumed: 0,
    stopped: 0,
    done: 0,
    changes: 0,
    errors: [],
    callPaused: false,
    finish: null,
    fail: false,
    ...over,
  } as Env;
  env.hooks = {
    speak: async (text) => {
      env.spoke.push(text);
      if (env.fail) throw new Error("voice failed");
      await new Promise<void>((resolve) => (env.finish = resolve));
    },
    stop: () => {
      env.stopped++;
      env.finish?.();
      env.finish = null;
    },
    pause: () => env.paused++,
    resume: () => env.resumed++,
    paused: () => env.callPaused,
    listening: () => undefined,
    done: () => env.done++,
    change: () => env.changes++,
    onError: (e) => env.errors.push(e instanceof Error ? e.message : String(e)),
  };
  return env;
}

/** Let the promise chains run */
const settle = () => new Promise<void>((r) => setTimeout(r, 0));

describe("CallSpeech.read", () => {
  it("reads the answer and lets the call listen again afterwards", async () => {
    const env = makeEnv();
    const speech = new CallSpeech(env.hooks);
    speech.read("Hallo");
    expect(env.spoke).toEqual(["Hallo"]);
    expect(speech.ready).toBe(false);
    env.finish?.();
    await settle();
    expect(env.done).toBe(1);
  });

  it("concurrency: an answer that is interrupted or replaced changes nothing any more", async () => {
    const env = makeEnv();
    const speech = new CallSpeech(env.hooks);
    speech.read("Erste");
    speech.stop(); // interrupted by speaking: the reading that runs is dropped
    speech.read("Zweite");
    env.finish?.();
    await settle();
    // the first reading is gone: only the second one finishes
    expect(env.stopped).toBe(1);
    expect(env.done).toBe(1);
    expect(env.spoke).toEqual(["Erste", "Zweite"]);
  });

  it("rollback: ⏸ during the reading keeps the answer for ▶ instead of losing it", async () => {
    const env = makeEnv();
    const speech = new CallSpeech(env.hooks);
    speech.read("Hallo");
    env.callPaused = true; // the reading was stopped instead of held
    speech.pause();
    env.finish?.();
    await settle();
    expect(speech.ready).toBe(true);
    expect(env.done).toBe(0); // the call does not listen again
    // ▶ reads the answer that waited
    env.callPaused = false;
    expect(speech.readWaiting()).toBe(true);
    await settle();
    expect(env.spoke).toEqual(["Hallo", "Hallo"]);
    expect(speech.ready).toBe(false);
  });

  it("error propagation: a voice that fails reaches the caller and the call goes on", async () => {
    const env = makeEnv({ fail: true });
    const speech = new CallSpeech(env.hooks);
    speech.read("Hallo");
    await settle();
    expect(env.errors).toEqual(["voice failed"]);
    expect(env.done).toBe(1); // the call is not stuck in "speaking"
  });

  it("an answer that arrives while the call is paused waits and is read on play", async () => {
    const env = makeEnv({ callPaused: true });
    const speech = new CallSpeech(env.hooks);
    speech.read("Späte Antwort");
    expect(env.spoke).toEqual([]);
    expect(speech.ready).toBe(true);
    expect(env.changes).toBe(1);
    env.callPaused = false;
    expect(speech.readWaiting()).toBe(true);
    await settle();
    expect(env.spoke).toEqual(["Späte Antwort"]);
  });
});
