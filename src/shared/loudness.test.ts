// Tests for the loudness of the voice (loudness.ts): a quiet service is lifted, nothing distorts, pauses do not count,
// and audio that cannot be decoded is played as it came.
import { describe, expect, it } from "vitest";
import { audioRate, levelAudio, levelSpeech, speechLevel, voiceVolume } from "./loudness";
import { encodeWav } from "./wav";

const RATE = 24_000;

/** "Speech": a tone that swells and falls four times a second, with a pause of one second in the middle */
function voice(peak: number, seconds = 4): Float32Array {
  const out = new Float32Array(RATE * seconds);
  for (let i = 0; i < out.length; i++) {
    const s = i / RATE;
    if (s > 1.5 && s < 2.5) continue;
    out[i] = peak * Math.abs(Math.sin(2 * Math.PI * 2 * s)) * Math.sin(2 * Math.PI * 180 * s);
  }
  return out;
}
const peakOf = (s: Float32Array) => s.reduce((m, x) => Math.max(m, Math.abs(x)), 0);

describe("levelSpeech", () => {
  it("lifts a quiet voice to a usual level", () => {
    const quiet = voice(0.1);
    expect(speechLevel(quiet, RATE)).toBeLessThan(-24);
    expect(speechLevel(levelSpeech(quiet, RATE), RATE)).toBeCloseTo(-16, 0);
  });

  it("never goes over the ceiling, also at double volume and with single loud spots", () => {
    const spiky = voice(0.1);
    for (let i = 3000; i < spiky.length; i += 7919) spiky[i] = 0.9;
    for (const v of [1, 2]) expect(peakOf(levelSpeech(spiky, RATE, v))).toBeLessThanOrEqual(0.8901);
  });

  it("does not make a loud voice quieter by itself, only by the volume", () => {
    const loud = voice(0.8);
    const before = speechLevel(loud, RATE);
    expect(speechLevel(levelSpeech(loud, RATE), RATE)).toBeCloseTo(before, 1);
    expect(speechLevel(levelSpeech(loud, RATE, 0.5), RATE)).toBeCloseTo(before - 6, 0);
  });

  it("keeps silence silent and the input untouched", () => {
    expect(peakOf(levelSpeech(new Float32Array(1000), RATE, 2))).toBe(0);
    expect(levelSpeech(new Float32Array(0), RATE)).toHaveLength(0);
    const quiet = voice(0.1);
    const copy = new Float32Array(quiet);
    levelSpeech(quiet, RATE, 2);
    expect(quiet).toEqual(copy);
  });
});

describe("settings and files", () => {
  it("reads the volume and falls back to normal", () => {
    expect([1.5, 9, 0, undefined, "2", NaN].map(voiceVolume)).toEqual([1.5, 2, 0.2, 1, 1, 1]);
  });
  it("finds the sample rate of a WAV file", () => {
    expect(audioRate(new Uint8Array(encodeWav(new Float32Array(10), 24_000)))).toBe(24_000);
    expect(audioRate(new Uint8Array(40))).toBe(48_000);
  });
  it("gives audio back as it came when it cannot be decoded", async () => {
    const blob = new Blob([new Uint8Array(100)], { type: "audio/mpeg" });
    expect(await levelAudio(blob, 1)).toBe(blob);
  });
});
