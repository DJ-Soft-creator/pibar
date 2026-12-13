// Tests of the bar's send (spec 2.3): the latch against a second send, the payload with the target and journal
// day the picker worked out, and the rule that nothing is cleared before the message is away. The three Pflichtfälle
// of rule 3 are marked: concurrency, rollback integrity and error propagation.
import { beforeEach, describe, expect, it } from "vitest";
import type { QuickSubmit } from "../shared/api";
import { CONFIGURED } from "../shared/barPick";
import { createSender, isSending, type SendDeps, type SendParts } from "./send";
import type { PickPlan } from "./pick";
import { freshState, state } from "./state";

beforeEach(() => Object.assign(state, freshState()));

const plan = (over: Partial<PickPlan> = {}): PickPlan => ({
  slot: "standard",
  barTarget: { mode: "day", projectId: "p1" },
  mode: "day",
  value: CONFIGURED,
  label: "📓 2026-12-11_Journal · PiBar",
  hostId: "h",
  day: null,
  ask: false,
  blocked: "",
  send: { kind: "bar", slot: "standard", date: "2026-12-11" },
  ...over,
});

const parts = (over: Partial<SendParts> = {}): SendParts => ({
  anything: true,
  text: "hello",
  images: [],
  files: [],
  ocr: null,
  choice: { model: null, thinking: null, preset: null },
  ...over,
});

/** A sender whose hand-over, gathering and cleanup the test controls */
function setup(over: Partial<SendDeps> = {}) {
  const notes: string[] = [];
  const sent: QuickSubmit[] = [];
  let cleanups = 0;
  /** a hand-over that fails until it is cleared again (rule 2a: the bar keeps its state) */
  let broken: string | null = null;
  const deps: SendDeps = {
    plan: () => plan(),
    gather: async () => parts(),
    emit: async (payload) => {
      if (broken) throw new Error(broken);
      sent.push(payload);
    },
    done: async () => void cleanups++,
    note: (m) => notes.push(m),
    ...over,
  };
  return {
    deps,
    notes,
    sent,
    get cleanups() {
      return cleanups;
    },
    /** make the hand-over fail (null = it works again) */
    breakSend(msg: string | null) {
      broken = msg;
    },
    create: () => createSender(deps),
  };
}

describe("sending", () => {
  it("hands the target of the picker to the main window and clears the bar afterwards", async () => {
    const s = setup();
    const submit = s.create();
    expect(await submit()).toBe(true);
    expect(s.sent).toHaveLength(1);
    expect(s.sent[0]).toMatchObject({ target: { kind: "bar", slot: "standard", date: "2026-12-11" }, text: "hello" });
    expect(s.cleanups).toBe(1);
    expect(isSending()).toBe(false);
  });

  // rule 2a/2c: the ids of the collected notes that went with the message travel in the payload – the main
  // window removes them once the message really went out (the bar's emit is fire-and-forget)
  it("hands the collected notes' ids to the main window with the message", async () => {
    const s = setup({ gather: async () => parts({ taken: ["2", "1"] }) });
    expect(await s.create()()).toBe(true);
    expect(s.sent[0].taken).toEqual(["2", "1"]);
    expect(s.cleanups).toBe(1); // the bar clears itself, it never removes the notes here
  });

  it("says why it does not send when the target cannot (spec 2.3: pick waits for a choice)", async () => {
    const s = setup({ plan: () => plan({ blocked: "Choose a session in the bar first." }) });
    const submit = s.create();
    expect(await submit()).toBe(false);
    expect(s.sent).toHaveLength(0);
    expect(s.notes).toEqual(["Choose a session in the bar first."]);
    expect(s.cleanups).toBe(0);
  });

  it("does nothing when the bar is empty", async () => {
    const s = setup({ gather: async () => parts({ anything: false, text: "" }) });
    expect(await s.create()()).toBe(false);
    expect(s.sent).toHaveLength(0);
    expect(s.cleanups).toBe(0);
  });

  // Pflichtfall 1 – Concurrency: a second Enter while the first message is on its way
  it("sends once when the bar is sent twice at the same time", async () => {
    let release: ((v: void) => void) | null = null;
    let handed = 0;
    const s = setup({
      emit: () => {
        handed++;
        return new Promise<void>((resolve) => (release = resolve));
      },
    });
    const submit = s.create();
    const first = submit();
    expect(isSending()).toBe(true);
    expect(await submit()).toBe(false); // the second call does nothing while the first runs
    expect(await submit()).toBe(false);
    release!();
    expect(await first).toBe(true);
    expect(handed).toBe(1); // …and only one message went out
    expect(s.cleanups).toBe(1);
  });

  it("lets the next send run once the previous one is over", async () => {
    const s = setup();
    const submit = s.create();
    await submit();
    expect(await submit()).toBe(true);
    expect(s.sent).toHaveLength(2);
  });

  // Pflichtfall 2 – Rollback-Integrität: the hand-over fails in the middle
  it("keeps the bar as it was when the message could not be handed over", async () => {
    const s = setup();
    const submit = s.create();
    s.breakSend("event bus down");
    await expect(submit()).rejects.toThrow("event bus down");
    expect(s.cleanups).toBe(0); // text, attachment and choice stay: nothing was cleared
    expect(isSending()).toBe(false); // and the bar can send again
    s.breakSend(null);
    expect(await submit()).toBe(true); // the next try works
    expect(s.sent).toHaveLength(1);
  });

  it("keeps the bar as it was when the OCR of a screenshot fails", async () => {
    const s = setup({ gather: async () => Promise.reject(new Error("OCR failed")) });
    const submit = s.create();
    await expect(submit()).rejects.toThrow("OCR failed");
    expect(s.sent).toHaveLength(0); // nothing was half-sent
    expect(s.cleanups).toBe(0);
    expect(s.notes).toContain("OCR failed");
  });

  // Pflichtfall 3 – Fehler-Propagation: the error shows up and reaches the caller
  it("shows the error in the bar and passes it on to the caller", async () => {
    const s = setup();
    const submit = s.create();
    s.breakSend("event bus down");
    await expect(submit()).rejects.toThrow("event bus down");
    expect(s.notes).toEqual(["event bus down"]); // the hint line says it (rule 2b: never an empty fallback)
  });

  it("reports a cleanup that fails too, instead of pretending the send is over", async () => {
    const s = setup({ done: async () => Promise.reject(new Error("quick_hide failed")) });
    const submit = s.create();
    await expect(submit()).rejects.toThrow("quick_hide failed");
    expect(s.sent).toHaveLength(1); // the message went out – only the bar could not be cleared
    expect(s.notes).toContain("quick_hide failed");
  });
});
