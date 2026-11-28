import { describe, expect, it } from "vitest";
import { MAX_SOUND_BYTES, soundFileProblem, soundMode, soundVolume } from "./notifySound";

describe("notify sound settings", () => {
  it("clamps the volume and falls back to 0.5", () => {
    expect(soundVolume(0.3)).toBe(0.3);
    expect(soundVolume(2)).toBe(1);
    expect(soundVolume(-1)).toBe(0);
    expect(soundVolume(undefined)).toBe(0.5);
  });
  it("knows only off, soft and custom", () => {
    expect(soundMode("soft")).toBe("soft");
    expect(soundMode("custom")).toBe("custom");
    expect(soundMode("loud")).toBe("off");
    expect(soundMode(undefined)).toBe("off");
  });
  it("accepts audio files up to the limit", () => {
    expect(soundFileProblem({ size: 1000, type: "audio/mpeg" })).toBeNull();
    expect(soundFileProblem({ size: 1000, type: "image/png" })).toBe("type");
    expect(soundFileProblem({ size: MAX_SOUND_BYTES + 1, type: "audio/wav" })).toBe("size");
  });
});
