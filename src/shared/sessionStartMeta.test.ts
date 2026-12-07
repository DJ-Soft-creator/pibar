// Tests for the meta patch of the "New session" dialog: group and colour chosen at the start.
import { describe, expect, it } from "vitest";
import { startMetaPatch } from "./sessionStartMeta";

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
