// Tests for the segment rules of a long recording (callSegments.ts): when a piece is cut and how the pieces are put
// back together in order.
import { describe, expect, it } from "vitest";
import { cutSegment, SEGMENT_MAX_MS, SEGMENT_QUIET_MS, SEGMENT_TARGET_MS, SegmentTexts } from "./callSegments";

describe("cutSegment", () => {
  it("does not cut before the target length", () => {
    expect(cutSegment(SEGMENT_TARGET_MS - 1, 5_000)).toBe(false);
    expect(cutSegment(30_000, 60_000)).toBe(false);
  });
  it("cuts at the target length only where the room is quiet", () => {
    expect(cutSegment(SEGMENT_TARGET_MS, SEGMENT_QUIET_MS)).toBe(true);
    expect(cutSegment(SEGMENT_TARGET_MS, SEGMENT_QUIET_MS - 1)).toBe(false);
    expect(cutSegment(SEGMENT_TARGET_MS + 20_000, 0)).toBe(false);
  });
  it("cuts at the latest after the maximum, also in the middle of speech", () => {
    expect(cutSegment(SEGMENT_MAX_MS, 0)).toBe(true);
    expect(cutSegment(SEGMENT_MAX_MS - 1, 0)).toBe(false);
  });
});

describe("SegmentTexts", () => {
  it("keeps the pieces in the order they were recorded", () => {
    const s = new SegmentTexts();
    s.push("hallo");
    s.push("zusammen");
    s.push("gedreht");
    expect(s.joined()).toBe("hallo zusammen gedreht");
    expect(s.count).toBe(3);
    expect(s.empty).toBe(false);
  });
  it("leaves empty pieces out", () => {
    const s = new SegmentTexts();
    s.push("  ");
    s.push("");
    expect(s.empty).toBe(true);
    expect(s.joined()).toBe("");
    s.push("erst");
    expect(s.count).toBe(1);
  });
  it("keeps what was transcribed through take and clear", () => {
    const s = new SegmentTexts();
    s.push("a");
    s.push("b");
    expect(s.take()).toBe("a b");
    expect(s.empty).toBe(true);
    expect(s.joined()).toBe("");
    s.push("c");
    s.clear();
    expect(s.joined()).toBe("");
  });
});
