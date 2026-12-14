// Tests for the pure parts of the call mode that were moved out of call.ts (callVad.ts): the settings with their
// defaults, the level in dBFS and the voice activity detection – including the quiet time the segments are cut at.
import { describe, expect, it } from "vitest";
import { callCfg, DEFAULT_CALL, levelDb, Vad, type VadEvent } from "./callVad";

/** Feed `ms` of one level in 50 ms ticks; the events that came */
function run(v: Vad, db: number, ms: number): VadEvent[] {
  const out: VadEvent[] = [];
  for (let t = 0; t < ms; t += 50) {
    const e = v.feed(db, 50);
    if (e) out.push(e);
  }
  return out;
}

describe("callCfg", () => {
  it("fills defaults", () => {
    expect(callCfg(undefined)).toEqual(DEFAULT_CALL);
  });
  it("keeps valid values and clamps the pause", () => {
    expect(callCfg({ listen: "ptt", bargeIn: true, silenceMs: 800 })).toEqual({
      listen: "ptt",
      bargeIn: true,
      silenceMs: 800,
    });
    expect(callCfg({ silenceMs: 50 }).silenceMs).toBe(DEFAULT_CALL.silenceMs);
    expect(callCfg({ silenceMs: 99999 }).silenceMs).toBe(5000);
  });
});

describe("levelDb", () => {
  it("is 0 dB for full scale and -100 for silence", () => {
    expect(levelDb(new Float32Array([1, -1, 1, -1]))).toBeCloseTo(0);
    expect(levelDb(new Float32Array(8))).toBe(-100);
  });
});

describe("Vad", () => {
  it("hears speech after a quiet start and ends it after the pause", () => {
    const v = new Vad(1000);
    expect(run(v, -65, 1000)).toEqual([]);
    expect(run(v, -25, 1000)).toEqual(["start"]);
    expect(run(v, -65, 900)).toEqual([]);
    expect(run(v, -65, 200)).toEqual(["end"]);
  });
  it("discards a short sound", () => {
    const v = new Vad(500);
    run(v, -65, 500);
    expect(run(v, -25, 200)).toEqual(["start"]);
    expect(run(v, -65, 600)).toEqual(["discard"]);
  });
  it("ignores a click shorter than 150 ms", () => {
    const v = new Vad();
    run(v, -65, 500);
    expect(run(v, -25, 100)).toEqual([]);
    expect(run(v, -65, 500)).toEqual([]);
  });
  it("follows a louder room and needs more in strict mode", () => {
    const v = new Vad();
    run(v, -45, 5000);
    expect(run(v, -40, 500)).toEqual([]);
    v.reset(true);
    expect(run(v, -30, 500)).toEqual([]);
    expect(run(v, -15, 300)).toEqual(["start"]);
  });
  it("counts the quiet time a segment is cut at, also while nobody speaks", () => {
    const v = new Vad(1000);
    run(v, -65, 1000); // the room is measured
    expect(v.quietMs).toBeGreaterThanOrEqual(500);
    run(v, -25, 500);
    expect(v.quietMs).toBe(0); // speech: no quiet spot
    v.reset(false);
    run(v, -65, 300);
    // quiet while nobody speaks: long enough to cut a segment there (SEGMENT_QUIET_MS)
    expect(v.quietMs).toBeGreaterThanOrEqual(300);
  });

  // Safari: the microphone starts with digital silence and its gain control lifts the room afterwards
  it("does not measure the digital silence of a starting microphone", () => {
    const v = new Vad(1200);
    expect(run(v, -100, 600)).toEqual([]);
    expect(run(v, -44, 2000)).toEqual([]); // the room, not speech
    expect(run(v, -22, 2000)).toEqual(["start"]);
    expect(run(v, -44, 2000)).toEqual(["end"]);
  });

  it("hears the end of what was said when the room got louder after measuring it", () => {
    const v = new Vad(1200);
    run(v, -60, 600);
    run(v, -25, 1000); // speech
    // the room is now above the old threshold, but far below what was said
    expect(run(v, -46, 2000)).toEqual(["end"]);
    expect(run(v, -46, 3000)).toEqual([]); // the floor rose to the room: no new "speech"
  });

  it("throws a steady noise away and takes it as the floor", () => {
    const v = new Vad(1200);
    run(v, -60, 600);
    expect(run(v, -44, 3000)).toEqual(["start", "discard"]);
    expect(run(v, -44, 3000)).toEqual([]);
    expect(run(v, -22, 1000)).toEqual(["start"]);
    expect(run(v, -44, 1500)).toEqual(["end"]);
  });
});
