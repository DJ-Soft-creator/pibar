// The pure decisions of the quick bar's call (spec 2.4/2.5), tested without a browser: the tap on 📞 and on the
// call shortcut, the target resolved once when the call starts and held until it hangs up (also over the switch
// time), the ⇄ slot while a call runs, the draft a call leaves in the input, the rule that keeps the bar open
// while a call or a recording runs, and the microphone that was blocked without a user gesture.
import { describe, expect, it } from "vitest";
import type { QuickTarget } from "./api";
import { barStaysOpen, callTap, heldTarget, joinDraft, micBlocked, slotForBar } from "./barCall";

const DAY = "2026-12-12";

describe("📞 and the call shortcut (spec 2.5)", () => {
  it("starts a call while none runs and hangs up a running one", () => {
    expect(callTap(false)).toBe("start");
    expect(callTap(true)).toBe("hang-up");
  });
});

describe("the target of a call (spec 1 Anruf-Ziel)", () => {
  it("resolves the target only while no call runs", () => {
    let asked = 0;
    const resolve = (): QuickTarget | null => {
      asked++;
      return { kind: "bar", slot: "standard", date: DAY };
    };
    const held: QuickTarget = { kind: "bar", slot: "alternative", date: "2026-12-11" };
    // no call: the target of the moment decides, and it is asked for
    expect(heldTarget(null, resolve)).toEqual({ kind: "bar", slot: "standard", date: DAY });
    expect(asked).toBe(1);
    // a running call keeps its target: the resolver is not asked at all
    expect(heldTarget(held, resolve)).toBe(held);
    expect(asked).toBe(1);
  });

  it("holds the target over the switch time and lets the next call take the new day", () => {
    const before = new Date(`${DAY}T05:30:00`);
    const after = new Date(`${DAY}T06:30:00`);
    const stored = { slot: "alternative" as const, at: new Date(`${DAY}T04:00:00`).getTime() };
    // before 06:00 the alternative is still shown; after the switch time the standard target is back …
    expect(slotForBar(stored, before, "06:00", false)).toBe("alternative");
    expect(slotForBar(stored, after, "06:00", false)).toBe("standard");
    // … but a call that started before the switch keeps the target it resolved at its start
    expect(slotForBar(stored, after, "06:00", true)).toBe("alternative");
    // without a stored choice the standard target stands in, also during a call
    expect(slotForBar(null, after, "06:00", true)).toBe("standard");
  });
});

describe("what a call leaves in the input (spec 2.4)", () => {
  it("appends the text as a draft and keeps an empty input empty", () => {
    expect(joinDraft("", "und dann das Meeting")).toBe("und dann das Meeting");
    expect(joinDraft("Text ", "mehr")).toBe("Text mehr");
    expect(joinDraft("Text", "mehr")).toBe("Text mehr");
    // nothing heard: the input stays as it is
    expect(joinDraft("Text", "   ")).toBe("Text");
    expect(joinDraft("", "")).toBe("");
  });
});

describe("closing the bar on a focus loss (spec 2.5)", () => {
  it("never closes while a call or a recording runs, pinned or not", () => {
    expect(barStaysOpen({ pinned: false, callRunning: true })).toBe(true);
    expect(barStaysOpen({ pinned: false, recording: true })).toBe(true);
    expect(barStaysOpen({ pinned: true })).toBe(true);
    expect(barStaysOpen({ pinned: false })).toBe(false);
  });
});

describe("audio without a user gesture (spec 2.5 Start ohne Klick)", () => {
  it("recognises the blocked microphone and lets other errors through", () => {
    expect(micBlocked({ name: "NotAllowedError" })).toBe(true);
    expect(micBlocked({ name: "SecurityError" })).toBe(true);
    expect(micBlocked({ name: "NotFoundError" })).toBe(false);
    expect(micBlocked(new Error("boom"))).toBe(false);
    expect(micBlocked(null)).toBe(false);
  });
});
