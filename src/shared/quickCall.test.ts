// Tests for quickCall.ts: the call shortcut, the start without a click, the target a call keeps, the one-call rule
// and the acknowledgements of the main window.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Project, QuickTarget, SessionInfo } from "./api";
import { dayView } from "./barDay";
import { planBarTarget, type PlanInput } from "./barResolve";
import { cleanBar } from "./barTarget";
import { barQuickTarget } from "./barView";
import { defaultDaily } from "./daily";
import {
  Acks,
  ACK_TIMEOUT_MS,
  claimSlot,
  releaseSlot,
  resolvesAtStart,
  sendStep,
  shortcutAction,
  startFailure,
  startGate,
  type BarCallState,
} from "./quickCall";

/** Local time, month 1-12 */
const at = (y: number, mo: number, d: number, h = 0, mi = 0) => new Date(y, mo - 1, d, h, mi, 0);

describe("call shortcut", () => {
  it("starts a call when none runs and hangs up when one does", () => {
    expect(shortcutAction("idle")).toBe("start");
    expect(shortcutAction("calling")).toBe("hang-up");
  });

  it("asks the night question again instead of starting around it", () => {
    expect(shortcutAction("waiting")).toBe("start");
  });

  it("ignores a tap while a start is under way or the big button waits for a click", () => {
    const states: BarCallState[] = ["starting", "need-click"];
    for (const s of states) expect(shortcutAction(s)).toBe("ignore");
  });
});

describe("start without a click", () => {
  it("a click always goes on", () => {
    expect(startGate(true, false)).toBe("go");
    expect(startGate(true, true)).toBe("go");
  });

  it("the shortcut goes on only where the audio runs, else the big button shows", () => {
    expect(startGate(false, true)).toBe("go");
    expect(startGate(false, false)).toBe("need-click");
  });

  it("a microphone that does not open after the shortcut asks for a click, after a click it is an error", () => {
    expect(startFailure(false)).toBe("need-click");
    expect(startFailure(true)).toBe("error");
  });
});

describe("target of a call", () => {
  const main: Project = {
    id: "m",
    name: "Notes",
    hostId: "h",
    dir: "~/notes",
    collapsed: false,
    daily: defaultDaily(),
  };
  const bar = cleanBar({ standard: { mode: "day", projectId: "m" } });
  const file = (name: string): SessionInfo => ({
    path: `/${name}.jsonl`,
    id: name,
    cwd: "~/notes",
    timestamp: "2026-12-11T08:00:00.000Z",
    title: "",
    name,
  });
  const sessions = [file("2026-12-11_Journal")];

  /** The target the bar builds when a call starts at `now`, answer "keep" to the night question */
  function targetAt(now: Date): QuickTarget {
    const v = dayView({
      target: bar.standard,
      projects: [main],
      metas: {},
      sessionsOf: () => sessions,
      now,
      answer: "keep",
    });
    if (typeof v === "string") throw new Error(v);
    return barQuickTarget("standard", v, "keep");
  }
  /** What the main window plans for a message that arrives at `now` */
  function planAt(target: QuickTarget, now: Date) {
    const input: PlanInput = {
      target,
      bar,
      projects: [main],
      hosts: [{ id: "h", defaultDir: "~" }],
      presetIds: [],
      tabs: [],
      metas: {},
      sessions,
      now,
    };
    return planBarTarget(input);
  }

  it("a call over the switch time stays in the old session, the next call takes the new day", () => {
    const started = targetAt(at(2026, 12, 12, 5, 58));
    expect(started.date).toBe("2026-12-11");
    // the first thing is said at 06:05: still yesterday's session
    expect(planAt(started, at(2026, 12, 12, 6, 5))).toMatchObject({
      act: "open-file",
      path: "/2026-12-11_Journal.jsonl",
    });
    // a call that starts at 06:05 is for the new day (created by its first message)
    const next = targetAt(at(2026, 12, 12, 6, 5));
    expect(next.date).toBe("2026-12-12");
    expect(planAt(next, at(2026, 12, 12, 6, 6))).toMatchObject({ act: "create", name: "2026-12-12_Journal" });
  });

  it("only the open session is pinned at the start, every other target is found by the first message", () => {
    expect(resolvesAtStart({ kind: "active" })).toBe(true);
    for (const kind of ["bar", "tab", "session", "new"] as const) expect(resolvesAtStart({ kind })).toBe(false);
  });

  it("the first message resolves the target, every later one uses the session found", () => {
    const target: QuickTarget = { kind: "new", hostId: "h" };
    expect(sendStep(target, null)).toEqual({ act: "resolve", target });
    expect(sendStep(target, "tab-1")).toEqual({ act: "reuse", tab: "tab-1" });
  });
});

describe("one call at a time", () => {
  it("a call that starts ends the one of the other side", () => {
    expect(claimSlot(null, "bar")).toEqual({ owner: "bar", end: null });
    expect(claimSlot("main", "bar")).toEqual({ owner: "bar", end: "main" });
    expect(claimSlot("bar", "main")).toEqual({ owner: "main", end: "bar" });
  });

  it("a second start of the same side ends nothing else", () => {
    expect(claimSlot("bar", "bar")).toEqual({ owner: "bar", end: null });
  });

  it("only the holder frees the slot: a call that was ended by the other one does not", () => {
    expect(releaseSlot("bar", "bar")).toBeNull();
    expect(releaseSlot("bar", "main")).toBe("bar");
    expect(releaseSlot(null, "main")).toBeNull();
  });
});

describe("acknowledgements", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("an answer settles the request it is for", async () => {
    const acks = new Acks("c1");
    const a = acks.next();
    const b = acks.next();
    expect(acks.settle({ id: "c1", seq: b.seq, ok: true })).toBe(true);
    expect(await b.reply).toMatchObject({ ok: true });
    expect(acks.settle({ id: "c1", seq: a.seq, ok: false, error: "no" })).toBe(true);
    expect(await a.reply).toMatchObject({ ok: false, error: "no" });
  });

  it("an answer of another call or an answered request is not taken", () => {
    const acks = new Acks("c1");
    const { seq } = acks.next();
    expect(acks.settle({ id: "c2", seq, ok: true })).toBe(false);
    expect(acks.settle({ id: "c1", seq: seq + 5, ok: true })).toBe(false);
    expect(acks.settle({ id: "c1", seq, ok: true })).toBe(true);
    expect(acks.settle({ id: "c1", seq, ok: true })).toBe(false);
  });

  it("no answer fails the request after the timeout, so the call does not wait for ever", async () => {
    const acks = new Acks("c1");
    const { reply } = acks.next();
    vi.advanceTimersByTime(ACK_TIMEOUT_MS - 1);
    let done = false;
    void reply.then(() => (done = true));
    await Promise.resolve();
    expect(done).toBe(false);
    vi.advanceTimersByTime(1);
    expect(await reply).toMatchObject({ ok: false });
  });

  it("hanging up fails what waits at once", async () => {
    const acks = new Acks("c1");
    const first = acks.next();
    const second = acks.next();
    acks.failAll("Call ended");
    expect(await first.reply).toMatchObject({ ok: false, error: "Call ended" });
    expect(await second.reply).toMatchObject({ ok: false, error: "Call ended" });
  });
});
