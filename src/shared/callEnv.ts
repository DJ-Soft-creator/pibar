// The test environment of the call controller (src/shared/call.ts): a stubbed microphone, recorder, analyser and
// app, shared by the call test files (call.pause.test.ts, call.segments.test.ts, call.hangup.test.ts). Vitest runs
// without a DOM, so the browser parts the call uses are stubbed here. Not a test file itself.
import { afterEach, beforeEach, expect, vi } from "vitest";
import { CallController, type AskAnswer, type CallHost } from "./call";
import type { CallCfg } from "./callVad";

/** The environment of one test: the controller, what the app saw, and the microphone */
export interface Env {
  ctrl: CallController;
  sent: string[];
  drafted: string[];
  asked: string[];
  errors: string[];
  spoke: string[];
  paused: number;
  resumed: number;
  stopped: number;
  changes: number;
  /** Ends the reading that is running (the fake voice stays until then) */
  finishSpeak: (() => void) | null;
  /** What the app answers the question after 30 minutes with (a promise the test holds) */
  answer: (a: AskAnswer) => void;
  /** How often a piece was transcribed */
  transcribed: number;
  /** The phase at every draft: it must not be "ended" yet (rule 2a) */
  draftedPhases: string[];
  /** Fail the next transcriptions */
  transcribeFails: boolean;
  /** The transcriptions wait for this promise (a slow service) */
  transcribeWaits: Promise<void> | null;
  /** Refuse drafts */
  draftFails: boolean;
  /** Fail sending */
  sendFails: boolean;
  /** The words a piece is transcribed into (counted up: "eins", "zwei", …) */
  said: string[];
}

/** The microphone the call opens (its tracks are stopped when the call ends) */
export class FakeStream {
  stopped = 0;
  getTracks() {
    return [{ stop: () => this.stopped++ }];
  }
}

/** The microphone the tests turn: level in dBFS, opens, "fails" = getUserMedia denied, and the stream opened last */
export const mic = { db: -70, opens: 0, fails: false, stream: null as FakeStream | null };

export class FakeRecorder {
  static all: FakeRecorder[] = [];
  static isTypeSupported(mime: string) {
    return mime.startsWith("audio/webm");
  }
  state = "recording";
  mimeType = "audio/webm;codecs=opus";
  ondataavailable: ((e: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  constructor(_stream: unknown) {
    FakeRecorder.all.push(this);
  }
  start() {}
  stop() {
    if (this.state === "inactive") return;
    this.state = "inactive";
    // enough audio for the controller to transcribe it
    this.ondataavailable?.({ data: new Blob([new Uint8Array(2000)], { type: this.mimeType }) });
    this.onstop?.();
  }
}

class FakeAnalyser {
  fftSize = 0;
  getFloatTimeDomainData(buf: Float32Array) {
    // a level of `mic.db` dBFS as a constant sample
    buf.fill(Math.pow(10, mic.db / 20));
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
          if (mic.fails) throw new DOMException("denied", "NotAllowedError");
          return (mic.stream = new FakeStream());
        },
      },
    },
    configurable: true,
    writable: true,
  });
  g.MediaRecorder = FakeRecorder;
  g.FileReader = FakeFileReader;
}

function makeHost(env: Env): CallHost {
  return {
    send: async (text) => {
      if (env.sendFails) throw new Error("send failed");
      env.sent.push(text);
      return true;
    },
    transcribe: async (data, mime) => {
      env.transcribed++;
      expect(data.length).toBeGreaterThan(0);
      expect(mime.length).toBeGreaterThan(0);
      await env.transcribeWaits;
      if (env.transcribeFails) throw new Error("transcribe failed");
      const word = env.said.shift() ?? "wort";
      return word;
    },
    speak: async (text) => {
      env.spoke.push(text);
      await new Promise<void>((resolve) => (env.finishSpeak = resolve));
    },
    stopSpeaking: () => {
      env.stopped++;
      env.finishSpeak?.();
      env.finishSpeak = null;
    },
    pauseSpeaking: () => env.paused++,
    resumeSpeaking: () => env.resumed++,
    draft: (text) => {
      env.draftedPhases.push(env.ctrl.phase);
      if (env.draftFails) throw new Error("draft refused");
      env.drafted.push(text);
    },
    ask: async (text) => {
      env.asked.push(text);
      return new Promise<AskAnswer>((resolve) => (env.answer = resolve));
    },
    onChange: () => env.changes++,
    onError: (msg) => env.errors.push(msg),
  };
}

/** A call with a fake app (not started yet); `opts` sets the mode and the words the pieces are transcribed into */
export function makeEnv(opts: { cfg?: Partial<CallCfg>; said?: string[] } = {}) {
  const env: Env = {
    ctrl: null as unknown as CallController,
    sent: [],
    drafted: [],
    asked: [],
    errors: [],
    spoke: [],
    paused: 0,
    resumed: 0,
    stopped: 0,
    changes: 0,
    finishSpeak: null,
    answer: () => undefined,
    transcribed: 0,
    draftedPhases: [],
    transcribeFails: false,
    transcribeWaits: null,
    draftFails: false,
    sendFails: false,
    said: opts.said ?? ["eins"],
  };
  env.ctrl = new CallController(opts.cfg ?? { listen: "ptt" }, makeHost(env));
  return env;
}

/** A call that listens (the microphone is open) */
export async function start(opts: { cfg?: Partial<CallCfg>; said?: string[] } = {}) {
  const env = makeEnv(opts);
  await env.ctrl.start();
  return env;
}

/** Let the queued work and the timers run */
export async function settle(ms = 0) {
  for (let i = 0; i < 10; i++) await vi.advanceTimersByTimeAsync(ms);
}

/** Speak into the microphone (a loud room) until the call has heard it */
export async function speakInto(ms = 500) {
  mic.db = -20;
  await settle(ms);
  mic.db = -70;
}

/**
 * Keep talking: speech with short gaps, never long enough to be a quiet spot (SEGMENT_QUIET_MS), so only the latest
 * cut can end the piece.
 */
export async function talk(ms: number) {
  for (let t = 0; t < ms; t += 300) {
    mic.db = -5;
    await vi.advanceTimersByTimeAsync(200);
    mic.db = -25;
    await vi.advanceTimersByTimeAsync(100);
  }
  mic.db = -70;
}

/** Hold the talk button (or 🔒) until the call records */
export async function holdToTalk(env: Env) {
  env.ctrl.pttDown();
  await speakInto();
}

/**
 * The beforeEach/afterEach every call test file gets: call it once in the file (the hooks are registered for the
 * file's suite when this module is imported).
 */
export function useCallEnv() {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-12T10:00:00Z"));
    FakeRecorder.all = [];
    mic.db = -70;
    mic.opens = 0;
    mic.fails = false;
    mic.stream = null;
    installBrowser();
  });

  afterEach(() => {
    vi.useRealTimers();
    mic.db = -70;
  });
}
