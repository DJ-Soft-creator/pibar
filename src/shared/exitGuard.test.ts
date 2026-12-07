// Tests for the pi-exit guard: only the tab that still owns the handle may be ended by the event.
import { describe, expect, it } from "vitest";
import { exitTargetsTab } from "./exitGuard";

const tab = { handle: 7, alive: true, bg: null as { handle: number } | null };

describe("exitTargetsTab", () => {
  it("accepts the current live handle", () => {
    expect(exitTargetsTab(tab, 7)).toBe(true);
  });

  it("ignores an event without a tab", () => {
    expect(exitTargetsTab(undefined, 7)).toBe(false);
  });

  it("ignores a tab that is not alive", () => {
    expect(exitTargetsTab({ ...tab, alive: false }, 7)).toBe(false);
  });

  it("ignores the late exit of an old handle after a restart", () => {
    // restart() dropped handle 7 and started handle 9; the old pi-exit arrives afterwards
    expect(exitTargetsTab({ ...tab, handle: 9 }, 7)).toBe(false);
  });

  it("ignores an old handle while the new start is still running (handle 0)", () => {
    expect(exitTargetsTab({ ...tab, handle: 0 }, 7)).toBe(false);
  });

  it("accepts the handle of a run in the background", () => {
    expect(exitTargetsTab({ handle: 0, alive: true, bg: { handle: 5 } }, 5)).toBe(true);
    expect(exitTargetsTab({ handle: 0, alive: true, bg: { handle: 5 } }, 4)).toBe(false);
  });
});
