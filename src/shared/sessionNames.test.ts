import { describe, expect, it } from "vitest";
import { newSessionName, timestampName } from "./sessionNames";

const d = new Date(2026, 10, 7, 9, 5, 3);

describe("timestampName", () => {
  it("formats local time as YYYY-MM-DD_hh-mm-ss", () => {
    expect(timestampName(d)).toBe("2026-11-07_09-05-03");
  });
});

describe("newSessionName", () => {
  it("uses the typed name in manual mode", () => {
    expect(newSessionName("manual", "  Release 1.5 ", d)).toBe("Release 1.5");
  });
  it("falls back to date and time when the name stays empty", () => {
    expect(newSessionName("manual", "  ", d)).toBe("2026-11-07_09-05-03");
    expect(newSessionName(undefined, "", d)).toBe("2026-11-07_09-05-03");
  });
  it("ignores the typed name in timestamp mode", () => {
    expect(newSessionName("timestamp", "Release", d)).toBe("2026-11-07_09-05-03");
  });
});
