import { describe, expect, it } from "vitest";
import { cleanLlmLimits, MAX_PARALLEL, parseLimit, providerOfModel, subagentLimit } from "./llmLimits";

describe("limits", () => {
  it("takes the provider from a model key", () => {
    expect(providerOfModel("macmini/qwen3-30b")).toBe("macmini");
    expect(providerOfModel("openrouter/anthropic/claude-x")).toBe("openrouter");
    expect(providerOfModel("no-provider")).toBe("");
    expect(providerOfModel("")).toBe("");
  });

  it("parses whole numbers from 1 to 99", () => {
    expect(parseLimit(2)).toBe(2);
    expect(parseLimit(" 4 ")).toBe(4);
    expect(parseLimit(500)).toBe(MAX_PARALLEL);
    for (const bad of [0, -1, 1.5, "", "x", null, undefined, NaN]) expect(parseLimit(bad)).toBeUndefined();
  });

  it("cleans a list: trims, drops invalid and duplicate rows, keeps a per-user value below the total", () => {
    const out = cleanLlmLimits([
      { provider: " macmini ", max: 1 },
      { provider: "MacMini", max: 3 },
      { provider: "", max: 2 },
      { provider: "pc", max: 0 },
      { provider: "cloud", max: 4, perUser: 2 },
      { provider: "other", max: 2, perUser: 5 },
    ]);
    expect(out).toEqual([
      { provider: "macmini", max: 1 },
      { provider: "cloud", max: 4, perUser: 2 },
      { provider: "other", max: 2 },
    ]);
  });

  it("decides how many subagents run at once: the session first, then the global mode", () => {
    expect(subagentLimit(3, "sequential")).toBe(3);
    expect(subagentLimit(1, "parallel")).toBe(1);
    // the global number wins over the older mode; the session's own choice wins over both
    expect(subagentLimit(undefined, "sequential", 3)).toBe(3);
    expect(subagentLimit(undefined, "parallel", 1)).toBe(1);
    expect(subagentLimit(2, "parallel", 6)).toBe(2);
    expect(subagentLimit(undefined, undefined, 0)).toBe(1);
    expect(subagentLimit(undefined, "parallel")).toBe(MAX_PARALLEL);
    expect(subagentLimit(undefined, "sequential")).toBe(1);
    expect(subagentLimit(undefined, undefined)).toBe(1);
    expect(subagentLimit(0, undefined)).toBe(1);
  });
});
