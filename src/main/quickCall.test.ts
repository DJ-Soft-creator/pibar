// Tests of the quick bar's call bridge in the main window (P7, spec 2.4/2.5) with the event bus, the tab
// resolution and the call-mode hooks faked: the one-call rule (a start here ends the bar's call and vice versa,
// without ping-pong), the target resolved once per call (the session stays the same across the switch time), the
// answer travelling back over the tab hook, the release paths (tab closed, Pi stopped, the bar hung up) and the
// errors that travel back to the bar. The three Pflichtfälle of rule 3 are marked: concurrency, rollback
// integrity and error propagation. No DOM: everything is injected (QuickCallDeps).
import { describe, expect, it } from "vitest";
import type { QuickTarget } from "../shared/api";
import { QuickCallEvent } from "../shared/quickCall";
import { createQuickCall, type QuickCallBridge, type QuickCallDeps, type SessionTabLike } from "./quickCall";

/** A session tab the bridge can use */
interface FakeTab extends SessionTabLike {
  sent: string[];
  sendFails: boolean;
}

/** What one test sees */
interface Env {
  bridge: QuickCallBridge;
  /** What the main window sent to the bar, in order */
  events: { event: string; payload: Record<string, unknown> }[];
  listeners: Map<string, ((payload: never) => void)[]>;
  /** The targets the resolution was asked for (one per call while the tab is cached) */
  opened: QuickTarget[];
  tabs: FakeTab[];
  hangUps: number;
  barCall: boolean[];
  notes: string[];
  /** A call runs in this window (the bar's start ends it) */
  inCall: boolean;
  openFails: boolean;
  /** The find-or-create that is still on its way */
  holdOpen: Promise<FakeTab> | null;
  releaseOpen: ((tab: FakeTab) => void) | null;
}

const TARGET: QuickTarget = { kind: "bar", slot: "standard", date: "2026-12-11" };

function makeTab(): FakeTab {
  return {
    alive: true,
    call: null,
    sent: [],
    sendFails: false,
    async send(this: FakeTab, text: string) {
      if (this.sendFails) throw new Error("send failed");
      this.sent.push(text);
    },
  };
}

function setup(over: Partial<QuickCallDeps> = {}): Env & { fire(event: string, payload: unknown): void } {
  const env = {
    events: [] as Env["events"],
    listeners: new Map<string, ((payload: never) => void)[]>(),
    opened: [] as QuickTarget[],
    tabs: [] as FakeTab[],
    hangUps: 0,
    barCall: [] as boolean[],
    notes: [] as string[],
    inCall: false,
    openFails: false,
    holdOpen: null as Promise<FakeTab> | null,
    releaseOpen: null as ((tab: FakeTab) => void) | null,
  } as Env & { bridge: QuickCallBridge };
  const deps: QuickCallDeps = {
    emit: async (event, payload) => {
      env.events.push({ event, payload: (payload ?? {}) as Record<string, unknown> });
    },
    listen: async <T>(event: string, fn: (payload: T) => void) => {
      const list = env.listeners.get(event) ?? [];
      list.push(fn as (payload: never) => void);
      env.listeners.set(event, list);
    },
    open: async (target) => {
      env.opened.push(target);
      if (env.holdOpen) return env.holdOpen;
      if (env.openFails) throw new Error("day session could not be created");
      const tab = makeTab();
      env.tabs.push(tab);
      return tab;
    },
    inCall: () => env.inCall,
    hangUp: () => env.hangUps++,
    setBarCall: (on) => env.barCall.push(on),
    note: (msg) => env.notes.push(msg),
    ...over,
  };
  const bridge = createQuickCall(deps);
  Object.assign(env, {
    bridge,
    fire(event: string, payload: unknown) {
      for (const fn of env.listeners.get(event) ?? []) fn(payload as never);
    },
  });
  return env as Env & { fire(event: string, payload: unknown): void; bridge: QuickCallBridge };
}

/** The bridge, wired and a call started */
function started(): Env & { fire(event: string, payload: unknown): void } {
  const env = setup();
  env.bridge.wire();
  env.fire(QuickCallEvent.start, { target: TARGET });
  return env;
}

const answers = (env: Env) => env.events.filter((e) => e.event === QuickCallEvent.answer);
const closed = (env: Env) => env.events.filter((e) => e.event === QuickCallEvent.closed);
const errors = (env: Env) => env.events.filter((e) => e.event === QuickCallEvent.error);

describe("starting a call from the bar (spec 2.4: one call app-wide)", () => {
  it("ends a running call in this window and takes the 🎙, without answering with a stop", () => {
    const env = setup();
    env.bridge.wire();
    env.inCall = true; // the main window has a call running
    env.fire(QuickCallEvent.start, { target: TARGET });
    expect(env.hangUps).toBe(1); // …it ends here – hangUp() emits no stop of its own, so no ping-pong
    expect(env.events).toHaveLength(0);
    expect(env.bridge.active()).toBe(true);
    expect(env.barCall).toEqual([true]);
  });

  it("dedupes a duplicate start: the running call keeps its target and session", () => {
    const env = started();
    env.inCall = false; // the main window's call ended with the bar's start
    env.fire(QuickCallEvent.start, { target: { kind: "bar", slot: "alternative" } });
    expect(env.bridge.active()).toBe(true);
    expect(env.barCall).toEqual([true]); // the 🎙 was not set twice
    expect(env.opened).toHaveLength(0); // and nothing was resolved twice
  });

  // Pflichtfall 1 – Concurrency: both surfaces at once (the main window's own start ends the bar's call)
  it("never ping-pongs: bar start, main start (stop), bar hang-up (end) and a second start each happen once", () => {
    const env = started();
    // the main window starts its own call: it emits quick-call-stop (callMode.ts) – the bar answers with end
    env.fire(QuickCallEvent.end, undefined);
    // the release tells the bar (it ignores it: its call already ended) – and that is all, no stop of its own
    expect(closed(env)).toEqual([{ event: QuickCallEvent.closed, payload: {} }]);
    expect(env.bridge.active()).toBe(false);
    expect(env.barCall).toEqual([true, false]);
    // a new call from the bar works again, and its end releases once more
    env.fire(QuickCallEvent.start, { target: TARGET });
    env.fire(QuickCallEvent.end, undefined);
    expect(env.bridge.active()).toBe(false);
    expect(env.barCall).toEqual([true, false, true, false]);
    expect(closed(env)).toHaveLength(2);
  });
});

describe("sending into the resolved session", () => {
  it("resolves the frozen target once, sends the text and acks; the session stays the same across the switch time", async () => {
    const env = started();
    env.fire(QuickCallEvent.send, { id: 1, target: TARGET, text: "hallo" });
    await settle();
    expect(env.opened).toEqual([TARGET]);
    const tab = env.tabs[0];
    expect(tab.sent).toEqual(["hallo"]);
    expect(env.events).toContainEqual({ event: QuickCallEvent.acked, payload: { id: 1 } });
    // a second utterance: the call keeps the session it resolved at the first one
    env.fire(QuickCallEvent.send, { id: 2, target: TARGET, text: "nochwas" });
    await settle();
    expect(env.opened).toHaveLength(1);
    expect(tab.sent).toEqual(["hallo", "nochwas"]);
  });

  it("applies the bar's model and screen access before each utterance; a problem does not stop the message", async () => {
    const seen: unknown[] = [];
    const env = setup({
      prepare: async (tab, payload) => {
        seen.push([(tab as FakeTab).sent.length, payload.choice?.thinking, payload.screen?.minutes]);
        return payload.screen ? "no permission" : "";
      },
    });
    env.bridge.wire();
    env.fire(QuickCallEvent.start, { target: TARGET });
    const choice = { model: null, thinking: "high", preset: null };
    env.fire(QuickCallEvent.send, { id: 1, target: TARGET, text: "a", choice, screen: { mode: "share", minutes: 5 } });
    await new Promise((r) => setTimeout(r, 0));
    env.fire(QuickCallEvent.send, { id: 2, target: TARGET, text: "b", choice });
    await new Promise((r) => setTimeout(r, 0));
    expect(seen).toEqual([
      [0, "high", 5],
      [1, "high", undefined],
    ]);
    expect(env.tabs[0]!.sent).toEqual(["a", "b"]);
    expect(errors(env)).toEqual([{ event: QuickCallEvent.error, payload: { id: undefined, msg: "no permission" } }]);
  });

  it("sends without showing the main window: only the tab's send is used", async () => {
    const env = started();
    env.fire(QuickCallEvent.send, { id: 1, target: TARGET, text: "hallo" });
    await settle();
    // no showMain, no quick-sent, no model/thinking: the call travels its own path (spec 2.4)
    expect(env.events.map((e) => e.event)).toEqual([QuickCallEvent.acked]);
  });

  it("brings Pi's answer back over the tab hook and ends with the tab", async () => {
    const env = started();
    env.fire(QuickCallEvent.send, { id: 1, target: TARGET, text: "hallo" });
    await settle();
    const tab = env.tabs[0];
    tab.call!.answered("hi there", false);
    tab.call!.answered("", true);
    expect(answers(env)).toEqual([
      { event: QuickCallEvent.answer, payload: { text: "hi there", failed: false } },
      { event: QuickCallEvent.answer, payload: { text: "", failed: true } },
    ]);
    tab.call!.closed(); // the session was closed in the main window
    await settle();
    expect(closed(env)).toHaveLength(1);
    expect(env.bridge.active()).toBe(false);
    expect(env.barCall).toEqual([true, false]);
  });

  // Pflichtfall 1 – Concurrency: two utterances while the day session is still being found
  it("resolves the target once when two utterances arrive while the find-or-create runs", async () => {
    const env = setup();
    env.bridge.wire();
    env.fire(QuickCallEvent.start, { target: TARGET });
    let release!: (tab: FakeTab) => void;
    env.holdOpen = new Promise<FakeTab>((r) => (release = r));
    env.fire(QuickCallEvent.send, { id: 1, target: TARGET, text: "eins" });
    env.fire(QuickCallEvent.send, { id: 2, target: TARGET, text: "zwei" });
    await settle();
    expect(env.opened).toHaveLength(1); // …and the second utterance waits for it instead of opening again
    const tab = makeTab();
    release(tab);
    env.tabs.push(tab);
    await settle();
    expect(tab.sent).toEqual(["eins", "zwei"]);
    expect(env.opened).toHaveLength(1);
  });

  // Pflichtfall 1 – Concurrency/cancellation: the bar hangs up while the find-or-create is still running
  it("drops an utterance when the call ended while the session was being resolved: no hook, no send", async () => {
    const env = setup();
    env.bridge.wire();
    env.fire(QuickCallEvent.start, { target: TARGET });
    let release!: (tab: FakeTab) => void;
    env.holdOpen = new Promise<FakeTab>((r) => (release = r));
    env.fire(QuickCallEvent.send, { id: 1, target: TARGET, text: "hallo" });
    await settle();
    env.fire(QuickCallEvent.end, undefined); // the bar hangs up while the session is resolved
    const tab = makeTab();
    env.tabs.push(tab);
    release(tab);
    await settle();
    expect(tab.sent).toEqual([]); // the words do not go into a dead call
    expect(tab.call).toBe(null); // and no hook is left on the session (no leak, rule 2b post-await re-check)
    expect(env.bridge.active()).toBe(false);
    expect(closed(env)).toHaveLength(1); // the release happened once, through the hang-up
  });
});

describe("rolling back (rule 2a: the call keeps what it has)", () => {
  // Pflichtfall 2 – Rollback-Integrität: the session could not be resolved or opened
  it("keeps the call when the target could not be resolved: the error goes back, the next utterance retries", async () => {
    const env = started();
    env.openFails = true;
    env.fire(QuickCallEvent.send, { id: 1, target: TARGET, text: "hallo" });
    await settle();
    expect(errors(env)).toEqual([
      { event: QuickCallEvent.error, payload: { id: 1, msg: "day session could not be created" } },
    ]);
    expect(env.bridge.active()).toBe(true); // the call is not torn down by a failed send
    expect(env.tabs).toHaveLength(0); // and nothing was half-opened
    env.openFails = false;
    env.fire(QuickCallEvent.send, { id: 2, target: TARGET, text: "gleich nochmal" });
    await settle();
    expect(env.opened).toHaveLength(2); // the retry resolves the target
    expect(env.tabs[0].sent).toEqual(["gleich nochmal"]);
    expect(env.events).toContainEqual({ event: QuickCallEvent.acked, payload: { id: 2 } });
  });

  it("keeps the resolved session when the send itself fails: no re-resolution, no ack", async () => {
    const env = started();
    env.fire(QuickCallEvent.send, { id: 1, target: TARGET, text: "hallo" });
    await settle();
    const tab = env.tabs[0];
    tab.sendFails = true;
    env.fire(QuickCallEvent.send, { id: 2, target: TARGET, text: "kaputt" });
    await settle();
    expect(errors(env)).toEqual([{ event: QuickCallEvent.error, payload: { id: 2, msg: "send failed" } }]);
    expect(env.opened).toHaveLength(1); // the session stays the one that was resolved
    expect(env.bridge.active()).toBe(true);
  });

  it("releases the call with the reason when the session died during it", async () => {
    const env = started();
    env.fire(QuickCallEvent.send, { id: 1, target: TARGET, text: "hallo" });
    await settle();
    env.tabs[0].alive = false; // Pi stopped in the main window
    env.fire(QuickCallEvent.send, { id: 2, target: TARGET, text: "nochwas" });
    await settle();
    expect(closed(env)).toEqual([{ event: QuickCallEvent.closed, payload: { reason: "Pi has stopped." } }]);
    expect(env.bridge.active()).toBe(false);
    expect(env.barCall).toEqual([true, false]);
  });

  // Pflichtfall 1 – Concurrency: the end paths meet (tab closed and the bar hung up at the same time)
  it("releases once when the tab closes and the bar hangs up together", async () => {
    const env = started();
    env.fire(QuickCallEvent.send, { id: 1, target: TARGET, text: "hallo" });
    await settle();
    const tab = env.tabs[0];
    const hook = tab.call!;
    hook.closed(); // the tab closes in the main window …
    env.fire(QuickCallEvent.end, undefined); // … and the bar hangs up at the same moment
    await settle();
    expect(closed(env)).toHaveLength(1);
    expect(env.barCall).toEqual([true, false]);
    expect(env.bridge.active()).toBe(false);
  });

  it("does not tear down a newer hook of the same session when it releases", async () => {
    const env = started();
    env.fire(QuickCallEvent.send, { id: 1, target: TARGET, text: "hallo" });
    await settle();
    const tab = env.tabs[0];
    const newer = { answered: () => undefined, closed: () => undefined }; // the main window's own call took over
    tab.call = newer;
    env.fire(QuickCallEvent.end, undefined);
    await settle();
    expect(tab.call).toBe(newer); // the older release leaves the newer hook alone
    expect(env.bridge.active()).toBe(false);
  });
});

describe("error propagation (rule 2b: the error reaches the bar)", () => {
  // Pflichtfall 3 – Fehler-Propagation: a send without a call, a start without a target, a broken listener
  it("tells the bar when a send arrives without a running call", async () => {
    const env = setup();
    env.bridge.wire();
    env.fire(QuickCallEvent.send, { id: 7, target: TARGET, text: "hallo" });
    await settle();
    expect(errors(env)).toEqual([
      { event: QuickCallEvent.error, payload: { id: 7, msg: "The quick bar's call is not running." } },
    ]);
  });

  it("tells the bar when the call has no target", async () => {
    const env = setup();
    env.bridge.wire();
    env.fire(QuickCallEvent.start, {});
    env.fire(QuickCallEvent.send, { id: 1, target: TARGET, text: "hallo" });
    await settle();
    expect(errors(env)).toEqual([
      { event: QuickCallEvent.error, payload: { id: 1, msg: "The quick bar's call has no target." } },
    ]);
  });

  it("shows a bridge listener that cannot be registered instead of dying silently", async () => {
    const env = setup({
      listen: async () => {
        throw new Error("listener broken");
      },
    });
    env.bridge.wire();
    await settle();
    // the wire registers the three listeners of the bridge; every failure is shown, none is swallowed
    expect(env.notes).toHaveLength(3);
    for (const note of env.notes) expect(note).toBe("Call mode: listener broken");
  });
});

/** Let the queued microtasks and timers run (the bridge is fully asynchronous) */
async function settle() {
  for (let i = 0; i < 6; i++) await Promise.resolve();
  await new Promise((r) => setTimeout(r, 0));
}
