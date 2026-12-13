// Starting a call in the quick bar (P7, spec 2.4/2.5) and the blocked start (WKWebView without a user gesture),
// with the environment of callBarEnv.ts: the start latch (📞 button and quick-call event against each other), the
// target frozen at the start, the call bar in the bar and the bridge answers (ack, stop). The rollback and the
// error propagation are in call.bridge.test.ts.
import { describe, expect, it } from "vitest";
import { QuickCallEvent } from "../shared/quickCall";
import { mic, settle, setup, started, utter, useBarCallEnv } from "./callBarEnv";

useBarCallEnv();

describe("starting a call in the bar (spec 2.4/2.5)", () => {
  it("asks the main window for the call, opens the microphone once and puts the call bar in the bar", async () => {
    const env = await started();
    expect(env.call.running()).toBe(true);
    expect(env.call.pending()).toBe(false);
    expect(env.events).toEqual([
      { event: QuickCallEvent.start, payload: { target: { kind: "bar", slot: "standard", date: "2026-12-11" } } },
    ]);
    expect(mic.opens).toBe(1);
    expect(env.placed).toBe(1);
    expect(env.ctrl?.phase).toBe("listening");
  });

  it("freezes the target at the start: the call keeps it until hang up, also across the switch time", async () => {
    const env = await started();
    // the picker moves on (the user switched the target while the call runs) – the call does not follow
    env.setTarget({ kind: "bar", slot: "alternative" });
    await utter(env); // ptt: what was said is transcribed and sent
    const sent = env.events.find((e) => e.event === QuickCallEvent.send);
    expect(sent?.payload.target).toEqual({ kind: "bar", slot: "standard", date: "2026-12-11" });
    expect(sent?.payload.text).toBe("eins");
  });

  it("sends the text with an id and waits for the ack of the main window", async () => {
    const env = setup();
    env.call.wire();
    await env.call.start();
    env.ctrl!.pttDown();
    await settle();
    env.ctrl!.pttUp();
    await settle();
    const sent = env.events.find((e) => e.event === QuickCallEvent.send);
    expect(sent?.payload.id).toBe(1);
    // the send is still waiting for the ack: the call waits for the answer and the text was not lost
    expect(env.ctrl?.phase).toBe("waiting");
    env.fire(QuickCallEvent.acked, { id: 1 });
    await settle();
    expect(env.ctrl?.phase).toBe("waiting"); // the ack settles the send; the call waits for Pi's answer
    env.fire(QuickCallEvent.answer, { text: "hi", failed: false });
    await settle();
    expect(env.ctrl?.phase).toBe("listening"); // the answer was read, the call listens on
  });

  // Pflichtfall 1 – Concurrency: the 📞 button and the quick-call event at the same time
  it("starts once when the button and the quick-call event start at the same time", async () => {
    const env = setup();
    env.call.wire();
    const [a, b] = [env.call.start(), env.call.start()];
    await Promise.all([a, b]);
    expect(mic.opens).toBe(1);
    expect(env.events.filter((e) => e.event === QuickCallEvent.start)).toHaveLength(1);
    expect(env.surfaces).toHaveLength(1);
  });

  it("ignores a start while a call runs or a start is on its way", async () => {
    mic.mode = "slow";
    const env = setup();
    env.call.wire();
    const first = env.call.start();
    expect(env.call.pending()).toBe(true);
    expect(env.call.running()).toBe(true); // the controller exists while the microphone is being asked for
    await env.call.start(); // the quick-call event during the button start: nothing happens
    await env.call.start();
    await settle(); // the start reaches getUserMedia and holds there
    mic.release!();
    await first;
    expect(mic.opens).toBe(1);
    expect(env.events.filter((e) => e.event === QuickCallEvent.start)).toHaveLength(1);
    await env.call.start(); // and while the call runs: still one call
    expect(mic.opens).toBe(1);
  });

  it("hangs up when the tap comes during a running call and ends the call once", async () => {
    const env = await started();
    await env.call.hangUp();
    expect(env.call.running()).toBe(false);
    expect(env.events.filter((e) => e.event === QuickCallEvent.end)).toHaveLength(1);
    await env.call.hangUp(); // a second hang-up is no error and sends nothing again
    expect(env.events.filter((e) => e.event === QuickCallEvent.end)).toHaveLength(1);
  });

  // Pflichtfall 1 – Concurrency: both surfaces at once (the main window's start ends the bar's call)
  it("ends the call when the main window starts its own (quick-call-stop) and never answers with a stop", async () => {
    const env = await started();
    env.fire(QuickCallEvent.stop, undefined);
    await settle();
    expect(env.call.running()).toBe(false);
    // the bar tells the main window with quick-call-end – and that is all: no stop of its own, no ping-pong
    const order = env.events.map((e) => e.event);
    expect(order).toEqual([QuickCallEvent.start, QuickCallEvent.end]);
    env.fire(QuickCallEvent.stop, undefined); // a second stop while no call runs changes nothing
    expect(env.events.map((e) => e.event)).toEqual([QuickCallEvent.start, QuickCallEvent.end]);
  });
});

describe("the blocked start (spec 2.5: WKWebView without a user gesture)", () => {
  it('shows the "Start call" button, releases the main window and starts from the button', async () => {
    mic.mode = "denied";
    const env = setup();
    env.call.wire();
    await env.call.start();
    expect(env.call.blocked()).toBe(true);
    expect(env.call.running()).toBe(false);
    expect(env.fallbacks).toEqual([true]); // shown when blocked (a new start hides it first)
    // the main window already heard of the call – the failed attempt releases it again
    expect(env.events.map((e) => e.event)).toEqual([QuickCallEvent.start, QuickCallEvent.end]);
    // the button (a real user gesture) starts the call again
    mic.mode = "ok";
    await env.call.start();
    expect(env.call.blocked()).toBe(false);
    expect(env.call.running()).toBe(true);
    expect(env.fallbacks).toEqual([true, false]); // the retry hides the button
    expect(env.events.filter((e) => e.event === QuickCallEvent.start)).toHaveLength(2);
    expect(env.errors).toHaveLength(0); // blocked is not an error: the button is the answer
  });

  it("shows a microphone failure that is not a missing gesture as an error", async () => {
    mic.mode = "error";
    const env = setup();
    env.call.wire();
    await env.call.start();
    expect(env.call.blocked()).toBe(false);
    expect(env.errors).toContain("no microphone");
    expect(env.call.running()).toBe(false);
    expect(env.events.map((e) => e.event)).toEqual([QuickCallEvent.start, QuickCallEvent.end]);
  });

  it("clears a leftover fallback when the bar opened fresh and when the main window takes over", async () => {
    mic.mode = "denied";
    const env = setup();
    env.call.wire();
    await env.call.start();
    expect(env.call.blocked()).toBe(true);
    env.call.dismissed(); // quick-show: the leftover button is cleared
    expect(env.call.blocked()).toBe(false);
    expect(env.fallbacks[env.fallbacks.length - 1]).toBe(false);
    mic.mode = "ok";
    await env.call.start();
    await env.call.hangUp();
    mic.mode = "denied";
    await env.call.start();
    expect(env.call.blocked()).toBe(true);
    env.fire(QuickCallEvent.stop, undefined); // the main window starts its own call: the attempt goes away
    expect(env.call.blocked()).toBe(false);
  });
});
