// Tests for the call controller (call.ts) with a stubbed microphone, recorder and app: pause and play in every phase,
// 🔒, the pieces of a long recording, the question after 30 minutes and the draft when a call ends – with the three
// required cases per asynchronous operation (concurrency, rollback, error propagation). Vitest runs without a DOM,
// so the browser parts the call uses are stubbed below.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CallController, type AskAnswer, type CallHost } from "./call";
import type { CallCfg } from "./callVad";

/** The environment of one test: the controller, what the app saw, and the microphone */
interface Env {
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
  /** Refuse drafts */
  draftFails: boolean;
  /** Fail sending */
  sendFails: boolean;
  /** The words a piece is transcribed into (counted up: "eins", "zwei", …) */
  said: string[];
}

let micDb = -70;
/** How often the microphone was opened (one call must open it once) */
let micOpens = 0;
/** Make getUserMedia fail (no microphone, denied) */
let micFails = false;

/** The microphone the call opens (its tracks are stopped when the call ends) */
class FakeStream {
  stopped = 0;
  getTracks() {
    return [{ stop: () => this.stopped++ }];
  }
}

class FakeRecorder {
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
    // a level of `micDb` dBFS as a constant sample
    buf.fill(Math.pow(10, micDb / 20));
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
  };
  const nav = g.navigator ?? {};
  Object.defineProperty(g, "navigator", {
    value: {
      ...nav,
      mediaDevices: {
        getUserMedia: async () => {
          micOpens++;
          if (micFails) throw new DOMException("denied", "NotAllowedError");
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
function makeEnv(opts: { cfg?: Partial<CallCfg>; said?: string[] } = {}) {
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
    draftFails: false,
    sendFails: false,
    said: opts.said ?? ["eins"],
  };
  env.ctrl = new CallController(opts.cfg ?? { listen: "ptt" }, makeHost(env));
  return env;
}

/** A call that listens (the microphone is open) */
async function start(opts: { cfg?: Partial<CallCfg>; said?: string[] } = {}) {
  const env = makeEnv(opts);
  await env.ctrl.start();
  return env;
}

/** Let the queued work and the timers run */
async function settle(ms = 0) {
  for (let i = 0; i < 10; i++) await vi.advanceTimersByTimeAsync(ms);
}

/** Speak into the microphone (a loud room) until the call has heard it */
async function speakInto(ms = 500) {
  micDb = -20;
  await settle(ms);
  micDb = -70;
}

/**
 * Keep talking: speech with short gaps, never long enough to be a quiet spot (SEGMENT_QUIET_MS), so only the latest
 * cut can end the piece.
 */
async function talk(ms: number) {
  for (let t = 0; t < ms; t += 300) {
    micDb = -5;
    await vi.advanceTimersByTimeAsync(200);
    micDb = -25;
    await vi.advanceTimersByTimeAsync(100);
  }
  micDb = -70;
}

/** Hold the talk button (or 🔒) until the call records */
async function holdToTalk(env: Env) {
  env.ctrl.pttDown();
  await speakInto();
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-12T10:00:00Z"));
  FakeRecorder.all = [];
  micDb = -70;
  micOpens = 0;
  micFails = false;
  installBrowser();
});

afterEach(() => {
  vi.useRealTimers();
  micDb = -70;
});

describe("pause and play (spec 2.4)", () => {
  it("pauses the listening and listens again on play", async () => {
    const env = await start({ cfg: { listen: "auto" } });
    expect(env.ctrl.phase).toBe("listening");
    env.ctrl.pause();
    expect(env.ctrl.paused).toBe(true);
    expect(env.ctrl.phase).toBe("listening");
    expect(env.ctrl.level).toBe(0);
    env.ctrl.resume();
    expect(env.ctrl.paused).toBe(false);
    expect(env.ctrl.phase).toBe("listening");
  });

  it("holds the recording at a pause, keeps what was said and goes on", async () => {
    const env = await start({ said: ["erst", "weiter"] });
    env.ctrl.latch();
    await settle();
    expect(env.ctrl.latched).toBe(true); // 🔒 runs without holding
    expect(env.ctrl.phase).toBe("recording");
    const before = env.transcribed;
    env.ctrl.pause();
    await settle();
    // a pause is the end of the piece: it is transcribed and kept, and nothing is recorded while paused
    expect(env.transcribed).toBe(before + 1);
    expect(FakeRecorder.all.filter((r) => r.state === "recording")).toHaveLength(0);
    env.ctrl.resume();
    await settle();
    expect(env.ctrl.latched).toBe(true); // 🔒 survives the pause
    expect(env.ctrl.phase).toBe("recording");
    env.ctrl.unlatch();
    await settle();
    expect(env.sent).toEqual(["erst weiter"]);
  });

  it("holds the reading and goes on at the same place", async () => {
    const env = await start();
    env.ctrl.answered("Hallo");
    await settle();
    expect(env.ctrl.phase).toBe("speaking");
    expect(env.spoke).toEqual(["Hallo"]);
    env.ctrl.pause();
    expect(env.paused).toBe(1);
    expect(env.resumed).toBe(0);
    expect(env.ctrl.paused).toBe(true);
    env.ctrl.resume();
    expect(env.resumed).toBe(1);
    expect(env.ctrl.phase).toBe("speaking");
    env.finishSpeak?.();
    await settle();
    expect(env.ctrl.phase).toBe("listening");
  });

  it("does not read an answer that arrived while paused (Answer ready)", async () => {
    const env = await start();
    env.ctrl.pause();
    env.ctrl.answered("Späte Antwort");
    await settle();
    expect(env.spoke).toEqual([]);
    expect(env.ctrl.ready).toBe(true);
    expect(env.errors).toEqual([]);
    env.ctrl.resume();
    await settle();
    expect(env.spoke).toEqual(["Späte Antwort"]);
    expect(env.ctrl.ready).toBe(false);
  });
});

describe("push-to-talk and 🔒", () => {
  it("holds to talk and sends when the button is released", async () => {
    const env = await start();
    await holdToTalk(env);
    expect(env.ctrl.phase).toBe("recording");
    env.ctrl.pttUp();
    await settle();
    expect(env.sent).toEqual(["eins"]);
    expect(env.ctrl.phase).toBe("waiting");
  });

  it("latches the recording without holding and ends it on the lock", async () => {
    const env = await start();
    env.ctrl.latch();
    await speakInto();
    expect(env.ctrl.latched).toBe(true);
    expect(env.ctrl.phase).toBe("recording");
    env.ctrl.pttUp(); // nothing was held: the lock keeps recording
    await settle();
    expect(env.sent).toEqual([]);
    env.ctrl.unlatch();
    await settle();
    expect(env.ctrl.latched).toBe(false);
    expect(env.sent).toEqual(["eins"]);
  });

  it("latches only in push-to-talk mode", async () => {
    const env = await start({ cfg: { listen: "auto" } });
    env.ctrl.latch();
    expect(env.ctrl.latched).toBe(false);
    expect(env.sent).toEqual([]);
  });
});

describe("pieces of a long recording (spec 2.4)", () => {
  it("cuts at about 60 s where the room is quiet and joins the texts in order", async () => {
    const env = await start({ said: ["eins", "zwei"] });
    env.ctrl.latch();
    await settle();
    expect(env.ctrl.phase).toBe("recording");
    await vi.advanceTimersByTimeAsync(61_000);
    await settle();
    expect(env.transcribed).toBe(1);
    expect(env.sent).toEqual([]); // nothing is sent before the recording ends
    expect(FakeRecorder.all.length).toBeGreaterThanOrEqual(2); // the next piece started
    env.ctrl.unlatch();
    await settle();
    expect(env.sent).toEqual(["eins zwei"]);
  });

  it("cuts at the latest after 120 s, also while someone keeps talking", async () => {
    const env = await start({ said: ["eins", "zwei"] });
    env.ctrl.latch();
    await talk(121_000); // no quiet spot long enough
    await settle();
    expect(env.transcribed).toBe(1);
    env.ctrl.unlatch();
    await settle();
    expect(env.sent).toEqual(["eins zwei"]);
  });

  it("keeps the order of the pieces when one of them fails", async () => {
    const env = await start({ said: ["eins"] });
    env.ctrl.latch();
    await settle();
    await vi.advanceTimersByTimeAsync(61_000);
    env.transcribeFails = true;
    await vi.advanceTimersByTimeAsync(61_000);
    await settle();
    expect(env.errors.length).toBeGreaterThan(0); // the error is shown, not swallowed
    env.ctrl.unlatch();
    await settle();
    // what was heard before is not lost: it lies in the input instead of being sent
    expect(env.drafted).toEqual(["eins"]);
    expect(env.sent).toEqual([]);
    expect(env.ctrl.hint).toBe("drafted");
  });
});

describe("the question after 30 minutes (spec 2.4)", () => {
  it("asks once and asks again 30 minutes later when the answer is Continue", async () => {
    const env = await start({ cfg: { listen: "auto" } });
    await settle();
    await vi.advanceTimersByTimeAsync(30 * 60_000);
    await settle();
    expect(env.asked).toHaveLength(1);
    expect(env.asked[0]).toContain("30");
    // a second question while one is open does not start
    await vi.advanceTimersByTimeAsync(1_000);
    await settle();
    expect(env.asked).toHaveLength(1);
    env.answer("continue");
    await settle();
    await vi.advanceTimersByTimeAsync(29 * 60_000);
    await settle();
    expect(env.asked).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(90_000);
    await settle();
    expect(env.asked).toHaveLength(2);
  });

  it("ends the recording after 5 minutes without an answer and drafts its text", async () => {
    const env = await start();
    env.ctrl.latch();
    await settle();
    await vi.advanceTimersByTimeAsync(35 * 60_000);
    await settle();
    expect(env.asked).toHaveLength(1);
    expect(env.drafted.length).toBeGreaterThan(0);
    expect(env.sent).toEqual([]); // not sent, only a draft
    expect(env.ctrl.hint).toBe("drafted");
    expect(env.ctrl.latched).toBe(false);
    expect(env.ctrl.active).toBe(true); // the call listens on
    expect(env.errors).toEqual([]);
  });

  it("ends the recording when the answer is End", async () => {
    const env = await start();
    env.ctrl.latch();
    await settle();
    await vi.advanceTimersByTimeAsync(30 * 60_000);
    await settle();
    env.answer("end");
    await settle();
    expect(env.drafted.length).toBeGreaterThan(0);
    expect(env.ctrl.phase).toBe("listening");
    expect(env.errors).toEqual([]);
  });
});

describe("hanging up (rule 2a)", () => {
  it("hands what was heard over before tearing the call down", async () => {
    const env = await start({ said: ["hallo"] });
    await holdToTalk(env);
    const ended = await env.ctrl.hangUp();
    await settle();
    expect(ended).toBe(true);
    expect(env.drafted).toEqual(["hallo"]);
    // the draft came first: the call was not ended yet when the app got it
    expect(env.draftedPhases).toEqual(["recording"]);
    expect(env.ctrl.phase).toBe("ended");
    expect(env.stopped).toBeGreaterThan(0); // the reading is stopped, the microphone closed
  });

  it("ends the call once when it is hung up twice at once", async () => {
    const env = await start({ said: ["hallo"] });
    await holdToTalk(env);
    const [a, b] = await Promise.all([env.ctrl.hangUp(), env.ctrl.hangUp()]);
    await settle();
    expect([a, b]).toEqual([true, true]);
    expect(env.drafted).toEqual(["hallo"]);
    expect(env.draftedPhases).toHaveLength(1);
    expect(env.ctrl.phase).toBe("ended");
  });

  it("keeps the call and the words when the app refuses the draft", async () => {
    const env = await start({ said: ["hallo"] });
    await holdToTalk(env);
    env.draftFails = true;
    expect(await env.ctrl.hangUp()).toBe(false);
    // no half-ended session: the call still runs and says why
    expect(env.ctrl.phase).not.toBe("ended");
    expect(env.errors).toEqual(["draft refused"]);
    env.draftFails = false;
    expect(await env.ctrl.hangUp()).toBe(true);
    expect(env.drafted).toEqual(["hallo"]);
    expect(env.ctrl.phase).toBe("ended");
  });
});

describe("concurrency and errors (rules 2b and 3)", () => {
  it("keeps what was said when ⏸ comes while the recording is sent", async () => {
    const env = await start({ said: ["hallo"] });
    await holdToTalk(env);
    env.ctrl.unlatch(); // ends the recording and sends
    env.ctrl.pause(); // ⏸ while the piece is on its way
    await settle();
    expect(env.sent).toEqual(["hallo"]);
    expect(env.errors).toEqual([]);
  });

  it("does not cut a piece while the call is paused", async () => {
    const env = await start();
    env.ctrl.latch();
    await settle();
    env.ctrl.pause();
    await settle();
    const before = env.transcribed;
    await vi.advanceTimersByTimeAsync(130_000);
    await settle();
    expect(env.transcribed).toBe(before);
    expect(env.errors).toEqual([]);
  });

  it("opens the microphone once for parallel starts and lets the error through", async () => {
    const env = makeEnv();
    const [a, b] = await Promise.allSettled([env.ctrl.start(), env.ctrl.start()]);
    expect(micOpens).toBe(1);
    expect(a.status).toBe("fulfilled");
    expect(b.status).toBe("fulfilled");
    expect(env.ctrl.phase).toBe("listening");
    expect(env.errors).toEqual([]);
  });

  it("lets a microphone that cannot be opened reach the caller", async () => {
    micFails = true;
    const env = makeEnv();
    await expect(env.ctrl.start()).rejects.toThrow("denied");
    expect(env.ctrl.phase).toBe("ended");
    expect(env.ctrl.active).toBe(false);
  });

  it("shows a transcription error and keeps listening", async () => {
    const env = await start();
    await holdToTalk(env);
    env.transcribeFails = true;
    env.ctrl.unlatch();
    await settle();
    expect(env.errors).toEqual(["transcribe failed"]);
    expect(env.sent).toEqual([]);
    expect(env.ctrl.phase).toBe("listening");
  });

  it("shows a send error and keeps listening", async () => {
    const env = await start();
    await holdToTalk(env);
    env.sendFails = true;
    env.ctrl.unlatch();
    await settle();
    expect(env.errors).toEqual(["send failed"]);
    expect(env.ctrl.phase).toBe("listening");
  });
});
