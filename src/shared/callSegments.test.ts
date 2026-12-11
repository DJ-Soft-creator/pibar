// Tests for the pure parts of a long call (callSegments.ts): when a recording is cut, the texts of the segments in
// order, the running time, what pause holds in which phase, and the 30-minute question with its 5-minute timeout.
import { describe, expect, it } from "vitest";
import {
  ASK_AFTER_MS,
  ASK_TIMEOUT_MS,
  formatDuration,
  pausePart,
  Quiet,
  RecordingClock,
  segmentCut,
  SegmentText,
} from "./callSegments";

/** Loud (speech) and quiet (below the noise floor of the room, -60 + margin) levels */
const LOUD = -20;
const QUIET = -70;

describe("segmentCut", () => {
  it("cuts at a soft spot after about a minute", () => {
    expect(segmentCut(59_000, 5_000)).toBeNull();
    expect(segmentCut(61_000, 0)).toBeNull(); // still talking
    expect(segmentCut(61_000, 299)).toBeNull();
    expect(segmentCut(61_000, 300)).toBe("quiet");
  });
  it("cuts even in the middle of a sentence at the latest after two minutes", () => {
    expect(segmentCut(119_000, 0)).toBeNull();
    expect(segmentCut(120_000, 0)).toBe("max");
    expect(segmentCut(300_000, 0)).toBe("max");
  });
});

describe("Quiet", () => {
  it("counts unbroken quiet and starts again with speech", () => {
    const q = new Quiet();
    expect(q.feed(QUIET, 100, -60)).toBe(100);
    expect(q.feed(QUIET, 200, -60)).toBe(300);
    expect(q.feed(LOUD, 50, -60)).toBe(0);
    expect(q.feed(QUIET, 50, -60)).toBe(50);
    q.reset();
    expect(q.feed(QUIET, 50, -60)).toBe(50);
  });
});

describe("SegmentText", () => {
  it("keeps the texts in the order in which they were spoken, however the transcription ends", () => {
    const s = new SegmentText();
    const a = s.push();
    const b = s.push();
    s.done(b, "zwei");
    expect(s.text).toBe(""); // the first is still on the way
    s.done(a, "eins");
    expect(s.text).toBe("eins zwei");
  });
  it("keeps what was transcribed before a segment that failed", () => {
    const s = new SegmentText();
    s.done(s.push(), "eins");
    s.failed(s.push());
    s.done(s.push(), "drei");
    expect(s.text).toBe("eins");
  });
  it("skips segments without speech and can be started again", () => {
    const s = new SegmentText();
    s.done(s.push(), "  ");
    s.done(s.push(), "zwei");
    expect(s.text).toBe("zwei");
    s.clear();
    expect(s.text).toBe("");
  });
});

describe("formatDuration", () => {
  it("is mm:ss", () => {
    expect(formatDuration(0)).toBe("00:00");
    expect(formatDuration(9_000)).toBe("00:09");
    expect(formatDuration(125_000)).toBe("02:05");
    expect(formatDuration(30 * 60_000)).toBe("30:00");
  });
});

describe("pausePart", () => {
  it("holds what the phase does (table 2.4)", () => {
    expect(pausePart("starting")).toBe("mic");
    expect(pausePart("listening")).toBe("mic");
    expect(pausePart("recording")).toBe("recording");
    expect(pausePart("transcribing")).toBe("answer");
    expect(pausePart("waiting")).toBe("answer");
    expect(pausePart("speaking")).toBe("speech");
    expect(pausePart("ended")).toBeNull();
  });
});

describe("RecordingClock", () => {
  it("asks after 30 minutes and ends after 5 minutes without an answer", () => {
    const c = new RecordingClock();
    c.start(0);
    expect(c.due(ASK_AFTER_MS - 1)).toBeNull();
    expect(c.due(ASK_AFTER_MS)).toBe("ask");
    c.shown(ASK_AFTER_MS);
    expect(c.due(ASK_AFTER_MS + ASK_TIMEOUT_MS - 1)).toBeNull();
    expect(c.due(ASK_AFTER_MS + ASK_TIMEOUT_MS)).toBe("timeout");
  });
  it('"continue" asks again after another 30 minutes and the running time goes on', () => {
    const c = new RecordingClock();
    c.start(0);
    c.shown(ASK_AFTER_MS);
    c.continued(ASK_AFTER_MS);
    expect(c.due(2 * ASK_AFTER_MS - 1)).toBeNull();
    expect(c.due(2 * ASK_AFTER_MS)).toBe("ask");
    expect(c.elapsed(2 * ASK_AFTER_MS)).toBe(2 * ASK_AFTER_MS);
  });
  it("holds the clock while the call is paused", () => {
    const c = new RecordingClock();
    c.start(0);
    c.pause(10_000);
    expect(c.due(ASK_AFTER_MS + 10_000)).toBeNull(); // paused: nothing is due
    expect(c.elapsed(20_000)).toBe(10_000);
    c.resume(20_000);
    expect(c.elapsed(30_000)).toBe(20_000);
    expect(c.due(ASK_AFTER_MS + 10_000)).toBe("ask");
  });
  it("runs only while a recording goes", () => {
    const c = new RecordingClock();
    expect(c.running).toBe(false);
    expect(c.due(10 * ASK_AFTER_MS)).toBeNull();
    c.start(0);
    expect(c.running).toBe(true);
    c.stop();
    expect(c.running).toBe(false);
    expect(c.elapsed(1000)).toBe(0);
  });
});
