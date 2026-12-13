// Tests of the "New session" dialog's meta patch (src/shared/sessionStartMeta.ts): group and colour as before,
// and the notification hook stores only the deviation from its pre-filled value (spec 2.7).
import { describe, expect, it } from "vitest";
import { notifyPatch, startMetaPatch } from "./sessionStartMeta";

describe("startMetaPatch (unchanged from before)", () => {
  it("group pins, colour adds, nothing chosen = no patch", () => {
    expect(startMetaPatch("", "")).toBeNull();
    expect(startMetaPatch("g1", "")).toEqual({ group: "g1", pinned: false });
    expect(startMetaPatch("", "red")).toEqual({ color: "red" });
    expect(startMetaPatch("g1", "red")).toEqual({ group: "g1", pinned: false, color: "red" });
  });
});

describe("notifyPatch: only the deviation is stored", () => {
  it("an untouched hook (pre-filled value kept) stores nothing", () => {
    expect(notifyPatch("on", true)).toBeNull();
    expect(notifyPatch("off", false)).toBeNull();
  });

  it("a hook changed away from the pre-filled value stores on/off", () => {
    expect(notifyPatch("on", false)).toEqual({ notify: "off" });
    expect(notifyPatch("off", true)).toEqual({ notify: "on" });
  });

  it("the patch is a fresh object; the pre-fill itself is never changed", () => {
    const patch = notifyPatch("off", true);
    expect(patch).toEqual({ notify: "on" });
    expect(patch).not.toBeUndefined();
    expect(notifyPatch("off", true)).not.toBe(patch);
  });
});
