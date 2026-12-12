// The call controller (call.ts) with a fake microphone, recorder and host: pause and play in every phase, locking
// push-to-talk, long recordings in segments, the "still there?" check (30 + 5 minutes, fake timers) and what happens
// to the text when a call is hung up, a segment fails or nobody answers.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CallController, type CallHost } from "./call";
import { setLang } from "./i18n";
import { playNotifySound } from "./notifySound";
import { LATCH_ANSWER_MS, LATCH_ASK_MS } from "./callSegments";

vi.mock("./wav", () => ({ toWav: (b: Blob) => Promise.resolve(b) }));
vi.mock("./notifySound", () => ({ playNotifySound: vi.fn() }));

const MIN = 60_000;
const QUIET = -65;
const LOUD = -25;

class FakeRecorder {
  static all: FakeRecorder[] = [];
  static isTypeSupported = () => true;
  state: "inactive" | "recording" = "inactive";
  mimeType = "audio/webm";
  ondataavailable: ((e: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  constructor(readonly stream: unknown) {
    FakeRecorder.all.push(this);
  }
  start() {
    this.state = "recording";
    this.ondataavailable?.({ data: new Blob([new Uint8Array(1200)]) });
  }
  stop() {
    this.state = "inactive";
    void Promise.resolve().then(() => this.onstop?.());
  }
}

class FakeWorklet {
  static last: FakeWorklet | null = null;
  port: { onmessage: ((e: { data: number }) => void) | null } = { onmessage: null };
  constructor() {
    FakeWorklet.last = this;
  }
  connect(x: unknown) {
    return x;
  }
  disconnect() {}
}

class FakeCtx {
  audioWorklet = { addModule: () => Promise.resolve() };
  destination = {};
  resume() {
    return Promise.resolve();
  }
  close() {
    return Promise.resolve();
  }
  createMediaStreamSource() {
    return { connect() {} };
  }
  createGain() {
    return { gain: { value: 1 }, connect: (x: unknown) => x };
  }
}

const flush = async () => {
  for (let i = 0; i < 40; i++) await Promise.resolve();
};

function rig(cfg: ConstructorParameters<typeof CallController>[0] = { listen: "auto", silenceMs: 1000 }) {
  const log = {
    sent: [] as string[],
    drafts: [] as { text: string; hint: string }[],
    errors: [] as string[],
    spoken: [] as string[],
    calls: [] as string[],
    failSegment: new Set<number>(),
    transcribed: 0,
  };
  let speaking: (() => void) | null = null;
  const host: CallHost = {
    send: (text) => {
      log.sent.push(text);
      return Promise.resolve(true);
    },
    transcribe: () => {
      const n = log.transcribed++;
      return log.failSegment.has(n) ? Promise.reject(new Error(`segment ${n}`)) : Promise.resolve(`seg${n}`);
    },
    speak: (text) => {
      log.spoken.push(text);
      return new Promise<void>((resolve) => (speaking = resolve));
    },
    stopSpeaking: () => {
      log.calls.push("stop");
      speaking?.();
    },
    pauseSpeaking: () => log.calls.push("pauseSpeech"),
    resumeSpeaking: () => log.calls.push("resumeSpeech"),
    draft: (text, hint) => log.drafts.push({ text, hint }),
    onChange: () => {},
    onError: (m) => log.errors.push(m),
  };
  const ctrl = new CallController(cfg, host);
  /** The microphone level for `ms`, 50 ms at a time like the audio worklet */
  const level = (db: number, ms: number) => {
    for (let t = 0; t < ms; t += 50) {
      vi.advanceTimersByTime(50);
      FakeWorklet.last?.port.onmessage?.({ data: db });
    }
  };
  /** One utterance in auto mode: speech, then the pause that ends it */
  const say = (ms = 1000) => {
    level(LOUD, ms);
    level(QUIET, 1100);
  };
  return { ctrl, log, level, say, finishSpeech: () => speaking?.() };
}

async function started(cfg?: ConstructorParameters<typeof CallController>[0]) {
  const r = rig(cfg);
  await r.ctrl.start();
  r.level(QUIET, 600); // the first half second measures the room
  return r;
}

const openRecorders = () => FakeRecorder.all.filter((r) => r.state === "recording").length;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(0);
  FakeRecorder.all = [];
  FakeWorklet.last = null;
  vi.mocked(playNotifySound).mockClear();
  setLang("en");
  vi.stubGlobal("window", { AudioContext: FakeCtx, setInterval, clearInterval });
  vi.stubGlobal("navigator", {
    mediaDevices: { getUserMedia: () => Promise.resolve({ getTracks: () => [{ stop() {} }] }) },
  });
  vi.stubGlobal("MediaRecorder", FakeRecorder);
  vi.stubGlobal("AudioWorkletNode", FakeWorklet);
  vi.stubGlobal(
    "FileReader",
    class {
      result = "data:audio/webm;base64,AAAA";
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      readAsDataURL() {
        void Promise.resolve().then(() => this.onload?.());
      }
    },
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("a call without pause", () => {
  it("listens, records an utterance, transcribes it and sends the text", async () => {
    const { ctrl, log, say } = await started();
    expect(ctrl.phase).toBe("listening");
    say();
    expect(ctrl.phase).toBe("transcribing");
    await flush();
    expect(log.sent).toEqual(["seg0"]);
    expect(ctrl.phase).toBe("waiting");
  });

  it("answer is read aloud, then it listens again", async () => {
    const { ctrl, log, say, finishSpeech } = await started();
    say();
    await flush();
    ctrl.answered("Hello there");
    expect(log.spoken).toEqual(["Hello there"]);
    expect(ctrl.phase).toBe("speaking");
    finishSpeech();
    await flush();
    expect(ctrl.phase).toBe("listening");
  });
});

describe("pause and play in every phase", () => {
  it("while listening: the microphone is ignored until play", async () => {
    const { ctrl, level } = await started();
    ctrl.pause();
    expect(ctrl.paused).toBe(true);
    expect(openRecorders()).toBe(0);
    level(LOUD, 1000);
    expect(ctrl.phase).toBe("listening"); // not heard
    expect(ctrl.level).toBe(0);
    ctrl.resume();
    expect(ctrl.paused).toBe(false);
    expect(openRecorders()).toBe(1);
    level(LOUD, 500);
    expect(ctrl.phase).toBe("recording");
  });

  it("while recording: stands still, the clock stops, play goes on, the text is sent in order at the end", async () => {
    const { ctrl, log, level } = await started();
    level(LOUD, 3000);
    expect(ctrl.phase).toBe("recording");
    const said = ctrl.recordedMs; // the detection needs 150 ms of speech before it starts
    expect(said).toBe(2850);
    ctrl.pause();
    expect(openRecorders()).toBe(0);
    vi.advanceTimersByTime(20_000);
    expect(ctrl.recordedMs).toBe(said);
    await flush();
    expect(log.transcribed).toBe(1); // what was said so far is understood while paused
    expect(log.sent).toEqual([]);
    ctrl.resume();
    expect(openRecorders()).toBe(1);
    level(LOUD, 2000);
    expect(ctrl.recordedMs).toBe(said + 2000);
    level(QUIET, 1100); // the end of what was said
    await flush();
    expect(log.sent).toEqual(["seg0 seg1"]);
  });

  it("while Pi thinks: the answer is held, play reads it", async () => {
    const { ctrl, log, say } = await started();
    say();
    await flush();
    expect(ctrl.phase).toBe("waiting");
    ctrl.pause();
    ctrl.answered("The answer");
    expect(log.spoken).toEqual([]);
    expect(ctrl.answerHeld).toBe(true);
    ctrl.resume();
    expect(log.spoken).toEqual(["The answer"]);
    expect(ctrl.answerHeld).toBe(false);
    expect(ctrl.phase).toBe("speaking");
  });

  it("while Pi thinks: play before the answer arrives reads it when it comes", async () => {
    const { ctrl, log, say } = await started();
    say();
    await flush();
    ctrl.pause();
    ctrl.resume();
    expect(log.spoken).toEqual([]);
    ctrl.answered("Late answer");
    expect(log.spoken).toEqual(["Late answer"]);
  });

  it("while the answer is read: the reading holds at its place and goes on there", async () => {
    const { ctrl, log, say, finishSpeech } = await started();
    say();
    await flush();
    ctrl.answered("Long answer");
    ctrl.pause();
    expect(log.calls).toEqual(["pauseSpeech"]);
    expect(ctrl.phase).toBe("speaking");
    ctrl.resume();
    expect(log.calls).toEqual(["pauseSpeech", "resumeSpeech"]);
    finishSpeech();
    await flush();
    expect(ctrl.phase).toBe("listening");
  });

  it("while the text is understood: the answer is held as well", async () => {
    const { ctrl, log, level } = await started();
    level(LOUD, 1000);
    level(QUIET, 1100);
    expect(ctrl.phase).toBe("transcribing");
    ctrl.pause();
    await flush(); // sent while paused: pausing does not stop the sending
    expect(log.sent).toEqual(["seg0"]);
    ctrl.answered("Answer");
    expect(log.spoken).toEqual([]);
    ctrl.resume();
    expect(log.spoken).toEqual(["Answer"]);
  });

  it("pause and play do nothing before the call started or after it ended", async () => {
    const r = rig();
    r.ctrl.pause();
    expect(r.ctrl.paused).toBe(false);
    await r.ctrl.start();
    r.ctrl.hangUp();
    r.ctrl.pause();
    expect(r.ctrl.paused).toBe(false);
  });
});

describe("hang up", () => {
  it("while recording: what was said becomes a draft, nothing is sent, the microphone is released", async () => {
    const { ctrl, log, level } = await started();
    level(LOUD, 2000);
    ctrl.hangUp();
    expect(ctrl.phase).toBe("ended");
    expect(openRecorders()).toBe(0);
    await flush();
    expect(log.sent).toEqual([]);
    expect(log.drafts).toHaveLength(1);
    expect(log.drafts[0]!.text).toBe("seg0");
    expect(log.drafts[0]!.hint).toContain("input field");
  });

  it("while paused in a recording: the segments so far become the draft", async () => {
    const { ctrl, log, level } = await started();
    level(LOUD, 2000);
    ctrl.pause();
    ctrl.hangUp();
    await flush();
    expect(log.drafts.map((d) => d.text)).toEqual(["seg0"]);
    expect(log.sent).toEqual([]);
  });

  it("while the text is understood: it is kept as a draft instead of being lost", async () => {
    const { ctrl, log, level } = await started();
    level(LOUD, 1000);
    level(QUIET, 1100);
    expect(ctrl.phase).toBe("transcribing");
    ctrl.hangUp();
    await flush();
    expect(log.sent).toEqual([]);
    expect(log.drafts.map((d) => d.text)).toEqual(["seg0"]);
  });

  it("while listening or while Pi thinks: no draft; reading stops", async () => {
    const a = await started();
    a.ctrl.hangUp();
    await flush();
    expect(a.log.drafts).toEqual([]);
    const b = await started();
    b.say();
    await flush();
    b.ctrl.hangUp(); // Pi thinks: it finishes its answer in the session, the call just ends
    expect(b.log.drafts).toEqual([]);
    expect(b.log.calls).toContain("stop");
  });
});

describe("locking push-to-talk", () => {
  const ptt = { listen: "ptt" as const };

  it("holding talks and releasing sends, as before", async () => {
    const { ctrl, log, level } = await started(ptt);
    ctrl.pttDown();
    expect(ctrl.phase).toBe("recording");
    level(LOUD, 1000);
    ctrl.pttUp();
    await flush();
    expect(log.sent).toEqual(["seg0"]);
  });

  it("🔒 lets go of the button; 🔒 again sends", async () => {
    const { ctrl, log, level } = await started(ptt);
    ctrl.latch();
    expect(ctrl.latched).toBe(true);
    expect(ctrl.phase).toBe("recording");
    level(LOUD, 2000);
    expect(log.sent).toEqual([]);
    ctrl.unlatch();
    expect(ctrl.latched).toBe(false);
    await flush();
    expect(log.sent).toEqual(["seg0"]);
  });

  it("a held button can be locked, releasing it then does not send", async () => {
    const { ctrl, log, level } = await started(ptt);
    ctrl.pttDown();
    ctrl.latch();
    ctrl.pttUp();
    level(LOUD, 1000);
    expect(ctrl.phase).toBe("recording");
    await flush();
    expect(log.sent).toEqual([]);
  });

  it("the talk button ends a locked recording and sends it", async () => {
    const { ctrl, log, level } = await started(ptt);
    ctrl.latch();
    level(LOUD, 1000);
    ctrl.pttDown();
    ctrl.pttUp();
    await flush();
    expect(log.sent).toEqual(["seg0"]);
    expect(ctrl.latched).toBe(false);
  });

  it("is only for push-to-talk and not while paused", async () => {
    const a = await started();
    a.ctrl.latch();
    expect(a.ctrl.latched).toBe(false);
    const b = await started(ptt);
    b.ctrl.pause();
    b.ctrl.latch();
    expect(b.ctrl.latched).toBe(false);
  });

  it("the mode is not switched in the middle of a recording", async () => {
    const { ctrl, level } = await started(ptt);
    ctrl.latch();
    level(LOUD, 500);
    ctrl.setMode("auto");
    expect(ctrl.mode).toBe("ptt");
    expect(ctrl.phase).toBe("recording");
  });
});

describe("long recordings in segments", () => {
  const ptt = { listen: "ptt" as const };

  /** 7 s of speech, 1 s of quiet, again and again */
  function talk(level: (db: number, ms: number) => void, minutes: number) {
    for (let i = 0; i < (minutes * MIN) / 8000; i++) {
      level(LOUD, 7000);
      level(QUIET, 1000);
    }
  }

  it("cuts about every minute while recording and transcribes in the background", async () => {
    const { ctrl, log, level } = await started(ptt);
    ctrl.latch();
    talk(level, 5);
    await flush();
    // 5 minutes: segments of one to two minutes were understood before the end
    expect(log.transcribed).toBeGreaterThanOrEqual(2);
    expect(log.transcribed).toBeLessThanOrEqual(5);
    const before = log.transcribed;
    expect(log.sent).toEqual([]);
    ctrl.unlatch();
    await flush();
    expect(log.transcribed).toBe(before + 1); // the last piece
    const words = log.sent[0]!.split(" ");
    expect(words).toEqual(Array.from({ length: words.length }, (_, i) => `seg${i}`)); // in order
  });

  it("a failing segment: the text before it is kept as a draft, nothing is sent", async () => {
    const { ctrl, log, level } = await started(ptt);
    log.failSegment.add(2);
    ctrl.latch();
    talk(level, 5);
    ctrl.unlatch();
    await flush();
    expect(log.sent).toEqual([]);
    expect(log.drafts.map((d) => d.text)).toEqual(["seg0 seg1"]);
    expect(log.drafts[0]!.hint).toContain("up to there");
    expect(log.errors).toEqual(["segment 2"]);
    expect(ctrl.phase).toBe("listening");
  });

  it("auto mode: a long speech is cut as well and sent as one message at its end", async () => {
    const { ctrl, log, level } = await started({ listen: "auto", silenceMs: 1500 });
    talk(level, 4);
    level(QUIET, 2000);
    await flush();
    expect(ctrl.phase).toBe("waiting");
    expect(log.sent).toHaveLength(1);
    expect(log.sent[0]!.split(" ").length).toBeGreaterThanOrEqual(3);
  });

  it("pause ends a segment: nothing recorded in the pause", async () => {
    const { ctrl, log, level } = await started(ptt);
    ctrl.latch();
    level(LOUD, 5000);
    ctrl.pause();
    vi.advanceTimersByTime(10 * MIN);
    ctrl.resume();
    level(LOUD, 5000);
    ctrl.unlatch();
    await flush();
    expect(log.sent).toEqual(["seg0 seg1"]);
    expect(FakeRecorder.all).toHaveLength(2); // one before the pause, a new one after it
  });
});

describe('the "still there?" check of a locked recording (30 + 5 minutes)', () => {
  const ptt = { listen: "ptt" as const };

  /** Level every second like a person talking, so segments are cut on the way */
  function record(level: (db: number, ms: number) => void, ms: number) {
    for (let t = 0; t < ms; t += 1000) level(t % 8000 < 7000 ? LOUD : QUIET, 1000);
  }

  it("asks after 30 minutes with a soft tone, not before", async () => {
    const { ctrl, level } = await started(ptt);
    ctrl.latch();
    record(level, LATCH_ASK_MS - 1000);
    expect(ctrl.asking).toBe(false);
    expect(playNotifySound).not.toHaveBeenCalled();
    record(level, 1000);
    expect(ctrl.asking).toBe(true);
    expect(playNotifySound).toHaveBeenCalledTimes(1);
    expect(vi.mocked(playNotifySound).mock.calls[0]![0]).toBe("soft");
    expect(ctrl.phase).toBe("recording");
  });

  it("Continue: the recording goes on and asks again 30 minutes later", async () => {
    const { ctrl, level } = await started(ptt);
    ctrl.latch();
    record(level, LATCH_ASK_MS + 2 * MIN);
    ctrl.answerLatch(true);
    expect(ctrl.asking).toBe(false);
    record(level, LATCH_ASK_MS - 1000);
    expect(ctrl.asking).toBe(false);
    record(level, 1000);
    expect(ctrl.asking).toBe(true);
    expect(playNotifySound).toHaveBeenCalledTimes(2);
  });

  it("End: the recording ends and is sent", async () => {
    const { ctrl, log, level } = await started(ptt);
    ctrl.latch();
    record(level, LATCH_ASK_MS);
    ctrl.answerLatch(false);
    await flush();
    expect(log.sent).toHaveLength(1);
    expect(log.drafts).toEqual([]);
    expect(ctrl.latched).toBe(false);
  });

  it("no answer within 5 minutes: it stops, the text is a draft, nothing is sent, the call goes on", async () => {
    const { ctrl, log, level } = await started(ptt);
    ctrl.latch();
    record(level, LATCH_ASK_MS);
    expect(ctrl.asking).toBe(true);
    vi.advanceTimersByTime(LATCH_ANSWER_MS - 1);
    expect(ctrl.phase).toBe("recording");
    vi.advanceTimersByTime(1);
    await flush();
    expect(ctrl.asking).toBe(false);
    expect(ctrl.latched).toBe(false);
    expect(ctrl.phase).toBe("listening");
    expect(log.sent).toEqual([]);
    expect(log.drafts).toHaveLength(1);
    expect(log.drafts[0]!.hint).toBe("Recording ended – the text is in the input field");
    expect(log.drafts[0]!.text.split(" ")[0]).toBe("seg0");
  });

  it("the 30 minutes count only while the recording runs", async () => {
    const { ctrl, level } = await started(ptt);
    ctrl.latch();
    record(level, 20 * MIN);
    ctrl.pause();
    vi.advanceTimersByTime(3 * 60 * MIN);
    expect(ctrl.asking).toBe(false);
    ctrl.resume();
    record(level, 10 * MIN - 1000);
    expect(ctrl.asking).toBe(false);
    record(level, 1000);
    expect(ctrl.asking).toBe(true);
  });

  it("a locked recording that is sent before 30 minutes never asks", async () => {
    const { ctrl, level } = await started(ptt);
    ctrl.latch();
    record(level, 10 * MIN);
    ctrl.unlatch();
    await flush();
    vi.advanceTimersByTime(2 * LATCH_ASK_MS);
    expect(ctrl.asking).toBe(false);
    expect(playNotifySound).not.toHaveBeenCalled();
  });
});
