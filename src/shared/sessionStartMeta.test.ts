// Tests for the meta patch of the "New session" dialog: group and colour chosen at the start.
import { describe, expect, it } from "vitest";
import { notifyChoice, startMetaPatch } from "./sessionStartMeta";

describe("startMetaPatch", () => {
  it("writes nothing when neither group nor colour is chosen", () => {
    expect(startMetaPatch("", "")).toBeNull();
  });

  it("keeps only the group and clears an old pin", () => {
    expect(startMetaPatch("g1", "")).toEqual({ group: "g1", pinned: false });
  });

  it("keeps only the colour", () => {
    expect(startMetaPatch("", "blue")).toEqual({ color: "blue" });
  });

  it("combines group and colour in one patch", () => {
    expect(startMetaPatch("g1", "red")).toEqual({ group: "g1", pinned: false, color: "red" });
  });
});

describe("notifyChoice", () => {
  it("saves nothing while the box is as it started", () => {
    expect(notifyChoice(true, true)).toBeUndefined();
    expect(notifyChoice(false, false)).toBeUndefined();
  });

  it("saves the deviation", () => {
    expect(notifyChoice(false, true)).toBe("off");
    expect(notifyChoice(true, false)).toBe("on");
  });
});

describe("startMetaPatch notify", () => {
  it("an unchanged box writes no meta at all", () => {
    expect(startMetaPatch("", "", notifyChoice(true, true))).toBeNull();
  });

  it("a changed box is the only value in the patch", () => {
    expect(startMetaPatch("", "", "off")).toEqual({ notify: "off" });
  });

  it("combines with group and colour", () => {
    expect(startMetaPatch("g1", "red", "on")).toEqual({ group: "g1", pinned: false, color: "red", notify: "on" });
  });
});
