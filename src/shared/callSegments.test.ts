import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from "vitest";
import type { CallPhase } from "./call";
import {
  draftOnHangUp,
  formatClock,
  joinDraft,
  LATCH_ANSWER_MS,
  LATCH_ASK_MS,
  LatchWatch,
  latchTimes,
  pauseEffect,
  RecordingClock,
  resumeEffect,
  SEGMENT_HARD_MS,
  SEGMENT_SOFT_MS,
  SegmentCutter,
  SegmentQueue,
  shouldCutSegment,
} from "./callSegments";

const MIN = 60_000;
const PHASES: CallPhase[] = ["listening", "recording", "transcribing", "waiting", "speaking"];
const NONE = { ignoreMic: false, holdRecording: false, holdAnswer: false, pauseSpeech: false };

describe("pause, play and hang up in each phase (table of spec 2.4)", () => {
  it("pause: one thing per phase", () => {
    expect(pauseEffect("listening")).toEqual({ ...NONE, ignoreMic: true });
    expect(pauseEffect("recording")).toEqual({ ...NONE, holdRecording: true });
    expect(pauseEffect("transcribing")).toEqual({ ...NONE, holdAnswer: true });
    expect(pauseEffect("waiting")).toEqual({ ...NONE, holdAnswer: true });
    expect(pauseEffect("speaking")).toEqual({ ...NONE, pauseSpeech: true });
  });

  it("pause does nothing while the call starts or is over", () => {
    expect(pauseEffect("starting")).toEqual(NONE);
    expect(pauseEffect("ended")).toEqual(NONE);
  });

  it("every phase is covered by pause, and play undoes exactly that", () => {
    for (const phase of PHASES) {
      const p = pauseEffect(phase);
      expect(Object.values(p).filter(Boolean)).toHaveLength(1);
      const r = resumeEffect(phase, true);
      expect(r.listenAgain).toBe(p.ignoreMic);
      expect(r.continueRecording).toBe(p.holdRecording);
      expect(r.resumeSpeech).toBe(p.pauseSpeech);
      expect(r.readHeldAnswer).toBe(phase !== "recording" && phase !== "speaking");
    }
  });

  it("play reads a held answer only if one has arrived", () => {
    expect(resumeEffect("waiting", true).readHeldAnswer).toBe(true);
    expect(resumeEffect("waiting", false).readHeldAnswer).toBe(false);
    expect(resumeEffect("recording", true).readHeldAnswer).toBe(false);
  });

  it("hang up keeps what was said as a draft while recording and while it is understood", () => {
    expect(PHASES.filter(draftOnHangUp)).toEqual(["recording", "transcribing"]);
    expect(draftOnHangUp("ended")).toBe(false);
  });
});

describe("latchTimes", () => {
  it("is 30 + 5 minutes, shortened by the dev switch", () => {
    expect(latchTimes(null)).toEqual([LATCH_ASK_MS, LATCH_ANSWER_MS]);
    expect(latchTimes("abc")).toEqual([LATCH_ASK_MS, LATCH_ANSWER_MS]);
    expect(latchTimes("500")).toEqual([LATCH_ASK_MS, LATCH_ANSWER_MS]);
    expect(latchTimes("60000")).toEqual([60_000, 10_000]);
  });
});

describe("joinDraft", () => {
  it("appends with a space, or directly after white space", () => {
    expect(joinDraft("", "hello")).toBe("hello");
    expect(joinDraft("first", "second")).toBe("first second");
    expect(joinDraft("first ", "second")).toBe("first second");
    expect(joinDraft("first\n", "second")).toBe("first\nsecond");
  });
});

describe("shouldCutSegment", () => {
  it("never before a minute", () => expect(shouldCutSegment(SEGMENT_SOFT_MS - 1, 10_000)).toBe(false));
  it("after a minute only in a quiet moment (300 ms)", () => {
    expect(shouldCutSegment(SEGMENT_SOFT_MS, 299)).toBe(false);
    expect(shouldCutSegment(SEGMENT_SOFT_MS, 300)).toBe(true);
    expect(shouldCutSegment(90_000, 0)).toBe(false);
  });
  it("at the latest after two minutes", () => {
    expect(shouldCutSegment(SEGMENT_HARD_MS - 1, 0)).toBe(false);
    expect(shouldCutSegment(SEGMENT_HARD_MS, 0)).toBe(true);
  });
});

describe("SegmentCutter", () => {
  it("cuts at the first quiet moment after a minute", () => {
    const c = new SegmentCutter();
    c.begin(0);
    for (let t = 0; t < 61_000; t += 100) expect(c.tick(t, true)).toBeNull(); // talking all the time
    expect(c.tick(61_000, true)).toBeNull(); // 61 s, but not quiet
    expect(c.tick(61_200, false)).toBeNull(); // quiet for 200 ms only
    expect(c.tick(61_300, false)).toEqual({ ms: 61_300, hadSpeech: true });
    expect(c.tick(61_400, false)).toBeNull(); // the next segment has begun
  });

  it("cuts after two minutes even while talking", () => {
    const c = new SegmentCutter();
    c.begin(1_000);
    let cut = null;
    let at = 0;
    for (let t = 1_000; t <= 200_000 && !cut; t += 100) {
      cut = c.tick(t, true);
      at = t;
    }
    expect(at).toBe(1_000 + SEGMENT_HARD_MS);
    expect(cut).toEqual({ ms: SEGMENT_HARD_MS, hadSpeech: true });
  });

  it("a segment of pure silence says so", () => {
    const c = new SegmentCutter();
    c.begin(0);
    expect(c.tick(SEGMENT_SOFT_MS + 1_000, false)).toEqual({ ms: SEGMENT_SOFT_MS + 1_000, hadSpeech: false });
  });

  it("pause ends the segment, the next one counts from the resume", () => {
    const c = new SegmentCutter();
    c.begin(0);
    c.tick(10_000, true);
    expect(c.cut(20_000)).toEqual({ ms: 20_000, hadSpeech: true });
    c.begin(500_000); // resumed much later
    expect(c.tick(500_000 + 59_000, false)).toBeNull();
    expect(c.tick(500_000 + 61_000, false)).toEqual({ ms: 61_000, hadSpeech: false });
  });

  it("a 30 minute recording ends up in segments of one to two minutes", () => {
    const c = new SegmentCutter();
    c.begin(0);
    const cuts: number[] = [];
    // speech in bursts of 7 s with 1 s gaps
    for (let t = 0; t <= 30 * MIN; t += 100) {
      const cut = c.tick(t, t % 8_000 < 7_000);
      if (cut) cuts.push(cut.ms);
    }
    cuts.push(c.cut(30 * MIN).ms);
    expect(cuts.reduce((a, b) => a + b, 0)).toBe(30 * MIN);
    expect(cuts.length).toBeGreaterThanOrEqual(15);
    expect(cuts.length).toBeLessThanOrEqual(30);
    for (const ms of cuts.slice(0, -1)) {
      expect(ms).toBeGreaterThanOrEqual(SEGMENT_SOFT_MS);
      expect(ms).toBeLessThanOrEqual(SEGMENT_HARD_MS);
    }
  });
});

describe("SegmentQueue", () => {
  /** A transcription that finishes when the test says so */
  function later() {
    const waiting: Array<(v: string) => void> = [];
    const fails: Array<(e: unknown) => void> = [];
    const transcribe = vi.fn(
      (_a: string, i: number) =>
        new Promise<string>((res, rej) => {
          waiting[i] = res;
          fails[i] = rej;
        }),
    );
    return {
      transcribe,
      ok: (i: number, text: string) => waiting[i]!(text),
      fail: (i: number, e: unknown) => fails[i]!(e),
    };
  }

  it("starts transcribing at once and puts the texts together in the order said", async () => {
    const q = later();
    const queue = new SegmentQueue(q.transcribe);
    expect(queue.add("a")).toBe(0);
    expect(queue.add("b")).toBe(1);
    expect(queue.add("c")).toBe(2);
    expect(q.transcribe).toHaveBeenCalledTimes(3); // all running in the background
    const result = queue.finish();
    // finished in the wrong order
    q.ok(2, "third");
    q.ok(0, "first");
    q.ok(1, "second");
    expect(await result).toEqual({ text: "first second third", failedAt: null });
  });

  it("keeps the text before a failing segment and says which one failed", async () => {
    const q = later();
    const queue = new SegmentQueue(q.transcribe);
    queue.add("a");
    queue.add("b");
    queue.add("c");
    const err = new Error("network");
    q.ok(0, "first");
    q.ok(1, "second");
    q.fail(2, err);
    expect(await queue.finish()).toEqual({ text: "first second", failedAt: 2, error: err });
  });

  it("a failure in the middle stops the text there", async () => {
    const q = later();
    const queue = new SegmentQueue(q.transcribe);
    queue.add("a");
    queue.add("b");
    queue.add("c");
    q.ok(0, "first");
    q.fail(1, "boom");
    q.ok(2, "third");
    expect(await queue.finish()).toEqual({ text: "first", failedAt: 1, error: "boom" });
  });

  it("a failure of the first segment gives an empty text", async () => {
    const queue = new SegmentQueue(() => Promise.reject(new Error("x")));
    queue.add("a");
    const r = await queue.finish();
    expect(r.text).toBe("");
    expect(r.failedAt).toBe(0);
  });

  it("a transcription that throws at once counts as a failure", async () => {
    const queue = new SegmentQueue((): Promise<string> => {
      throw new Error("sync");
    });
    queue.add("a");
    expect((await queue.finish()).failedAt).toBe(0);
  });

  it("skips empty texts and trims", async () => {
    const texts = ["  hello ", "", "world  "];
    const queue = new SegmentQueue((_a: number, i: number) => Promise.resolve(texts[i]!));
    texts.forEach((_t, i) => queue.add(i));
    expect(await queue.finish()).toEqual({ text: "hello world", failedAt: null });
  });

  it("an empty recording, clear() and a queue that is empty after finish()", async () => {
    const queue = new SegmentQueue(() => Promise.resolve("x"));
    expect(await queue.finish()).toEqual({ text: "", failedAt: null });
    queue.add(1);
    queue.clear();
    expect(queue.count).toBe(0);
    expect((await queue.finish()).text).toBe("");
    queue.add(1);
    expect((await queue.finish()).text).toBe("x");
    expect(queue.count).toBe(0);
  });
});

describe("RecordingClock and formatClock", () => {
  it("formats minutes and seconds, hours from 60 minutes", () => {
    expect(formatClock(0)).toBe("00:00");
    expect(formatClock(134_000)).toBe("02:14");
    expect(formatClock(59_999)).toBe("00:59");
    expect(formatClock(3_599_000)).toBe("59:59");
    expect(formatClock(3_600_000)).toBe("1:00:00");
    expect(formatClock(3_725_000)).toBe("1:02:05");
    expect(formatClock(-5)).toBe("00:00");
  });

  it("counts only the time the recording runs", () => {
    const c = new RecordingClock();
    c.start(1_000);
    expect(c.elapsed(11_000)).toBe(10_000);
    c.pause(11_000);
    expect(c.running).toBe(false);
    expect(c.elapsed(500_000)).toBe(10_000);
    c.resume(500_000);
    expect(c.elapsed(505_000)).toBe(15_000);
    c.pause(505_000);
    c.pause(600_000); // twice does no harm
    expect(c.elapsed(700_000)).toBe(15_000);
  });

  it("resume without start does nothing; stop resets", () => {
    const c = new RecordingClock();
    c.resume(5);
    expect(c.running).toBe(false);
    c.start(0);
    c.stop();
    c.resume(10);
    expect(c.elapsed(20)).toBe(0);
  });
});

describe("LatchWatch (30 + 5 minutes, fake timers)", () => {
  let ask: Mock<() => void>;
  let timeout: Mock<() => void>;
  let end: Mock<() => void>;
  let watch: LatchWatch;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    ask = vi.fn<() => void>();
    timeout = vi.fn<() => void>();
    end = vi.fn<() => void>();
    watch = new LatchWatch({ ask, timeout, end });
  });
  afterEach(() => vi.useRealTimers());

  it("is quiet for 30 minutes, then asks once", () => {
    watch.start();
    vi.advanceTimersByTime(LATCH_ASK_MS - 1);
    expect(ask).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(ask).toHaveBeenCalledTimes(1);
    expect(watch.asking).toBe(true);
    vi.advanceTimersByTime(LATCH_ANSWER_MS - 1);
    expect(ask).toHaveBeenCalledTimes(1);
    expect(timeout).not.toHaveBeenCalled();
  });

  it("no answer within 5 minutes: timeout once, nothing else after", () => {
    watch.start();
    vi.advanceTimersByTime(LATCH_ASK_MS + LATCH_ANSWER_MS - 1);
    expect(timeout).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(timeout).toHaveBeenCalledTimes(1);
    expect(watch.asking).toBe(false);
    vi.advanceTimersByTime(10 * 60 * MIN);
    expect(timeout).toHaveBeenCalledTimes(1);
    expect(ask).toHaveBeenCalledTimes(1);
    expect(end).not.toHaveBeenCalled();
  });

  it("Continue: the next question comes 30 minutes after the answer, and the timeout is off", () => {
    watch.start();
    vi.advanceTimersByTime(LATCH_ASK_MS + 2 * MIN); // question open for 2 minutes
    watch.answer(true);
    expect(watch.asking).toBe(false);
    vi.advanceTimersByTime(LATCH_ANSWER_MS * 2); // the old 5 minute timer must not fire
    expect(timeout).not.toHaveBeenCalled();
    vi.advanceTimersByTime(LATCH_ASK_MS - LATCH_ANSWER_MS * 2 - 1);
    expect(ask).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    expect(ask).toHaveBeenCalledTimes(2);
    watch.answer(true);
    vi.advanceTimersByTime(LATCH_ASK_MS);
    expect(ask).toHaveBeenCalledTimes(3);
  });

  it("End: ends the recording and nothing fires later", () => {
    watch.start();
    vi.advanceTimersByTime(LATCH_ASK_MS);
    watch.answer(false);
    expect(end).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(2 * LATCH_ASK_MS);
    expect(timeout).not.toHaveBeenCalled();
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it("an answer without an open question is ignored", () => {
    watch.start();
    watch.answer(false);
    watch.answer(true);
    expect(end).not.toHaveBeenCalled();
    vi.advanceTimersByTime(LATCH_ASK_MS);
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it("releasing the latch before 30 minutes cancels everything; a new latch starts fresh", () => {
    watch.start();
    vi.advanceTimersByTime(20 * MIN);
    watch.stop();
    vi.advanceTimersByTime(60 * MIN);
    expect(ask).not.toHaveBeenCalled();
    watch.start();
    vi.advanceTimersByTime(LATCH_ASK_MS - 1);
    expect(ask).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it("releasing the latch while the question is open cancels the timeout", () => {
    watch.start();
    vi.advanceTimersByTime(LATCH_ASK_MS);
    watch.stop();
    vi.advanceTimersByTime(LATCH_ANSWER_MS * 2);
    expect(timeout).not.toHaveBeenCalled();
    expect(watch.asking).toBe(false);
  });

  it("pause stops the count of the 30 minutes, play goes on with what was left", () => {
    watch.start();
    vi.advanceTimersByTime(20 * MIN);
    watch.pause();
    vi.advanceTimersByTime(3 * 60 * MIN); // paused for three hours
    expect(ask).not.toHaveBeenCalled();
    watch.resume();
    vi.advanceTimersByTime(10 * MIN - 1);
    expect(ask).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it("pause and play twice in a row do no harm", () => {
    watch.start();
    vi.advanceTimersByTime(5 * MIN);
    watch.pause();
    watch.pause();
    vi.advanceTimersByTime(MIN);
    watch.resume();
    watch.resume();
    vi.advanceTimersByTime(25 * MIN);
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it("while the question is open, time runs on even when paused: no answer still ends it", () => {
    watch.start();
    vi.advanceTimersByTime(LATCH_ASK_MS);
    watch.pause();
    vi.advanceTimersByTime(LATCH_ANSWER_MS);
    expect(timeout).toHaveBeenCalledTimes(1);
  });

  it("start twice does not restart the count", () => {
    watch.start();
    vi.advanceTimersByTime(10 * MIN);
    watch.start();
    vi.advanceTimersByTime(20 * MIN);
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it("an answer given inside the ask hook works", () => {
    const w = new LatchWatch({ ask: () => w.answer(true), timeout, end });
    w.start();
    vi.advanceTimersByTime(LATCH_ASK_MS * 2 + LATCH_ANSWER_MS * 2);
    expect(timeout).not.toHaveBeenCalled();
  });
});
