// Tests for the time rules of a running recording (callTiming.ts): the shown length and the 30-minute question with
// its 5-minute timeout.
import { describe, expect, it } from "vitest";
import { askDue, askMinutes, askTimedOut, ASK_AFTER_MS, ASK_TIMEOUT_MS, mmss } from "./callTiming";

describe("mmss", () => {
  it("shows minutes and seconds", () => {
    expect(mmss(0)).toBe("0:00");
    expect(mmss(1_000)).toBe("0:01");
    expect(mmss(134_000)).toBe("2:14");
    expect(mmss(60_000 * 30)).toBe("30:00");
    expect(mmss(60_000 * 75 + 3_000)).toBe("75:03");
    expect(mmss(-5_000)).toBe("0:00");
  });
});

describe("askDue", () => {
  it("asks after 30 minutes of one recording", () => {
    const start = 1_000_000;
    expect(askDue(start, start + ASK_AFTER_MS - 1, false)).toBe(false);
    expect(askDue(start, start + ASK_AFTER_MS, false)).toBe(true);
  });
  it("asks only once per recording and not without one", () => {
    const start = 1_000_000;
    expect(askDue(start, start + ASK_AFTER_MS * 2, true)).toBe(false);
    expect(askDue(0, start + ASK_AFTER_MS * 2, false)).toBe(false);
  });
});

describe("askTimedOut", () => {
  it("needs 5 minutes without an answer", () => {
    const open = 2_000_000;
    expect(askTimedOut(open, open + ASK_TIMEOUT_MS - 1)).toBe(false);
    expect(askTimedOut(open, open + ASK_TIMEOUT_MS)).toBe(true);
    expect(askTimedOut(0, open + ASK_TIMEOUT_MS * 10)).toBe(false);
  });
});

describe("askMinutes", () => {
  it("counts the minutes of a recording, at least one", () => {
    expect(askMinutes(30 * 60_000)).toBe(30);
    expect(askMinutes(20_000)).toBe(1);
    expect(askMinutes(0)).toBe(1);
  });
});
