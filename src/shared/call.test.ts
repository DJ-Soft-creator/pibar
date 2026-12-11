// Tests for the call itself (call.ts): pause and play in every phase, latched push-to-talk, the segments of a long
// recording, hanging up with a draft, and the question after 30 minutes with its 5-minute timeout.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CallController, type CallAsk, type CallHost, type CallPhase } from "./call";
import { ASK_AFTER_MS, ASK_TIMEOUT_MS } from "./callSegments";
import type { CallCfg } from "./callVad";

// The recordings are fake: a "MediaRecorder" that hands out audio as soon as it is stopped, and no WAV conversion.
vi.mock("./wav", () => ({ toWav: async (blob: Blob) => blob }));

/** Loud (speech) and quiet (below the noise floor of the room) levels */
const LOUD = -20;
const QUIET = -70;
/** The question of the call after 30 minutes (English is the key of t()) */
const QUESTION = "Recording has been running for 30 minutes – still there?";

class FakeRecorder {
  static live: FakeRecorder[] = [];
  static isTypeSupported = () => false;
  state = "recording";
  mimeType = "audio/webm";
  ondataavailable: ((e: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  constructor() {
    FakeRecorder.live.push(this);
  }
  start() {
    this.ondataavailable?.({ data: new Blob([new Uint8Array(2000)], { type: this.mimeType }) });
  }
  stop() {
    if (this.state === "inactive") return;
    this.state = "inactive";
    queueMicrotask(() => this.onstop?.());
  }
}

interface Host {
  sent: string[];
  drafted: string[];
  spoken: string[];
  asked: string[];
  errors: string[];
  events: string[];
  cfg: CallHost;
}

function fakeHost(over: Partial<CallHost> = {}): Host {
  const h: Host = { sent: [], drafted: [], spoken: [], asked: [], errors: [], events: [], cfg: null as never };
  h.cfg = {
    send: async (text) => {
      h.sent.push(text);
      return true;
    },
    transcribe: async () => "hallo",
    speak: async (text) => {
      h.spoken.push(text);
    },
    stopSpeaking: () => h.events.push("stop"),
    pauseSpeaking: () => h.events.push("pause"),
    resumeSpeaking: () => h.events.push("resume"),
    draft: (text) => h.drafted.push(text),
    ask: async (question) => {
      h.asked.push(question);
      return "continue";
    },
    onChange: () => {},
    onError: (msg) => h.errors.push(msg),
    ...over,
  };
  return h;
}

/** The parts of the call a test drives: the microphone is not there, the levels come from outside */
interface Inner {
  audio: { source: MediaStream | null; release(): void };
  onLevel(db: number, dtMs: number): void;
  tickClock(): void;
}

const inner = (c: CallController) => c as unknown as Inner;

/** Feed levels through the call (50 ms per tick, as the microphone does) */
function level(ctrl: CallController, db: number, ticks: number) {
  for (let i = 0; i < ticks; i++) inner(ctrl).onLevel(db, 50);
}

function setup(cfg: Partial<CallCfg>, host: Host = fakeHost(), phase: CallPhase = "listening") {
  FakeRecorder.live = [];
  vi.stubGlobal("window", globalThis);
  vi.stubGlobal("MediaRecorder", FakeRecorder);
  vi.stubGlobal(
    "FileReader",
    class {
      onload: (() => void) | null = null;
      result = "data:audio/wav;base64,aGk=";
      readAsDataURL() {
        queueMicrotask(() => this.onload?.());
      }
    },
  );
  const ctrl = new CallController(cfg, host.cfg);
  inner(ctrl).audio = { source: { getTracks: () => [] } as unknown as MediaStream, release: () => {} };
  ctrl.phase = phase;
  return ctrl;
}

/** Let the promise chains of the call run (everything is a microtask in these tests) */
async function settle(rounds = 30) {
  for (let i = 0; i < rounds; i++) await Promise.resolve();
}

describe("the call: pause and play in every phase", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T12:00:00Z"));
  });
  afterEach(() => vi.useRealTimers());

  it("listening: pause ignores the microphone, play listens again", () => {
    const ctrl = setup({});
    ctrl.pause();
    expect(ctrl.paused).toBe(true);
    inner(ctrl).onLevel(LOUD, 50);
    expect(ctrl.level).toBe(0);
    ctrl.resume();
    expect(ctrl.paused).toBe(false);
    inner(ctrl).onLevel(LOUD, 50);
    expect(ctrl.level).toBeGreaterThan(0);
  });

  it("recording: pause ends the segment and transcribes it, play records on", async () => {
    const host = fakeHost();
    const ctrl = setup({ listen: "ptt" }, host);
    ctrl.latch();
    expect(FakeRecorder.live).toHaveLength(1);
    ctrl.pause();
    expect(FakeRecorder.live[0].state).toBe("inactive"); // the segment is closed
    await settle();
    expect(host.spoken).toEqual([]); // nothing is sent while paused
    ctrl.resume();
    expect(ctrl.paused).toBe(false);
    expect(FakeRecorder.live).toHaveLength(2); // the recording goes on
  });

  it("Pi thinks: an answer that arrives while paused is not read, play reads it", async () => {
    const host = fakeHost();
    const ctrl = setup({}, host, "waiting");
    ctrl.pause();
    ctrl.answered("Hallo");
    expect(ctrl.answerReady).toBe(true);
    expect(host.spoken).toEqual([]);
    ctrl.resume();
    await settle();
    expect(host.spoken).toEqual(["Hallo"]);
    expect(ctrl.answerReady).toBe(false);
  });

  it("speaking: pause holds the reading, play goes on at the same place", () => {
    const host = fakeHost();
    const ctrl = setup({}, host, "speaking");
    ctrl.pause();
    expect(host.events).toContain("pause");
    expect(ctrl.paused).toBe(true);
    ctrl.resume();
    expect(host.events).toContain("resume");
    expect(ctrl.paused).toBe(false);
  });
});

describe("the call: latching (push-to-talk)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T12:00:00Z"));
  });
  afterEach(() => vi.useRealTimers());

  it("latch records without holding, unlatch sends what was said", async () => {
    const host = fakeHost();
    const ctrl = setup({ listen: "ptt" }, host);
    ctrl.latch();
    expect(ctrl.latched).toBe(true);
    expect(ctrl.phase).toBe("recording");
    expect(ctrl.recordingSince).toBeGreaterThan(0);
    ctrl.unlatch();
    await settle();
    expect(host.sent).toEqual(["hallo"]);
    expect(ctrl.latched).toBe(false);
  });

  it("releasing the button does not end a latched recording", async () => {
    const host = fakeHost();
    const ctrl = setup({ listen: "ptt" }, host);
    ctrl.latch();
    ctrl.pttUp();
    await settle();
    expect(host.sent).toEqual([]);
    expect(ctrl.phase).toBe("recording");
  });

  it("is only there in push-to-talk", () => {
    const ctrl = setup({});
    ctrl.latch();
    expect(ctrl.latched).toBe(false);
  });
});

describe("the call: segments of a long recording", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T12:00:00Z"));
  });
  afterEach(() => vi.useRealTimers());

  it("cuts at a soft spot and sends the texts in order", async () => {
    const host = fakeHost();
    const ctrl = setup({ listen: "ptt" }, host);
    ctrl.latch();
    vi.advanceTimersByTime(61_000);
    level(ctrl, QUIET, 8); // a soft spot after about a minute
    expect(FakeRecorder.live).toHaveLength(2); // the next segment starts at once
    vi.advanceTimersByTime(121_000);
    level(ctrl, LOUD, 2); // talking on: cut at the latest after two minutes
    await settle();
    ctrl.unlatch();
    await settle();
    expect(host.sent).toEqual(["hallo hallo hallo"]);
  });

  it("keeps the order even when the first transcription is slow", async () => {
    const gate = { release: () => {} };
    const texts = ["eins", "zwei", "drei"];
    let n = 0;
    const host = fakeHost({
      transcribe: async () => {
        const i = n++;
        if (i === 0) await new Promise<void>((r) => (gate.release = r));
        return texts[i] ?? "";
      },
    });
    const ctrl = setup({ listen: "ptt" }, host);
    ctrl.latch();
    vi.advanceTimersByTime(61_000);
    level(ctrl, QUIET, 8);
    vi.advanceTimersByTime(61_000);
    level(ctrl, QUIET, 8);
    await settle();
    expect(ctrl.heard).toBe(""); // the first is still on the way
    gate.release();
    await settle();
    expect(ctrl.heard).toBe("eins zwei");
    ctrl.unlatch();
    await settle();
    expect(host.sent).toEqual(["eins zwei drei"]);
  });

  it("keeps what was said before a segment that failed", async () => {
    let n = 0;
    const host = fakeHost({
      transcribe: async () => {
        n++;
        if (n === 2) throw new Error("no service");
        return n === 1 ? "eins" : "drei";
      },
    });
    const ctrl = setup({ listen: "ptt" }, host);
    ctrl.latch();
    vi.advanceTimersByTime(61_000);
    level(ctrl, QUIET, 8);
    vi.advanceTimersByTime(61_000);
    level(ctrl, QUIET, 8);
    await settle();
    ctrl.hangUp();
    await settle();
    expect(host.drafted).toEqual(["eins"]);
    expect(host.sent).toEqual([]);
    expect(host.errors).toHaveLength(1);
  });

  it("hangs up while recording: what was said comes as a draft, not as a message", async () => {
    const host = fakeHost();
    const ctrl = setup({ listen: "ptt" }, host);
    ctrl.latch();
    ctrl.hangUp();
    await settle();
    expect(ctrl.phase).toBe("ended");
    expect(host.drafted).toEqual(["hallo"]);
    expect(host.sent).toEqual([]);
  });
});

describe("the call: 30 minutes and the 5 minutes to answer", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T12:00:00Z"));
  });
  afterEach(() => vi.useRealTimers());

  it("asks after 30 minutes and the recording goes on", async () => {
    const host = fakeHost();
    const ctrl = setup({ listen: "ptt" }, host);
    ctrl.latch();
    vi.advanceTimersByTime(ASK_AFTER_MS - 1000);
    inner(ctrl).tickClock();
    await settle();
    expect(host.asked).toEqual([]);
    vi.advanceTimersByTime(1000);
    inner(ctrl).tickClock();
    await settle();
    expect(host.asked).toEqual([QUESTION]);
    expect(host.drafted).toEqual([]);
  });

  it('"continue" asks again after another 30 minutes', async () => {
    const host = fakeHost();
    const ctrl = setup({ listen: "ptt" }, host);
    ctrl.latch();
    vi.advanceTimersByTime(ASK_AFTER_MS);
    inner(ctrl).tickClock();
    await settle();
    vi.advanceTimersByTime(ASK_AFTER_MS - 1000);
    inner(ctrl).tickClock();
    await settle();
    expect(host.asked).toHaveLength(1);
    vi.advanceTimersByTime(1000);
    inner(ctrl).tickClock();
    await settle();
    expect(host.asked).toHaveLength(2);
    expect(host.drafted).toEqual([]);
    expect(ctrl.phase).toBe("recording");
  });

  it("no answer in 5 minutes: the recording stops, is transcribed and lies as a draft", async () => {
    // nobody answers the question
    const host = fakeHost({
      ask: async (question) => {
        host.asked.push(question);
        await new Promise<CallAsk>(() => {});
        return "stop";
      },
    });
    const ctrl = setup({ listen: "ptt" }, host);
    ctrl.latch();
    vi.advanceTimersByTime(ASK_AFTER_MS);
    inner(ctrl).tickClock();
    await settle();
    expect(host.asked).toEqual([QUESTION]);
    vi.advanceTimersByTime(ASK_TIMEOUT_MS);
    inner(ctrl).tickClock();
    await settle();
    expect(host.drafted).toEqual(["hallo"]);
    expect(host.sent).toEqual([]);
    expect(ctrl.note.length).toBeGreaterThan(0);
    expect(ctrl.phase).toBe("listening"); // the call goes on, only the recording ended
    expect(ctrl.latched).toBe(false);
  });

  it("pause holds the clock: no question while the call is paused", async () => {
    const host = fakeHost();
    const ctrl = setup({ listen: "ptt" }, host);
    ctrl.latch();
    ctrl.pause();
    vi.advanceTimersByTime(2 * ASK_AFTER_MS);
    inner(ctrl).tickClock();
    await settle();
    expect(host.asked).toEqual([]);
  });
});
