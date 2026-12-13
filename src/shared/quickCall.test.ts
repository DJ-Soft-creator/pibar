// Tests of the pure helpers of the quick bar's call bridge (src/shared/quickCall.ts, P7): which start error means
// "blocked, no user gesture" (the bar then shows the "Start call" button) and how a draft joins the input.

import { describe, expect, it } from "vitest";
import { QuickCallEvent, appendDraft, audioBlocked } from "./quickCall";

describe("audioBlocked", () => {
  it("recognises the errors WKWebView raises when audio needs a user gesture", () => {
    expect(audioBlocked(new DOMException("denied", "NotAllowedError"))).toBe(true);
    expect(audioBlocked(new DOMException("blocked", "SecurityError"))).toBe(true);
  });

  it("does not treat other failures as a missing gesture (they are errors, the bar shows them)", () => {
    expect(audioBlocked(new Error("getUserMedia"))).toBe(false);
    expect(audioBlocked(new Error("boom"))).toBe(false);
    expect(audioBlocked(undefined)).toBe(false);
    expect(audioBlocked(null)).toBe(false);
    expect(audioBlocked("NotAllowedError")).toBe(false);
  });
});

describe("appendDraft", () => {
  it("keeps what the user typed and puts the words behind it (the rule of the main window's call)", () => {
    expect(appendDraft("hallo", "welt")).toBe("hallo welt");
    expect(appendDraft("", "welt")).toBe("welt");
    expect(appendDraft("   ", "welt")).toBe("welt");
  });
});

describe("QuickCallEvent", () => {
  it("names the bridge events the way the windows exchange them", () => {
    expect(QuickCallEvent).toMatchObject({
      start: "quick-call-start",
      send: "quick-call-send",
      end: "quick-call-end",
      acked: "quick-call-acked",
      error: "quick-call-error",
      answer: "quick-call-answer",
      closed: "quick-call-closed",
      stop: "quick-call-stop",
    });
  });
});
