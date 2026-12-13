// Tests of the quick bar's call (P7, spec 2.4/2.5) with the microphone, the call bar surface and the bridge to
// the main window faked: the start latch (📞 button and quick-call event against each other), the target frozen
// at the start, the draft that goes into the input BEFORE the teardown, the blocked start (WKWebView without a
// user gesture) and the bridge answers (ack, error, answer, closed, stop). The three Pflichtfälle of rule 3 are
// marked: concurrency, rollback integrity and error propagation. Vitest runs without a DOM, so the browser parts
// the call uses are stubbed below (the pattern of src/shared/call.test.ts).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { QuickTarget } from "../shared/api";
import type { CallController } from "../shared/call";
import { QuickCallEvent } from "../shared/quickCall";
import { createBarCall, type BarCallDeps, type BarCall, type CallSurface } from "./call";

/** The microphone the bar's call opens; "denied" = NotAllowedError (blocked, no gesture), "error" = anything else */
type MicMode = "ok" | "denied" | "error" | "slow";

let micMode: MicMode = "ok";
let micOpens = 0;
/** The getUserMedia that is still being asked for (mode "slow"): the test releases it */
let micRelease: (() => void) | null = null;

class FakeStream {
  stopped = 0;
  getTracks() {
    return [{ stop: () => this.stopped++ }];
  }
}

class FakeRecorder {
  static isTypeSupported(mime: string) {
    return mime.startsWith("audio/webm");
  }
  state = "recording";
  mimeType = "audio/webm;codecs=opus";
  ondataavailable: ((e: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  start() {}
  stop() {
    if (this.state === "inactive") return;
    this.state = "inactive";
    this.ondataavailable?.({ data: new Blob([new Uint8Array(2000)], { type: this.mimeType }) });
    this.onstop?.();
  }
}

class FakeAnalyser {
  fftSize = 0;
  getFloatTimeDomainData(buf: Float32Array) {
    buf.fill(0.01);
  }
}

class FakeAudioContext {
  destination = {} as AudioNode;
  async resume() {}
  async close() {}
  createMediaStreamSource(_s: MediaStream) {
    return { connect: () => undefined } as unknown as AudioNode;
  }
  createAnalyser() {
    return new FakeAnalyser() as unknown as AnalyserNode;
  }
  createGain() {
    return { gain: { value: 0 }, connect: (n: AudioNode) => n } as unknown as GainNode;
  }
}

class FakeFileReader {
  result = "";
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  readAsDataURL(blob: Blob) {
    this.result = `data:${blob.type};base64,AAAA`;
    this.onload?.();
  }
}

/** The window, navigator and recorders the call needs, without a DOM */
function installBrowser() {
  const g = globalThis as unknown as Record<string, unknown>;
  g.window = {
    AudioContext: FakeAudioContext,
    setInterval: (fn: () => void, ms: number) => setInterval(fn, ms),
    clearInterval: (id: number) => clearInterval(id),
  };
  const nav = g.navigator ?? {};
  Object.defineProperty(g, "navigator", {
    value: {
      ...nav,
      mediaDevices: {
        getUserMedia: async () => {
          micOpens++;
          if (micMode === "denied") throw new DOMException("denied", "NotAllowedError");
          if (micMode === "error") throw new Error("no microphone");
          if (micMode === "slow")
            await new Promise<void>((resolve) => {
              micRelease = resolve;
            });
          return new FakeStream();
        },
      },
    },
    configurable: true,
    writable: true,
  });
  g.MediaRecorder = FakeRecorder;
  g.FileReader = FakeFileReader;
}

/** What one test sees: the events to the main window, the errors, the drafts and the surfaces */
interface Env {
  call: BarCall;
  /** What the bar sent to the main window, in order */
  events: { event: string; payload: Record<string, unknown> }[];
  errors: string[];
  drafts: string[];
  /** The listeners the bar registered for the main window's events */
  listeners: Map<string, ((payload: never) => void)[]>;
  ctrl: CallController | null;
  surfaces: { disposed: number; updates: number }[];
  placed: number;
  fallbacks: boolean[];
  changes: number;
  /** The words a piece is transcribed into (counted up: "eins", "zwei", …) */
  said: string[];
}

/** The knobs a test turns while it runs */
interface Knobs {
  /** fire an event of the main window at the bar's listeners */
  fire(event: string, payload: unknown): void;
  /** make the hand-over to the main window fail (null = it works again) */
  breakEmit(msg: string | null): void;
  /** refuse drafts (null = the input takes them again) */
  breakDraft(msg: string | null): void;
  /** change what the picker would hand the call now (the frozen target does not change with it) */
  setTarget(next: QuickTarget): void;
}

function setup(over: Partial<BarCallDeps> = {}): Env & Knobs {
  let target: QuickTarget = { kind: "bar", slot: "standard", date: "2026-12-11" };
  let emitFails = false;
  let draftFails = false;
  const env = {
    call: null as unknown as BarCall,
    events: [] as Env["events"],
    errors: [] as string[],
    drafts: [] as string[],
    listeners: new Map<string, ((payload: never) => void)[]>(),
    ctrl: null as CallController | null,
    surfaces: [] as Env["surfaces"],
    placed: 0,
    fallbacks: [] as boolean[],
    changes: 0,
    said: ["eins", "zwei", "drei"],
    fire(event: string, payload: unknown) {
      for (const fn of env.listeners.get(event) ?? []) fn(payload as never);
    },
    breakEmit(msg: string | null) {
      emitFails = msg !== null;
    },
    breakDraft(msg: string | null) {
      draftFails = msg !== null;
    },
    setTarget(next: QuickTarget) {
      target = next;
    },
  } as Env & Knobs;
  const deps: BarCallDeps = {
    target: () => target,
    callCfg: () => ({ listen: "ptt" }),
    emit: async (event, payload) => {
      if (emitFails) throw new Error("event bus down");
      env.events.push({ event, payload: (payload ?? {}) as Record<string, unknown> });
    },
    listen: async <T>(event: string, fn: (payload: T) => void) => {
      const list = env.listeners.get(event) ?? [];
      list.push(fn as (payload: never) => void);
      env.listeners.set(event, list);
    },
    transcribe: async () => env.said.shift() ?? "wort",
    speak: async () => undefined,
    stopSpeaking: () => undefined,
    pauseSpeaking: () => undefined,
    resumeSpeaking: () => undefined,
    draft: (text) => {
      if (draftFails) throw new Error("draft refused");
      env.drafts.push(text);
    },
    surface: (ctrl, _onHangUp) => {
      env.ctrl = ctrl;
      const s = { disposed: 0, updates: 0 };
      env.surfaces.push(s);
      return {
        el: {} as HTMLElement,
        update: () => s.updates++,
        ask: async () => "end" as const,
        dispose: () => s.disposed++,
      } satisfies CallSurface;
    },
    place: (el) => {
      if (el) env.placed++;
    },
    fallback: (show) => env.fallbacks.push(show),
    changed: () => env.changes++,
    error: (msg) => env.errors.push(msg),
    ...over,
  };
  env.call = createBarCall(deps);
  return env;
}

/** The bar's call, wired and started; the controller is reachable through env.ctrl (the surface saw it) */
async function started(over: Partial<BarCallDeps> = {}): Promise<Env & Knobs> {
  const env = setup(over);
  env.call.wire();
  await env.call.start();
  return env;
}

/** Hold the talk button until the recording runs, then release it: what was said is transcribed and sent */
async function utter(env: Env): Promise<void> {
  env.ctrl!.pttDown();
  await settle();
  env.ctrl!.pttUp();
  await settle();
}

async function settle(ms = 0) {
  for (let i = 0; i < 8; i++) await vi.advanceTimersByTimeAsync(ms);
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-12T10:00:00Z"));
  micMode = "ok";
  micOpens = 0;
  micRelease = null;
  installBrowser();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("starting a call in the bar (spec 2.4/2.5)", () => {
  it("asks the main window for the call, opens the microphone once and puts the call bar in the bar", async () => {
    const env = await started();
    expect(env.call.running()).toBe(true);
    expect(env.call.pending()).toBe(false);
    expect(env.events).toEqual([
      { event: QuickCallEvent.start, payload: { target: { kind: "bar", slot: "standard", date: "2026-12-11" } } },
    ]);
    expect(micOpens).toBe(1);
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
    expect(micOpens).toBe(1);
    expect(env.events.filter((e) => e.event === QuickCallEvent.start)).toHaveLength(1);
    expect(env.surfaces).toHaveLength(1);
  });

  it("ignores a start while a call runs or a start is on its way", async () => {
    micMode = "slow";
    const env = setup();
    env.call.wire();
    const first = env.call.start();
    expect(env.call.pending()).toBe(true);
    expect(env.call.running()).toBe(true); // the controller exists while the microphone is being asked for
    await env.call.start(); // the quick-call event during the button start: nothing happens
    await env.call.start();
    await settle(); // the start reaches getUserMedia and holds there
    micRelease!();
    await first;
    expect(micOpens).toBe(1);
    expect(env.events.filter((e) => e.event === QuickCallEvent.start)).toHaveLength(1);
    await env.call.start(); // and while the call runs: still one call
    expect(micOpens).toBe(1);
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
    micMode = "slow";
    const env = setup();
    env.call.wire();
    const first = env.call.start();
    await settle(); // the start reaches getUserMedia and holds there
    await env.call.hangUp(); // the tap hides the attempt before the microphone answered
    micRelease!();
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

describe("the blocked start (spec 2.5: WKWebView without a user gesture)", () => {
  it('shows the "Start call" button, releases the main window and starts from the button', async () => {
    micMode = "denied";
    const env = setup();
    env.call.wire();
    await env.call.start();
    expect(env.call.blocked()).toBe(true);
    expect(env.call.running()).toBe(false);
    expect(env.fallbacks).toEqual([true]); // shown when blocked (a new start hides it first)
    // the main window already heard of the call – the failed attempt releases it again
    expect(env.events.map((e) => e.event)).toEqual([QuickCallEvent.start, QuickCallEvent.end]);
    // the button (a real user gesture) starts the call again
    micMode = "ok";
    await env.call.start();
    expect(env.call.blocked()).toBe(false);
    expect(env.call.running()).toBe(true);
    expect(env.fallbacks).toEqual([true, false]); // the retry hides the button
    expect(env.events.filter((e) => e.event === QuickCallEvent.start)).toHaveLength(2);
    expect(env.errors).toHaveLength(0); // blocked is not an error: the button is the answer
  });

  it("shows a microphone failure that is not a missing gesture as an error", async () => {
    micMode = "error";
    const env = setup();
    env.call.wire();
    await env.call.start();
    expect(env.call.blocked()).toBe(false);
    expect(env.errors).toContain("no microphone");
    expect(env.call.running()).toBe(false);
    expect(env.events.map((e) => e.event)).toEqual([QuickCallEvent.start, QuickCallEvent.end]);
  });

  it("clears a leftover fallback when the bar opened fresh and when the main window takes over", async () => {
    micMode = "denied";
    const env = setup();
    env.call.wire();
    await env.call.start();
    expect(env.call.blocked()).toBe(true);
    env.call.dismissed(); // quick-show: the leftover button is cleared
    expect(env.call.blocked()).toBe(false);
    expect(env.fallbacks[env.fallbacks.length - 1]).toBe(false);
    micMode = "ok";
    await env.call.start();
    await env.call.hangUp();
    micMode = "denied";
    await env.call.start();
    expect(env.call.blocked()).toBe(true);
    env.fire(QuickCallEvent.stop, undefined); // the main window starts its own call: the attempt goes away
    expect(env.call.blocked()).toBe(false);
  });
});
