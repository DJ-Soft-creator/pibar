// Tests of the collector in the main window (P8, spec 2.6): the notes in their store, the timer, the one send per
// target and the state the bar draws. The three Pflichtfälle of rule 3 are marked: concurrency (timer, "send now"
// and the app start at the same time make one message), rollback integrity (a failed send keeps every note and
// the next try sends it; a restart sends what is still due) and error propagation (the failure reaches the bar's
// state and its caller instead of turning into an empty collection).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BarCfg, QuickTarget } from "../shared/api";
import { cleanBar } from "../shared/barTarget";
import { CollectorEvent, groupOfTarget, type CollectorState } from "../shared/collector";
import { RETRY_MS, createCollector, type CollectorDeps } from "./collector";

const NOW = new Date(2026, 11, 11, 14, 0, 0).getTime();
const DAY: QuickTarget = { kind: "bar", slot: "standard", date: "2026-12-11" };
const OTHER: QuickTarget = { kind: "bar", slot: "alternative", date: "2026-12-11" };
const GROUP = groupOfTarget(DAY);

/** A promise the test settles itself, so a send can be held open */
function deferred() {
  let resolve!: () => void;
  let reject!: (e: Error) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** The bar settings the collector works with: collecting on, waiting `minutes` after the last note */
function bar(minutes = 10): BarCfg {
  return { ...cleanBar(null), collect: { enabled: true, minutes } };
}

function setup(over: Partial<CollectorDeps> = {}) {
  /** the payload of the store; null = nothing stored yet */
  let stored: string | null = null;
  const sent: { target: QuickTarget; text: string }[] = [];
  const notes: string[] = [];
  const states: CollectorState[] = [];
  const handlers = new Map<string, (payload: unknown) => void>();
  /** a send that blocks until the test settles it (concurrency) */
  let gate: ReturnType<typeof deferred> | null = null;
  /** the send fails until this is cleared again */
  let broken: string | null = null;
  const deps: CollectorDeps = {
    bar: () => bar(),
    now: () => Date.now(),
    read: () => stored,
    save: (raw) => {
      if (broken === "storage") throw new Error("QuotaExceededError");
      stored = raw;
    },
    emit: async (event, payload) => {
      if (event === CollectorEvent.state) states.push(payload as CollectorState);
    },
    listen: async (event, fn) => void handlers.set(event, fn as (payload: unknown) => void),
    send: async (target, text) => {
      if (gate) await gate.promise;
      if (broken) throw new Error(broken);
      sent.push({ target, text });
    },
    note: (msg) => notes.push(msg),
    retryMs: RETRY_MS,
    ...over,
  };
  return {
    deps,
    sent,
    notes,
    states,
    handlers,
    /** the notes of the store, as a restart of the window would read them */
    get stored() {
      return stored;
    },
    set stored(raw: string | null) {
      stored = raw;
    },
    get last() {
      return states[states.length - 1];
    },
    /** hold the next send open until `openSend()` is called */
    hold() {
      gate = deferred();
      return gate;
    },
    openSend() {
      gate?.resolve();
      gate = null;
    },
    /** make the send (or the storage, with "storage") fail; null = it works again */
    breakWith(msg: string | null) {
      broken = msg;
    },
    create: (over2: Partial<CollectorDeps> = {}) => createCollector({ ...deps, ...over2 }),
  };
}

/** Collect one note through the bar's event */
function note(text: string, target: QuickTarget = DAY, at = NOW, id = `n-${text}`) {
  return { id, at, text, target };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

/** Let the microtasks that report a failure run (the bus and the listeners answer asynchronously) */
const settle = () => vi.advanceTimersByTimeAsync(0);

describe("collecting notes", () => {
  it("stores a note from the bar and tells the bar the new state", async () => {
    const s = setup();
    const c = s.create();
    await c.collect(note("erster Eintrag"));
    expect(JSON.parse(s.stored as string).entries).toMatchObject([{ text: "erster Eintrag", target: GROUP }]);
    expect(s.last).toMatchObject({ minutes: 10 });
    expect(s.last?.entries).toHaveLength(1);
  });

  it("keeps parallel notes of one target instead of losing one of them", async () => {
    const s = setup();
    const c = s.create();
    // three quick-collect events at the same time (rule 2b): all three must be in the store afterwards
    await Promise.all([
      c.collect(note("a", DAY, NOW, "1")),
      c.collect(note("b", DAY, NOW, "2")),
      c.collect(note("c", DAY, NOW, "3")),
    ]);
    expect(c.entries().map((e) => e.id)).toEqual(["1", "2", "3"]);
    expect(JSON.parse(s.stored as string).entries).toHaveLength(3);
  });

  it("keeps the notes it had when the device refuses to store, and says so", async () => {
    const s = setup();
    const c = s.create();
    await c.collect(note("bleibt"));
    s.breakWith("storage");
    await expect(c.collect(note("geht nicht rein"))).rejects.toThrow(/QuotaExceededError/);
    expect(c.entries().map((e) => e.text)).toEqual(["bleibt"]); // the collection is not overwritten (rule 2a)
    expect(JSON.parse(s.stored as string).entries).toHaveLength(1);
    expect(s.notes.join(" ")).toMatch(/QuotaExceededError/);
  });

  it("refuses an empty note and an event without a target", async () => {
    const s = setup();
    const c = s.create();
    await expect(c.collect(note("   "))).rejects.toThrow(/empty/);
    await expect(c.collect({ ...note("x"), target: {} as QuickTarget })).rejects.toThrow(/no target/);
    expect(c.entries()).toHaveLength(0);
  });

  it("drops one note by its id and keeps the others", async () => {
    const s = setup();
    const c = s.create();
    await c.collect(note("a", DAY, NOW, "1"));
    await c.collect(note("b", DAY, NOW, "2"));
    await c.remove({ id: "1" });
    expect(c.entries().map((e) => e.id)).toEqual(["2"]);
    // an id that is not there changes nothing and is not an error
    await c.remove({ id: "1" });
    expect(c.entries().map((e) => e.id)).toEqual(["2"]);
  });

  // rule 2a/2c: the notes a bar message carried leave the store only here – once the message really went out
  it("drops the notes a bar message carried and keeps the rest (dropTaken)", async () => {
    const s = setup();
    const c = s.create();
    await c.collect(note("a", DAY, NOW, "1"));
    await c.collect(note("b", DAY, NOW, "2"));
    await c.collect(note("c", OTHER, NOW, "3"));
    await c.dropTaken(["1", "gone"]);
    expect(c.entries().map((e) => e.id)).toEqual(["2", "3"]);
    expect(JSON.parse(s.stored!).entries.map((e: { id: string }) => e.id)).toEqual(["2", "3"]); // and on the device
    // nothing carried and an id that is not there change nothing and are not errors
    await c.dropTaken(undefined);
    await c.dropTaken([]);
    await c.dropTaken(["1"]);
    expect(c.entries().map((e) => e.id)).toEqual(["2", "3"]);
  });

  // rule 2a: a store that refuses the removal keeps every note and says so
  it("keeps the notes when dropTaken cannot store and lets its caller see it", async () => {
    const s = setup();
    const c = s.create();
    await c.collect(note("a", DAY, NOW, "1"));
    s.breakWith("storage");
    await expect(c.dropTaken(["1"])).rejects.toThrow(/QuotaExceeded/);
    expect(c.entries().map((e) => e.id)).toEqual(["1"]);
    expect(s.notes.join(" ")).toContain("QuotaExceeded");
  });
});

describe("sending", () => {
  it("sends the notes of one target as one message some minutes after their last note", async () => {
    const s = setup();
    const c = s.create();
    c.wire();
    await c.collect(note("a", DAY, NOW, "1"));
    await c.collect(note("b", DAY, NOW + 60_000, "2"));
    // 9 minutes after the last note: nothing is due yet, the wait runs from the last note
    await vi.advanceTimersByTimeAsync(9 * 60_000);
    expect(s.sent).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(2 * 60_000);
    expect(s.sent).toHaveLength(1);
    expect(s.sent[0]).toMatchObject({ target: DAY });
    expect(s.sent[0].text).toContain("a");
    expect(s.sent[0].text).toContain("b");
    expect(c.entries()).toHaveLength(0); // the notes went out, so they are gone (rule 2a)
  });

  it("keeps the notes of two targets apart: each one is its own message", async () => {
    const s = setup();
    const c = s.create();
    c.wire();
    await c.collect(note("alpha", DAY, NOW, "1"));
    await c.collect(note("beta", OTHER, NOW, "2"));
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(s.sent).toHaveLength(2);
    expect(s.sent.map((x) => x.target)).toEqual([OTHER, DAY]); // earliest due first
    expect(s.sent[0].text).toContain("beta");
    expect(s.sent[1].text).toContain("alpha");
  });

  // Pflichtfall 1 – Concurrency: timer, button and app start at the same time make one message
  it("sends once when the timer, the button and the app start all want the same target", async () => {
    const s = setup();
    const c = s.create();
    await c.collect(note("a", DAY, NOW - 10 * 60_000, "1"));
    const gate = s.hold(); // the send is slow: all three triggers meet while it runs
    const first = c.sendGroup(GROUP);
    const second = c.sendGroup(GROUP);
    const third = c.sendNow({ target: DAY });
    expect(s.sent).toHaveLength(0);
    gate.resolve();
    await Promise.all([first, second, third]);
    expect(s.sent).toHaveLength(1); // exactly one message (rule 2b)
    expect(c.entries()).toHaveLength(0); // and only afterwards the notes are gone
  });

  it("keeps a note that came in during the send and sends it later", async () => {
    const s = setup();
    const c = s.create();
    c.wire();
    await c.collect(note("a", DAY, NOW - 10 * 60_000, "1"));
    const gate = s.hold();
    const run = c.sendGroup(GROUP);
    await c.collect(note("b", DAY, NOW, "2"));
    gate.resolve();
    await run;
    expect(c.entries().map((e) => e.id)).toEqual(["2"]); // the later note was not destroyed
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(s.sent).toHaveLength(2);
    expect(s.sent[1].text).toContain("b");
  });

  // Pflichtfall 2 – Rollback-Integrität: a send that fails keeps every note, the next try sends them
  it("keeps every note when the send fails and tries again a minute later", async () => {
    const s = setup();
    const c = s.create();
    c.wire();
    await c.collect(note("a", DAY, NOW - 10 * 60_000, "1"));
    await c.collect(note("b", DAY, NOW - 10 * 60_000, "2"));
    s.breakWith("Host offline");
    await vi.advanceTimersByTimeAsync(RETRY_MS);
    expect(c.entries()).toHaveLength(2); // nothing was thrown away
    expect(s.notes.join(" ")).toMatch(/Host offline/);
    s.breakWith(null);
    await vi.advanceTimersByTimeAsync(RETRY_MS);
    expect(s.sent).toHaveLength(1);
    expect(s.sent[0].text).toContain("a");
    expect(c.entries()).toHaveLength(0);
    expect(s.last?.errors ?? []).toHaveLength(0); // the note in the bar is gone with the failure
  });

  it("sends what is still due after the app was closed with a full collection", async () => {
    const s = setup();
    const first = s.create();
    await first.collect(note("a", DAY, NOW - 60 * 60_000, "1"));
    first.dispose();
    // the app was closed and started again: a new collector reads the same store
    const payload = s.stored;
    const second = s.create({ read: () => payload });
    await second.onStart();
    expect(s.sent).toHaveLength(1);
    expect(s.sent[0].text).toContain("a");
    expect(second.entries()).toHaveLength(0);
  });

  // Pflichtfall 3 – Fehler-Propagation: the failure shows up in the bar and reaches its caller
  it("tells the bar and its caller when the send fails, instead of an empty collection", async () => {
    const s = setup();
    const c = s.create();
    await c.collect(note("a", DAY, NOW - 10 * 60_000, "1"));
    s.breakWith("Host offline");
    await expect(c.sendGroup(GROUP)).rejects.toThrow(/Host offline/);
    expect(s.notes.join(" ")).toMatch(/Host offline/); // shown in this window
    expect(s.last?.errors).toMatchObject([{ target: GROUP, msg: expect.stringContaining("Host offline") }]); // and in the bar
    expect(c.entries()).toHaveLength(1);
  });

  it("says so when notes have no target and never sends them somewhere else", async () => {
    const s = setup();
    const c = s.create();
    // a payload the main window cannot resolve: the notes stay and the bar is told why
    s.stored = JSON.stringify({
      entries: [{ id: "1", at: NOW - 60 * 60_000, text: "a", target: GROUP }],
      targets: {},
    });
    await c.onStart();
    expect(s.sent).toHaveLength(0);
    expect(c.entries()).toHaveLength(1);
    expect(s.last?.errors?.[0]?.msg).toMatch(/no target/);
  });

  it("reports a store it cannot read and writes nothing over it", async () => {
    const s = setup();
    s.stored = "{ kaputt";
    const c = s.create();
    await c.onStart();
    expect(s.notes.join(" ")).toMatch(/could not be read/);
    expect(s.stored).toBe("{ kaputt"); // the notes in it are never destroyed
    await expect(c.collect(note("a"))).rejects.toThrow(/could not be read/);
  });

  it("reports a report the bus cannot carry", async () => {
    const s = setup({
      emit: async (event) => {
        if (event === CollectorEvent.state) throw new Error("bus kaputt");
      },
    });
    const c = s.create();
    await c.collect(note("a"));
    await settle();
    expect(s.notes.join(" ")).toMatch(/bus kaputt/);
  });

  it("sends what the bar asked for right away (collector-send-now)", async () => {
    const s = setup();
    const c = s.create();
    c.wire();
    await c.collect(note("a", DAY, NOW, "1"));
    const send = s.handlers.get(CollectorEvent.sendNow);
    await send?.({ target: DAY });
    expect(s.sent).toHaveLength(1);
    expect(c.entries()).toHaveLength(0);
  });

  it("answers a request of the bar with its state", async () => {
    const s = setup();
    const c = s.create();
    c.wire();
    await c.collect(note("a"));
    s.states.length = 0;
    await s.handlers.get(CollectorEvent.request)?.(undefined);
    expect(s.last?.entries).toHaveLength(1);
  });

  it("reports a listener registration that failed", async () => {
    const s = setup({ listen: async () => Promise.reject(new Error("bus kaputt")) });
    const c = s.create();
    c.wire();
    await settle();
    expect(s.notes.join(" ")).toMatch(/bus kaputt/);
    c.dispose();
  });
});
