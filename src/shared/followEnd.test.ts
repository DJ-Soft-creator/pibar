// Following the end of a scroll area
import { describe, expect, it } from "vitest";
import { followAfterScroll } from "./followEnd";

describe("followAfterScroll", () => {
  it("pauses away from the end", () => {
    expect(followAfterScroll(true, { top: 100, last: 200, gap: 100 })).toBe(false);
  });
  it("goes on when the user scrolls down to the end", () => {
    expect(followAfterScroll(false, { top: 200, last: 150, gap: 0 })).toBe(true);
  });
  it("stays paused during the first pixels of a slow scroll up", () => {
    expect(followAfterScroll(false, { top: 198, last: 200, gap: 2 })).toBe(false);
  });
  it("keeps following when the content shrinks at the end", () => {
    expect(followAfterScroll(true, { top: 150, last: 200, gap: 0 })).toBe(true);
  });
});
