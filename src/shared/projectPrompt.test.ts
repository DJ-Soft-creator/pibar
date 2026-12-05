// Tests for projectPrompt.ts: Pi's system prompt in a project (default + specification, own prompt, none).
import { describe, expect, it } from "vitest";
import type { Project } from "./api";
import { isSystemPromptChoice, promptPlan, systemPromptLabel, systemPromptMode } from "./projectPrompt";

const base: Project = { id: "p1", name: "PiBar", hostId: "h", dir: "~/pibar", collapsed: false };

describe("systemPromptMode", () => {
  it("is Pi's default without a choice", () => {
    expect(systemPromptMode(base)).toBe("default");
    expect(systemPromptMode(undefined)).toBe("default");
  });
  it("needs text for an own prompt", () => {
    expect(systemPromptMode({ systemPrompt: "custom", customPrompt: "  " })).toBe("default");
    expect(systemPromptMode({ systemPrompt: "custom", customPrompt: "Be brief." })).toBe("custom");
  });
  it("knows none", () => {
    expect(systemPromptMode({ systemPrompt: "none" })).toBe("none");
    expect(isSystemPromptChoice("none")).toBe(true);
    expect(isSystemPromptChoice("")).toBe(false);
  });
  it("labels the choice", () => {
    expect(systemPromptLabel({})).toBe("Pi's default");
    expect(systemPromptLabel({ systemPrompt: "none" })).toBe("None – only the project specification");
  });
});

describe("promptPlan", () => {
  it("gives nothing without a project or with Pi's default and no specification", () => {
    expect(promptPlan(undefined)).toBeNull();
    expect(promptPlan(base)).toBeNull();
  });
  it("appends the specification to Pi's default", () => {
    expect(promptPlan({ ...base, spec: " Use Rust. " })).toEqual({
      lead: "",
      content: "# Project specification: PiBar\n\nUse Rust.\n",
      replace: false,
    });
  });
  it("replaces Pi's default with the own prompt, the specification after it", () => {
    expect(promptPlan({ ...base, systemPrompt: "custom", customPrompt: "You are terse.", spec: "Use Rust." })).toEqual({
      lead: "You are terse.\n",
      content: "# Project specification: PiBar\n\nUse Rust.\n",
      replace: true,
    });
  });
  it("takes the specifications of a subproject's chain", () => {
    const specs = [
      { name: "PiBar", spec: "Use Rust." },
      { name: "PiBar.Webapp", spec: "Mobile first." },
    ];
    expect(promptPlan({ ...base, name: "PiBar.Webapp", specs })?.content).toBe(
      "# Project specification: PiBar\n\nUse Rust.\n\n# Project specification: PiBar.Webapp\n\nMobile first.\n",
    );
    expect(promptPlan({ ...base, specs: [] })).toBeNull();
  });
  it("uses only the specification with none, never an empty text", () => {
    expect(promptPlan({ ...base, systemPrompt: "none", spec: "Use Rust." })?.content).toBe(
      "# Project specification: PiBar\n\nUse Rust.\n",
    );
    expect(promptPlan({ ...base, systemPrompt: "none" })).toEqual({
      lead: "",
      content: "# Project: PiBar\n",
      replace: true,
    });
  });
});
