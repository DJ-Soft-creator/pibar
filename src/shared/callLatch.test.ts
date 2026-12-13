// Tests for the push-to-talk latch of the call mode (callLatch.ts): hold, lock, and what ends the recording.
import { describe, expect, it } from "vitest";
import { PttLatch } from "./callLatch";

describe("PttLatch", () => {
  it("holds while the button is down and sends when it is released", () => {
    const l = new PttLatch();
    expect(l.latched).toBe(false);
    expect(l.down()).toBe("record");
    expect(l.active).toBe(true);
    // the button is still down: nothing happens again
    expect(l.down()).toBe("none");
    expect(l.up()).toBe("send");
    expect(l.active).toBe(false);
    expect(l.up()).toBe("none");
  });
  it("latches on a tap and ends on the next tap", () => {
    const l = new PttLatch();
    expect(l.toggle()).toBe("record");
    expect(l.latched).toBe(true);
    expect(l.active).toBe(true);
    // a hold while latched does not start a second recording
    expect(l.down()).toBe("send");
    expect(l.latched).toBe(false);
  });
  it("ends a hold as well when the lock is tapped", () => {
    const l = new PttLatch();
    l.down();
    expect(l.toggle()).toBe("send");
    expect(l.active).toBe(false);
  });
  it("release after a latch does not send a second time", () => {
    const l = new PttLatch();
    l.toggle();
    expect(l.up()).toBe("none");
  });
  it("reset stops without sending", () => {
    const l = new PttLatch();
    l.toggle();
    l.reset();
    expect(l.active).toBe(false);
    expect(l.latched).toBe(false);
  });
});
