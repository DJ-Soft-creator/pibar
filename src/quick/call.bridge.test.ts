// Rolling back (rule 2a: nothing is lost when a call ends) and error propagation (rule 2b: an error is shown,
// never swallowed) of the quick bar's call (P7), with the environment of callBarEnv.ts and the bridge answers
// (error, closed). Starting the call and the blocked start are in call.bar.test.ts.
import { describe, expect, it } from "vitest";
import { QuickCallEvent } from "../shared/quickCall";
import { mic, settle, setup, started, useBarCallEnv } from "./callBarEnv";

useBarCallEnv();

describe("rolling back (rule 2a: nothing is lost when a call ends)", () => {
  // Pflichtfall 2 – Rollback-Integrität: the draft is refused while hanging up
  it("keeps the words when the input refuses the draft: the call stays alive and hands them over again", async () => {
    const env = await started();
    env.ctrl!.pttDown(); // a recording runs: what was said must become a draft, not be lost
    await settle();
    env.breakDraft("draft refused");
    await env.call.hangUp();
    expect(env.call.running()).toBe(true); // the app refused the draft: the call stays (the reason is shown)
    expect(env.events.filter((e) => e.event === QuickCallEvent.end)).toHaveLength(0);
    expect(env.errors).toContain("draft refused");
    env.breakDraft(null);
    await env.call.hangUp();
    expect(env.call.running()).toBe(false);
    expect(env.drafts).toEqual(["eins"]); // the words survived the refusal and lie in the input now
    expect(env.events.filter((e) => e.event === QuickCallEvent.end)).toHaveLength(1);
  });

  it("puts what was heard into the input before the call is torn down (hang up while recording)", async () => {
    const env = await started();
    env.ctrl!.pttDown();
    await settle();
    void env.call.hangUp();
    await settle();
    expect(env.drafts).toEqual(["eins"]); // the draft is committed first …
    expect(env.call.running()).toBe(false); // … the teardown comes after (rule 2a)
    expect(env.surfaces[0].disposed).toBe(1);
    expect(env.placed).toBe(1);
  });

  // Pflichtfall 1 – Concurrency: a hang-up while the microphone is still being asked for
  it("commits nothing when the call is hung up while the microphone is being asked for", async () => {
    mic.mode = "slow";
    const env = setup();
    env.call.wire();
    const first = env.call.start();
    await settle(); // the start reaches getUserMedia and holds there
    await env.call.hangUp(); // the tap hides the attempt before the microphone answered
    mic.release!();
    await first;
    expect(env.call.running()).toBe(false);
    expect(env.call.pending()).toBe(false);
    expect(env.surfaces).toHaveLength(0); // the call bar never came to the bar
    expect(env.events.map((e) => e.event)).toEqual([QuickCallEvent.start, QuickCallEvent.end]);
  });

  it("keeps the call session when the answer arrives during the hang-up", async () => {
    // the reading holds (the fake voice does not finish): the answer is still being read when the hang-up comes
    const env = await started({ speak: () => new Promise<void>(() => undefined) });
    env.fire(QuickCallEvent.answer, { text: "hi", failed: false });
    await settle();
    expect(env.ctrl?.phase).toBe("speaking");
    await env.call.hangUp(); // the hang-up and the answer meet: the call ends once, the answer is not read
    expect(env.call.running()).toBe(false);
    env.fire(QuickCallEvent.answer, { text: "late", failed: false }); // after the hang-up: nothing to read it into
    expect(env.call.running()).toBe(false);
    expect(env.events.filter((e) => e.event === QuickCallEvent.end)).toHaveLength(1);
  });
});

describe("error propagation (rule 2b: an error is shown, never swallowed)", () => {
  // Pflichtfall 3 – Fehler-Propagation: the main window cannot take the call
  it("shows a start the main window could not take and leaves no call behind", async () => {
    const env = setup();
    env.call.wire();
    env.breakEmit("event bus down");
    await env.call.start();
    expect(env.errors).toEqual(["event bus down"]);
    expect(env.call.running()).toBe(false);
    expect(env.call.pending()).toBe(false);
    expect(env.events).toHaveLength(0); // the main window never heard of the call: nothing to release
    env.breakEmit(null);
    await env.call.start(); // the next try works
    expect(env.call.running()).toBe(true);
  });

  // Pflichtfall 3 – Fehler-Propagation: a send the main window refused travels back into the bar
  it("shows a refused send in the bar and lets the call listen on", async () => {
    const env = await started();
    env.ctrl!.pttDown();
    await settle();
    env.ctrl!.pttUp();
    await settle();
    expect(env.ctrl?.phase).toBe("waiting");
    env.fire(QuickCallEvent.error, { id: 1, msg: "session gone" });
    await settle();
    expect(env.errors).toContain("session gone");
    expect(env.call.running()).toBe(true); // the call survives a refused send
    expect(env.ctrl?.phase).toBe("listening");
  });

  it("shows a stray error of the main window (not tied to a send) and a broken bus on the send", async () => {
    const env = await started();
    env.fire(QuickCallEvent.error, { msg: "stray" });
    expect(env.errors).toEqual(["stray"]);
    env.breakEmit("event bus down");
    env.ctrl!.pttDown();
    await settle();
    env.ctrl!.pttUp();
    await settle();
    expect(env.errors).toContain("event bus down"); // the send failed: the bar shows it (rule 2b)
    expect(env.call.running()).toBe(true);
  });

  it("hangs up with the reason when the tab of the call closed (quick-call-closed)", async () => {
    const env = await started();
    env.fire(QuickCallEvent.closed, { reason: "Pi has stopped." });
    await settle();
    expect(env.errors).toContain("Pi has stopped.");
    expect(env.call.running()).toBe(false);
    expect(env.events.filter((e) => e.event === QuickCallEvent.end)).toHaveLength(1);
  });

  it("shows a bridge listener that cannot be registered", async () => {
    const env = setup({
      listen: async () => {
        throw new Error("listener broken");
      },
    });
    env.call.wire();
    await settle();
    expect(env.errors).toContain("listener broken");
  });
});
