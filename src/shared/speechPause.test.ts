// Tests for the pure support of pausing reading aloud (speechPause.ts): the sentences and our pause versus a reading
// that really ended.
import { describe, expect, it } from "vitest";
import { PauseMark, sentenceStart, splitSentences } from "./speechPause";

describe("splitSentences", () => {
  it("splits at the end of a sentence", () => {
    expect(splitSentences("Erster Satz! Zweiter? Dritter…")).toEqual(["Erster Satz!", "Zweiter?", "Dritter…"]);
  });
  it("keeps quotes and brackets with the sentence", () => {
    expect(splitSentences('Er sagte "Hallo!". Dann ging er.')).toEqual(['Er sagte "Hallo!".', "Dann ging er."]);
  });
  it("leaves a text without punctuation as one sentence and drops the empty ones", () => {
    expect(splitSentences("ohne punkt")).toEqual(["ohne punkt"]);
    expect(splitSentences("  ")).toEqual([]);
    expect(splitSentences("")).toEqual([]);
  });
});

describe("sentenceStart", () => {
  it("finds the sentence a spoken position is in", () => {
    const text = "Erster Satz! Zweiter Satz! Dritter Satz!"; // 12, 13 and 13 characters
    expect(sentenceStart(text, 0)).toBe(0);
    expect(sentenceStart(text, 5)).toBe(0);
    expect(sentenceStart(text, 12)).toBe(13);
    expect(sentenceStart(text, 26)).toBe(27);
    expect(sentenceStart(text, 39)).toBe(27);
    // behind the last sentence: that one is read once more
    expect(sentenceStart(text, 999)).toBe(27);
  });
  it("starts at the beginning for an unknown position", () => {
    expect(sentenceStart("Ein Satz.", -1)).toBe(0);
  });
});

describe("PauseMark", () => {
  it("tells our pause from one that ended the reading", () => {
    const m = new PauseMark();
    expect(m.onPause()).toBe(false); // a pause we did not ask for: the reading stopped
    m.pause();
    expect(m.paused).toBe(true);
    expect(m.onPause()).toBe(true); // ⏸: not finished
    m.resume();
    expect(m.paused).toBe(false);
    expect(m.onPause()).toBe(false);
  });
  it("forgets the pause when the reading ends or is stopped", () => {
    const m = new PauseMark();
    m.pause();
    m.onEnd();
    expect(m.paused).toBe(false);
    expect(m.onPause()).toBe(false);
  });
});
