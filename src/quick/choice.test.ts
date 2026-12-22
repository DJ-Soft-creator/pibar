// Tests of the model choice that stays in the bar: reading it back and what goes along with a message.
import { describe, expect, it } from "vitest";
import { choiceToSend, NO_CHOICE, readChoice } from "./choice";

const presets = [{ id: "p", model: "mac/qwen", thinking: "high" }];
const picked = { preset: "", model: "mac/org/model", thinking: "low" };

describe("the stored choice", () => {
  it("comes back as it was stored", () => {
    expect(readChoice(JSON.stringify(picked))).toEqual(picked);
  });

  it("treats missing and broken values as no choice", () => {
    expect(readChoice(null)).toBeNull();
    expect(readChoice("{oops")).toBeNull();
    expect(readChoice("null")).toBeNull();
    expect(readChoice('{"model":5}')).toEqual(NO_CHOICE);
  });
});

describe("what a message takes along", () => {
  it("sends the model while the host's list is still loading", () => {
    expect(choiceToSend(picked, presets, null)).toEqual({
      model: { provider: "mac", id: "org/model" },
      thinking: "low",
      preset: null,
    });
  });

  it("leaves out a model the host does not have, with its thinking level", () => {
    expect(choiceToSend(picked, presets, [{ provider: "x", id: "y" }])).toEqual({
      model: null,
      thinking: null,
      preset: null,
    });
  });

  it("lets a preset win and ignores one that was deleted", () => {
    expect(choiceToSend({ ...picked, preset: "p" }, presets, null)).toEqual({
      model: { provider: "mac", id: "qwen" },
      thinking: "high",
      preset: "p",
    });
    expect(choiceToSend({ ...NO_CHOICE, preset: "gone" }, presets, null)).toEqual({
      model: null,
      thinking: null,
      preset: null,
    });
  });
});
