// Tests for the pure text helpers of the voice module: the sentences a reading aloud is split into (a held reading
// continues at the sentence it was held in) and the plain text that is read.
import { describe, expect, it } from "vitest";
import { speakableText, splitSentences } from "./voice";

describe("splitSentences", () => {
  it("splits at the sentence ends", () => {
    expect(splitSentences("Hallo. Wie geht's? Gut!")).toEqual(["Hallo.", "Wie geht's?", "Gut!"]);
  });
  it("keeps the last part without an end", () => {
    expect(splitSentences("Erster. Und dann")).toEqual(["Erster.", "Und dann"]);
  });
  it("is empty for nothing to read", () => {
    expect(splitSentences("")).toEqual([]);
    expect(splitSentences("   ")).toEqual([]);
  });
});

describe("speakableText", () => {
  it("drops code blocks and Markdown symbols", () => {
    expect(speakableText("# Title\n\nUse `npm i` and **bold**.\n\n```sh\nrm -rf x\n```\n- item")).toBe(
      "Title Use npm i and bold. item",
    );
  });
  it("keeps link text", () => expect(speakableText("See [docs](https://x.y)")).toBe("See docs"));
});
