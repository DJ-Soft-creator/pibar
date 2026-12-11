// Tests for the meta patch of the "New session" dialog: group and colour chosen at the start, and the
// notification checkbox (spec 2.7): saved only when it differs from its pre-fill.
import { describe, expect, it } from "vitest";
import { notifyPrefill, startMetaPatch, startNotifyPatch } from "./sessionStartMeta";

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

describe("notifyPrefill", () => {
  it('is checked for "on" and unchecked for "off"', () => {
    expect(notifyPrefill("on", false)).toBe(true);
    expect(notifyPrefill("off", true)).toBe(false);
  });

  it("follows the default when nothing is chosen", () => {
    expect(notifyPrefill(null, true)).toBe(true);
    expect(notifyPrefill(null, false)).toBe(false);
  });
});

describe("startNotifyPatch", () => {
  it("saves nothing when the checkbox kept its pre-fill", () => {
    expect(startNotifyPatch(true, true)).toBeNull();
    expect(startNotifyPatch(false, false)).toBeNull();
  });

  it('saves "off" when the checkbox was pre-filled checked and got cleared', () => {
    expect(startNotifyPatch(false, true)).toEqual({ notify: "off" });
  });

  it('saves "on" when the checkbox was pre-filled unchecked and got ticked', () => {
    expect(startNotifyPatch(true, false)).toEqual({ notify: "on" });
  });
});
