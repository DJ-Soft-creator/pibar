// Tests for the speed measurement of speed.ts.
import { describe, expect, it } from "vitest";
import { addSpeedSample, emptySpeed, promptTokens, SpeedMeter } from "./speed";

describe("speed", () => {
  it("measures generation and prefill per call and averages them", () => {
    const s = emptySpeed();
    addSpeedSample(s, 1000, 2000, 4000, 5000, 100);
    expect(s.lastTps).toBe(50);
    expect(s.lastPrefillTps).toBe(5000);
    expect(s.lastTtft).toBe(1000);
    addSpeedSample(s, 0, 100, 1100, 0, 100);
    expect(s.lastTps).toBe(100);
    expect(s.lastPrefillTps).toBe(5000);
    expect(s.genTokens / (s.genMs / 1000)).toBeCloseTo(200 / 3);
  });
  it("counts input and cache write as prompt, not cache hits", () => {
    expect(promptTokens({ input: 10, cacheWrite: 5 })).toBe(15);
    expect(promptTokens(undefined)).toBe(0);
  });
  it("times calls with the meter and skips a burst (replayed events)", () => {
    let now = 100;
    const m = new SpeedMeter(() => now);
    m.begin();
    now = 600;
    m.token();
    now = 2600;
    m.end({ input: 1000, output: 100 });
    expect(m.stats.lastTps).toBe(50);
    expect(m.stats.lastPrefillTps).toBe(2000);
    m.begin();
    m.token();
    m.end({ input: 1000, output: 100 });
    expect(m.stats.lastTps).toBe(50);
  });
});
