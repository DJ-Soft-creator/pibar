// The pieces of a long recording (spec 2.4) and the question after 30 minutes of the call controller (call.ts),
// with the stubbed environment of callEnv.ts. Pause/play and push-to-talk are in call.pause.test.ts, hanging up
// and the required cases in call.hangup.test.ts.
import { describe, expect, it, vi } from "vitest";
import { FakeRecorder, settle, start, talk, useCallEnv } from "./callEnv";

useCallEnv();

describe("pieces of a long recording (spec 2.4)", () => {
  it("cuts at about 60 s where the room is quiet and joins the texts in order", async () => {
    const env = await start({ said: ["eins", "zwei"] });
    env.ctrl.latch();
    await settle();
    expect(env.ctrl.phase).toBe("recording");
    await vi.advanceTimersByTimeAsync(61_000);
    await settle();
    expect(env.transcribed).toBe(1);
    expect(env.sent).toEqual([]); // nothing is sent before the recording ends
    expect(FakeRecorder.all.length).toBeGreaterThanOrEqual(2); // the next piece started
    env.ctrl.unlatch();
    await settle();
    expect(env.sent).toEqual(["eins zwei"]);
  });

  it("cuts at the latest after 120 s, also while someone keeps talking", async () => {
    const env = await start({ said: ["eins", "zwei"] });
    env.ctrl.latch();
    await talk(121_000); // no quiet spot long enough
    await settle();
    expect(env.transcribed).toBe(1);
    env.ctrl.unlatch();
    await settle();
    expect(env.sent).toEqual(["eins zwei"]);
  });

  it("keeps the order of the pieces when one of them fails", async () => {
    const env = await start({ said: ["eins"] });
    env.ctrl.latch();
    await settle();
    await vi.advanceTimersByTimeAsync(61_000);
    env.transcribeFails = true;
    await vi.advanceTimersByTimeAsync(61_000);
    await settle();
    expect(env.errors.length).toBeGreaterThan(0); // the error is shown, not swallowed
    env.ctrl.unlatch();
    await settle();
    // what was heard before is not lost: it lies in the input instead of being sent
    expect(env.drafted).toEqual(["eins"]);
    expect(env.sent).toEqual([]);
    expect(env.ctrl.hint).toBe("drafted");
  });
});

describe("the question after 30 minutes (spec 2.4)", () => {
  it("asks once and asks again 30 minutes later when the answer is Continue", async () => {
    const env = await start({ cfg: { listen: "auto" } });
    await settle();
    await vi.advanceTimersByTimeAsync(30 * 60_000);
    await settle();
    expect(env.asked).toHaveLength(1);
    expect(env.asked[0]).toContain("30");
    // a second question while one is open does not start
    await vi.advanceTimersByTimeAsync(1_000);
    await settle();
    expect(env.asked).toHaveLength(1);
    env.answer("continue");
    await settle();
    await vi.advanceTimersByTimeAsync(29 * 60_000);
    await settle();
    expect(env.asked).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(90_000);
    await settle();
    expect(env.asked).toHaveLength(2);
  });

  it("ends the recording after 5 minutes without an answer and drafts its text", async () => {
    const env = await start();
    env.ctrl.latch();
    await settle();
    await vi.advanceTimersByTimeAsync(35 * 60_000);
    await settle();
    expect(env.asked).toHaveLength(1);
    expect(env.drafted.length).toBeGreaterThan(0);
    expect(env.sent).toEqual([]); // not sent, only a draft
    expect(env.ctrl.hint).toBe("drafted");
    expect(env.ctrl.latched).toBe(false);
    expect(env.ctrl.active).toBe(true); // the call listens on
    expect(env.errors).toEqual([]);
  });

  it("ends the recording when the answer is End", async () => {
    const env = await start();
    env.ctrl.latch();
    await settle();
    await vi.advanceTimersByTimeAsync(30 * 60_000);
    await settle();
    env.answer("end");
    await settle();
    expect(env.drafted.length).toBeGreaterThan(0);
    expect(env.ctrl.phase).toBe("listening");
    expect(env.errors).toEqual([]);
  });
});
