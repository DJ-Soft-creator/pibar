// The test environment of the quick bar's call (src/quick/call.ts, P7): the microphone, the call bar surface and
// the bridge to the main window faked, shared by call.bar.test.ts (start, frozen target, blocked start) and
// call.bridge.test.ts (rollback and error propagation). Vitest runs without a DOM, so the browser parts the call
// uses are stubbed here (the pattern of callEnv.ts in src/shared). Not a test file itself.
import { afterEach, beforeEach, vi } from "vitest";
import type { QuickTarget } from "../shared/api";
import type { CallController } from "../shared/call";
import { createBarCall, type BarCallDeps, type BarCall, type CallSurface } from "./call";

/** The microphone the bar's call opens; "denied" = NotAllowedError (blocked, no gesture), "error" = anything else */
export type MicMode = "ok" | "denied" | "error" | "slow";

/** The microphone knobs the tests turn: mode, opens, and the pending getUserMedia ("slow") */
export const mic = { mode: "ok" as MicMode, opens: 0, release: null as (() => void) | null };

class FakeStream {
  stopped = 0;
  getTracks() {
    return [{ stop: () => this.stopped++ }];
  }
}

class FakeRecorder {
  static isTypeSupported(mime: string) {
    return mime.startsWith("audio/webm");
  }
  state = "recording";
  mimeType = "audio/webm;codecs=opus";
  ondataavailable: ((e: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  start() {}
  stop() {
    if (this.state === "inactive") return;
    this.state = "inactive";
    this.ondataavailable?.({ data: new Blob([new Uint8Array(2000)], { type: this.mimeType }) });
    this.onstop?.();
  }
}

class FakeAnalyser {
  fftSize = 0;
  getFloatTimeDomainData(buf: Float32Array) {
    buf.fill(0.01);
  }
}

class FakeAudioContext {
  destination = {} as AudioNode;
  async resume() {}
  async close() {}
  createMediaStreamSource(_s: MediaStream) {
    return { connect: () => undefined } as unknown as AudioNode;
  }
  createAnalyser() {
    return new FakeAnalyser() as unknown as AnalyserNode;
  }
  createGain() {
    return { gain: { value: 0 }, connect: (n: AudioNode) => n } as unknown as GainNode;
  }
}

class FakeFileReader {
  result = "";
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  readAsDataURL(blob: Blob) {
    this.result = `data:${blob.type};base64,AAAA`;
    this.onload?.();
  }
}

/** The window, navigator and recorders the call needs, without a DOM */
function installBrowser() {
  const g = globalThis as unknown as Record<string, unknown>;
  g.window = {
    AudioContext: FakeAudioContext,
    setInterval: (fn: () => void, ms: number) => setInterval(fn, ms),
    clearInterval: (id: number) => clearInterval(id),
    setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms),
    clearTimeout: (id: number) => clearTimeout(id),
  };
  const nav = g.navigator ?? {};
  Object.defineProperty(g, "navigator", {
    value: {
      ...nav,
      mediaDevices: {
        getUserMedia: async () => {
          mic.opens++;
          if (mic.mode === "denied") throw new DOMException("denied", "NotAllowedError");
          if (mic.mode === "error") throw new Error("no microphone");
          if (mic.mode === "slow")
            await new Promise<void>((resolve) => {
              mic.release = resolve;
            });
          return new FakeStream();
        },
      },
    },
    configurable: true,
    writable: true,
  });
  g.MediaRecorder = FakeRecorder;
  g.FileReader = FakeFileReader;
}

/** What one test sees: the events to the main window, the errors, the drafts and the surfaces */
export interface Env {
  call: BarCall;
  /** What the bar sent to the main window, in order */
  events: { event: string; payload: Record<string, unknown> }[];
  errors: string[];
  drafts: string[];
  /** The listeners the bar registered for the main window's events */
  listeners: Map<string, ((payload: never) => void)[]>;
  ctrl: CallController | null;
  surfaces: { disposed: number; updates: number }[];
  placed: number;
  fallbacks: boolean[];
  changes: number;
  /** The words a piece is transcribed into (counted up: "eins", "zwei", …) */
  said: string[];
}

/** The knobs a test turns while it runs */
export interface Knobs {
  /** fire an event of the main window at the bar's listeners */
  fire(event: string, payload: unknown): void;
  /** make the hand-over to the main window fail (null = it works again) */
  breakEmit(msg: string | null): void;
  /** refuse drafts (null = the input takes them again) */
  breakDraft(msg: string | null): void;
  /** change what the picker would hand the call now (the frozen target does not change with it) */
  setTarget(next: QuickTarget): void;
}

export function setup(over: Partial<BarCallDeps> = {}): Env & Knobs {
  let target: QuickTarget = { kind: "bar", slot: "standard", date: "2026-12-11" };
  let emitFails = false;
  let draftFails = false;
  const env = {
    call: null as unknown as BarCall,
    events: [] as Env["events"],
    errors: [] as string[],
    drafts: [] as string[],
    listeners: new Map<string, ((payload: never) => void)[]>(),
    ctrl: null as CallController | null,
    surfaces: [] as Env["surfaces"],
    placed: 0,
    fallbacks: [] as boolean[],
    changes: 0,
    said: ["eins", "zwei", "drei"],
    fire(event: string, payload: unknown) {
      for (const fn of env.listeners.get(event) ?? []) fn(payload as never);
    },
    breakEmit(msg: string | null) {
      emitFails = msg !== null;
    },
    breakDraft(msg: string | null) {
      draftFails = msg !== null;
    },
    setTarget(next: QuickTarget) {
      target = next;
    },
  } as Env & Knobs;
  const deps: BarCallDeps = {
    target: () => target,
    callCfg: () => ({ listen: "ptt" }),
    emit: async (event, payload) => {
      if (emitFails) throw new Error("event bus down");
      env.events.push({ event, payload: (payload ?? {}) as Record<string, unknown> });
    },
    listen: async <T>(event: string, fn: (payload: T) => void) => {
      const list = env.listeners.get(event) ?? [];
      list.push(fn as (payload: never) => void);
      env.listeners.set(event, list);
    },
    transcribe: async () => env.said.shift() ?? "wort",
    speak: async () => undefined,
    stopSpeaking: () => undefined,
    pauseSpeaking: () => undefined,
    resumeSpeaking: () => undefined,
    draft: (text) => {
      if (draftFails) throw new Error("draft refused");
      env.drafts.push(text);
    },
    surface: (ctrl, _onHangUp) => {
      env.ctrl = ctrl;
      const s = { disposed: 0, updates: 0 };
      env.surfaces.push(s);
      return {
        el: {} as HTMLElement,
        update: () => s.updates++,
        ask: async () => "end" as const,
        dispose: () => s.disposed++,
      } satisfies CallSurface;
    },
    place: (el) => {
      if (el) env.placed++;
    },
    fallback: (show) => env.fallbacks.push(show),
    changed: () => env.changes++,
    error: (msg) => env.errors.push(msg),
    ...over,
  };
  env.call = createBarCall(deps);
  return env;
}

/** The bar's call, wired and started; the controller is reachable through env.ctrl (the surface saw it) */
export async function started(over: Partial<BarCallDeps> = {}): Promise<Env & Knobs> {
  const env = setup(over);
  env.call.wire();
  await env.call.start();
  return env;
}

/** Hold the talk button until the recording runs, then release it: what was said is transcribed and sent */
export async function utter(env: Env): Promise<void> {
  env.ctrl!.pttDown();
  await settle();
  env.ctrl!.pttUp();
  await settle();
}

export async function settle(ms = 0) {
  for (let i = 0; i < 8; i++) await vi.advanceTimersByTimeAsync(ms);
}

/** The beforeEach/afterEach every bar-call test file gets: call it once in the file */
export function useBarCallEnv() {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-12T10:00:00Z"));
    mic.mode = "ok";
    mic.opens = 0;
    mic.release = null;
    installBrowser();
  });

  afterEach(() => {
    vi.useRealTimers();
  });
}
