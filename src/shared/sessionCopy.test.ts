import { describe, expect, it } from "vitest";
import type { ModelPreset, SessionMeta } from "./api";
import { COPIED_SETTINGS, SAME_MODEL, copiedMeta, modelOfMeta } from "./sessionCopy";

const source: SessionMeta = {
  name: "Release 1.5",
  color: "blue",
  group: "g1",
  pinned: true,
  unread: true,
  order: 30,
  backgroundAt: 123,
  parentKey: "local|/s/parent.jsonl",
  chatMode: "technical",
  contextMode: "public",
  tools: ["read"],
  planMode: true,
  temperature: 0.4,
  preset: "p1",
  model: "anthropic/claude-x",
  thinking: "high",
};

const presets: ModelPreset[] = [{ id: "p1", name: "Fast", model: "openai/gpt-x", thinking: "low" }];

describe("copiedMeta", () => {
  it("takes the configuration along, but not what belongs to the original alone", () => {
    const m = copiedMeta(source, { name: " Copy ", settings: true, model: SAME_MODEL });
    expect(m).toEqual({
      name: "Copy",
      color: "blue",
      group: "g1",
      chatMode: "technical",
      contextMode: "public",
      tools: ["read"],
      planMode: true,
      temperature: 0.4,
      preset: "p1",
      model: "anthropic/claude-x",
      thinking: "high",
    });
    for (const k of ["pinned", "unread", "order", "backgroundAt", "parentKey"]) expect(m).not.toHaveProperty(k);
  });

  it("without the settings only name, model and the chosen group", () => {
    expect(copiedMeta(source, { name: "Copy", settings: false, model: "p2", group: "g2" })).toEqual({
      name: "Copy",
      preset: "p2",
      group: "g2",
    });
  });

  it("an empty group choice drops the original's group", () => {
    expect(copiedMeta(source, { name: "", settings: true, model: "p1", group: "" })).not.toHaveProperty("group");
  });

  it("a preset replaces the original's own model", () => {
    const m = copiedMeta({ model: "a/b", thinking: "high" }, { name: "x", settings: true, model: "p1" });
    expect(m).toEqual({ name: "x", preset: "p1" });
  });

  it("takes extra keys of the webapp along", () => {
    const webMeta: SessionMeta & { project?: string } = { color: "red", project: "pr1" };
    const m = copiedMeta(webMeta, { name: "x", settings: true, model: SAME_MODEL }, [...COPIED_SETTINGS, "project"]);
    expect(m).toEqual({ name: "x", color: "red", project: "pr1" });
  });
});

describe("modelOfMeta", () => {
  it("names the preset, else model and thinking level", () => {
    expect(modelOfMeta(presets, { preset: "p1" })).toBe("Fast");
    expect(modelOfMeta(presets, { preset: "gone", model: "anthropic/claude-x", thinking: "" })).toBe("claude-x");
    expect(modelOfMeta(presets, {})).toBe("");
  });
});
