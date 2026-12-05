import { describe, expect, it } from "vitest";
import { levelsFor } from "./thinkingLevels";
import { THINKING_LEVELS } from "./format";

describe("levelsFor", () => {
  const cache = { "mini|a/x": ["off", "high", "xhigh"], "pc|a/x": ["off", "high"], "pc|b/y": ["off", "low"] };
  it("prefers the same host", () => {
    expect(levelsFor("a/x", { hostId: "pc" }, cache)).toEqual(["off", "high"]);
  });
  it("falls back to any host", () => {
    expect(levelsFor("b/y", { hostId: "mini" }, cache)).toEqual(["off", "low"]);
    expect(levelsFor("a/x", {}, cache)).toEqual(["off", "high", "xhigh"]);
  });
  it("unknown model: off only without thinking, else everything", () => {
    expect(levelsFor("c/z", { thinking: false }, cache)).toEqual(["off"]);
    expect(levelsFor("c/z", {}, cache)).toEqual([...THINKING_LEVELS]);
    expect(levelsFor("", {}, cache)).toEqual([...THINKING_LEVELS]);
  });
});
