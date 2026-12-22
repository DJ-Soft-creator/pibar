import { describe, expect, it } from "vitest";
import { QuietNotices } from "./noticeQuiet";

const info = { method: "notify", notifyType: "info" };

describe("QuietNotices", () => {
  it("hides plain notices while PiBar works on its own and shortly after", async () => {
    let now = 1000;
    const quiet = new QuietNotices(() => now);
    expect(quiet.hides(info)).toBe(false);
    await quiet.during(async () => {
      expect(quiet.hides(info)).toBe(true);
      expect(quiet.hides({ method: "notify" })).toBe(true);
    });
    now += 1000;
    expect(quiet.hides(info)).toBe(true);
    now += 1000;
    expect(quiet.hides(info)).toBe(false);
  });

  it("never hides errors, warnings and dialogs", async () => {
    const quiet = new QuietNotices();
    await quiet.during(async () => {
      expect(quiet.hides({ method: "notify", notifyType: "error" })).toBe(false);
      expect(quiet.hides({ method: "notify", notifyType: "warning" })).toBe(false);
      expect(quiet.hides({ method: "confirm" })).toBe(false);
    });
  });

  it("stays quiet until the last of two overlapping runs ends, also after a failure", async () => {
    let now = 0;
    const quiet = new QuietNotices(() => now);
    await quiet.during(async () => {
      await quiet.during(async () => Promise.reject(new Error("gone"))).catch(() => {});
      now += 5000;
      expect(quiet.hides(info)).toBe(true);
    });
  });

  it("hides a report of the context mode unless the user asked", () => {
    let now = 1000;
    const quiet = new QuietNotices(() => now);
    const mode = { ...info, message: "public: raus ohne skills" };
    expect(quiet.hides(mode)).toBe(true);
    expect(quiet.hides({ ...info, message: "Something else" })).toBe(false);
    quiet.asked();
    expect(quiet.hides(mode)).toBe(false);
    now += 20_000;
    expect(quiet.hides(mode)).toBe(true);
  });
});
