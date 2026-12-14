// Pause and play in every phase of the call controller (call.ts, spec 2.4) and the push-to-talk / 🔒 handling,
// with the stubbed environment of callEnv.ts. The pieces of a long recording and the 30-minute question are in
// call.segments.test.ts, hanging up and the required cases in call.hangup.test.ts.
import { describe, expect, it } from "vitest";
import { FakeRecorder, holdToTalk, settle, speakInto, start, talk, useCallEnv } from "./callEnv";

useCallEnv();

describe("automatic listening", () => {
  // the recorder already runs while listening (nothing said at the start is lost): speech must still start the
  // recording phase, otherwise the end of what was said is never noticed and nothing is sent
  it("sends what was said after the pause", async () => {
    const env = await start({ cfg: { listen: "auto", silenceMs: 800 }, said: ["hallo"] });
    await settle(100); // the first 500 ms measure the room
    await talk(1500);
    expect(env.ctrl.phase).toBe("recording");
    await settle(300); // the pause ends what was said
    expect(env.sent).toEqual(["hallo"]);
  });
});

describe("pause and play (spec 2.4)", () => {
  it("pauses the listening and listens again on play", async () => {
    const env = await start({ cfg: { listen: "auto" } });
    expect(env.ctrl.phase).toBe("listening");
    env.ctrl.pause();
    expect(env.ctrl.paused).toBe(true);
    expect(env.ctrl.phase).toBe("listening");
    expect(env.ctrl.level).toBe(0);
    env.ctrl.resume();
    expect(env.ctrl.paused).toBe(false);
    expect(env.ctrl.phase).toBe("listening");
  });

  it("holds the recording at a pause, keeps what was said and goes on", async () => {
    const env = await start({ said: ["erst", "weiter"] });
    env.ctrl.latch();
    await settle();
    expect(env.ctrl.latched).toBe(true); // 🔒 runs without holding
    expect(env.ctrl.phase).toBe("recording");
    const before = env.transcribed;
    env.ctrl.pause();
    await settle();
    // a pause is the end of the piece: it is transcribed and kept, and nothing is recorded while paused
    expect(env.transcribed).toBe(before + 1);
    expect(FakeRecorder.all.filter((r) => r.state === "recording")).toHaveLength(0);
    env.ctrl.resume();
    await settle();
    expect(env.ctrl.latched).toBe(true); // 🔒 survives the pause
    expect(env.ctrl.phase).toBe("recording");
    env.ctrl.unlatch();
    await settle();
    expect(env.sent).toEqual(["erst weiter"]);
  });

  it("holds the reading and goes on at the same place", async () => {
    const env = await start();
    env.ctrl.answered("Hallo");
    await settle();
    expect(env.ctrl.phase).toBe("speaking");
    expect(env.spoke).toEqual(["Hallo"]);
    env.ctrl.pause();
    expect(env.paused).toBe(1);
    expect(env.resumed).toBe(0);
    expect(env.ctrl.paused).toBe(true);
    env.ctrl.resume();
    expect(env.resumed).toBe(1);
    expect(env.ctrl.phase).toBe("speaking");
    env.finishSpeak?.();
    await settle();
    expect(env.ctrl.phase).toBe("listening");
  });

  it("does not read an answer that arrived while paused (Answer ready)", async () => {
    const env = await start();
    env.ctrl.pause();
    env.ctrl.answered("Späte Antwort");
    await settle();
    expect(env.spoke).toEqual([]);
    expect(env.ctrl.ready).toBe(true);
    expect(env.errors).toEqual([]);
    env.ctrl.resume();
    await settle();
    expect(env.spoke).toEqual(["Späte Antwort"]);
    expect(env.ctrl.ready).toBe(false);
  });
});

describe("push-to-talk and 🔒", () => {
  it("holds to talk and sends when the button is released", async () => {
    const env = await start();
    await holdToTalk(env);
    expect(env.ctrl.phase).toBe("recording");
    env.ctrl.pttUp();
    await settle();
    expect(env.sent).toEqual(["eins"]);
    expect(env.ctrl.phase).toBe("waiting");
  });

  it("latches the recording without holding and ends it on the lock", async () => {
    const env = await start();
    env.ctrl.latch();
    await speakInto();
    expect(env.ctrl.latched).toBe(true);
    expect(env.ctrl.phase).toBe("recording");
    env.ctrl.pttUp(); // nothing was held: the lock keeps recording
    await settle();
    expect(env.sent).toEqual([]);
    env.ctrl.unlatch();
    await settle();
    expect(env.ctrl.latched).toBe(false);
    expect(env.sent).toEqual(["eins"]);
  });

  it("latches only in push-to-talk mode", async () => {
    const env = await start({ cfg: { listen: "auto" } });
    env.ctrl.latch();
    expect(env.ctrl.latched).toBe(false);
    expect(env.sent).toEqual([]);
  });
});
