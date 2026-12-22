// Hanging up (rule 2a) and the required cases of the call controller (call.ts): concurrency, rollback integrity
// and error propagation (rules 2b and 3), with the stubbed environment of callEnv.ts. Pause/play and push-to-talk
// are in call.pause.test.ts, the pieces of a long recording in call.segments.test.ts.
import { describe, expect, it, vi } from "vitest";
import { holdToTalk, makeEnv, mic, settle, start, useCallEnv } from "./callEnv";

useCallEnv();

describe("hanging up (rule 2a)", () => {
  it("hands what was heard over before tearing the call down", async () => {
    const env = await start({ said: ["hallo"] });
    await holdToTalk(env);
    const ended = await env.ctrl.hangUp();
    await settle();
    expect(ended).toBe(true);
    expect(env.drafted).toEqual(["hallo"]);
    // the draft came first: the call was not ended yet when the app got it
    expect(env.draftedPhases).toEqual(["recording"]);
    expect(env.ctrl.phase).toBe("ended");
    expect(env.stopped).toBeGreaterThan(0); // the reading is stopped, the microphone closed
  });

  it("ends the call once when it is hung up twice at once", async () => {
    const env = await start({ said: ["hallo"] });
    await holdToTalk(env);
    const [a, b] = await Promise.all([env.ctrl.hangUp(), env.ctrl.hangUp()]);
    await settle();
    expect([a, b]).toEqual([true, true]);
    expect(env.drafted).toEqual(["hallo"]);
    expect(env.draftedPhases).toHaveLength(1);
    expect(env.ctrl.phase).toBe("ended");
  });

  it("keeps the call and the words when the app refuses the draft", async () => {
    const env = await start({ said: ["hallo"] });
    await holdToTalk(env);
    env.draftFails = true;
    expect(await env.ctrl.hangUp()).toBe(false);
    // no half-ended session: the call still runs and says why
    expect(env.ctrl.phase).not.toBe("ended");
    expect(env.errors).toEqual(["draft refused"]);
    env.draftFails = false;
    expect(await env.ctrl.hangUp()).toBe(true);
    expect(env.drafted).toEqual(["hallo"]);
    expect(env.ctrl.phase).toBe("ended");
  });
});

describe("hanging up answers at once", () => {
  it("throws the silence of the automatic mode away instead of transcribing it", async () => {
    const env = await start({ cfg: { listen: "auto" }, said: ["Untertitel der Amara.org-Community"] });
    await settle(500); // the call listens, nobody speaks
    expect(await env.ctrl.hangUp()).toBe(true);
    expect(env.transcribed).toBe(0);
    expect(env.drafted).toEqual([]);
    expect(env.ctrl.phase).toBe("ended");
  });

  it("still hands over what is being said in the automatic mode", async () => {
    const env = await start({ cfg: { listen: "auto" }, said: ["hallo"] });
    await settle(100); // the room is measured
    mic.db = -20;
    await settle(50);
    expect(env.ctrl.phase).toBe("recording");
    expect(await env.ctrl.hangUp()).toBe(true);
    expect(env.drafted).toEqual(["hallo"]);
  });

  it("closes the microphone and says so while the last words are still transcribed", async () => {
    const env = await start({ said: ["hallo"] });
    await holdToTalk(env);
    let finish!: () => void;
    env.transcribeWaits = new Promise<void>((r) => (finish = r));
    const changes = env.changes;
    const done = env.ctrl.hangUp();
    await settle();
    expect(env.ctrl.ending).toBe(true);
    expect(env.changes).toBeGreaterThan(changes); // the bar shows it after the first click
    expect(mic.stream?.stopped).toBe(1);
    expect(env.ctrl.phase).not.toBe("ended");
    finish();
    expect(await done).toBe(true);
    expect(env.ctrl.ending).toBe(false);
    expect(env.drafted).toEqual(["hallo"]);
  });

  it("listens again when the app refused the draft", async () => {
    const env = await start({ said: ["hallo"] });
    await holdToTalk(env);
    env.draftFails = true;
    expect(await env.ctrl.hangUp()).toBe(false);
    expect(env.ctrl.ending).toBe(false);
    expect(env.ctrl.phase).toBe("listening");
    expect(mic.opens).toBe(2); // the microphone was closed at once and is open again
  });
});

describe("concurrency and errors (rules 2b and 3)", () => {
  it("keeps what was said when ⏸ comes while the recording is sent", async () => {
    const env = await start({ said: ["hallo"] });
    await holdToTalk(env);
    env.ctrl.unlatch(); // ends the recording and sends
    env.ctrl.pause(); // ⏸ while the piece is on its way
    await settle();
    expect(env.sent).toEqual(["hallo"]);
    expect(env.errors).toEqual([]);
  });

  it("does not cut a piece while the call is paused", async () => {
    const env = await start();
    env.ctrl.latch();
    await settle();
    env.ctrl.pause();
    await settle();
    const before = env.transcribed;
    await vi.advanceTimersByTimeAsync(130_000);
    await settle();
    expect(env.transcribed).toBe(before);
    expect(env.errors).toEqual([]);
  });

  it("opens the microphone once for parallel starts and lets the error through", async () => {
    const env = makeEnv();
    const [a, b] = await Promise.allSettled([env.ctrl.start(), env.ctrl.start()]);
    expect(mic.opens).toBe(1);
    expect(a.status).toBe("fulfilled");
    expect(b.status).toBe("fulfilled");
    expect(env.ctrl.phase).toBe("listening");
    expect(env.errors).toEqual([]);
  });

  it("lets a microphone that cannot be opened reach the caller", async () => {
    mic.fails = true;
    const env = makeEnv();
    await expect(env.ctrl.start()).rejects.toThrow("denied");
    expect(env.ctrl.phase).toBe("ended");
    expect(env.ctrl.active).toBe(false);
  });

  it("shows a transcription error and keeps listening", async () => {
    const env = await start();
    await holdToTalk(env);
    env.transcribeFails = true;
    env.ctrl.unlatch();
    await settle();
    expect(env.errors).toEqual(["transcribe failed"]);
    expect(env.sent).toEqual([]);
    expect(env.ctrl.phase).toBe("listening");
  });

  it("shows a send error and keeps listening", async () => {
    const env = await start();
    await holdToTalk(env);
    env.sendFails = true;
    env.ctrl.unlatch();
    await settle();
    expect(env.errors).toEqual(["send failed"]);
    expect(env.ctrl.phase).toBe("listening");
  });
});
