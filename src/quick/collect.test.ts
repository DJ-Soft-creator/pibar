// Tests of the collector in the quick bar (P8, spec 2.6): what Enter and ⌘Enter do, that the end of a dictation
// makes the whole input one note, that a message with an attachment takes the collection of the same target in
// front, and that the row shows only what the main window told it. The three Pflichtfälle of rule 3 are marked:
// concurrency (two Enters in a row), rollback integrity (a note the store refused keeps the input's text) and
// error propagation (the failure shows in the hint line and reaches its caller).
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BarCfg, QuickTarget } from "../shared/api";
import { cleanBar } from "../shared/barTarget";
import { CollectorEvent, groupOfTarget, type CollectorState } from "../shared/collector";
import { collectView, createCollect, type CollectDeps } from "./collect";
import type { SendParts } from "./send";

const NOW = new Date(2026, 11, 11, 14, 0, 0).getTime();
const DAY: QuickTarget = { kind: "bar", slot: "standard", date: "2026-12-11" };
const GROUP = groupOfTarget(DAY);

/** An element stand-in: the row is only drawn, never measured, in these tests */
function fakeEl(): HTMLElement {
  return {
    hidden: false,
    textContent: "",
    title: "",
    className: "",
    listeners: new Map<string, () => void>(),
    children: [] as HTMLElement[],
    addEventListener(type: string, fn: () => void) {
      (this as unknown as { listeners: Map<string, () => void> }).listeners.set(type, fn);
    },
    setAttribute() {},
    replaceChildren(...nodes: HTMLElement[]) {
      (this as unknown as { children: HTMLElement[] }).children = nodes;
    },
    append(...nodes: HTMLElement[]) {
      (this as unknown as { children: HTMLElement[] }).children.push(...nodes);
    },
  } as unknown as HTMLElement;
}

/** A store document the main window would send as `collector-state` */
function state(over: Partial<CollectorState> = {}): CollectorState {
  return { minutes: 10, entries: [], errors: [], ...over };
}

function note(id: string, at: number, text: string, target = GROUP) {
  return { id, at, text, target };
}

function setup(over: Partial<CollectDeps> = {}) {
  let text = "notiz";
  /** the clock the bar counts with; `tick()` moves it and the timers together */
  let clock = NOW;
  let cleared = 0;
  let closed = 0;
  const notes: string[] = [];
  const sent: { event: string; payload: unknown }[] = [];
  let attachments = false;
  const row = { row: fakeEl(), line: fakeEl(), send: fakeEl(), toggle: fakeEl(), list: fakeEl() };
  /** an event that fails until it is cleared again (a broken bus) */
  let broken: string | null = null;
  const deps: CollectDeps = {
    bar: (): BarCfg => ({ ...cleanBar(null), collect: { enabled: true, minutes: 10 } }),
    target: () => DAY,
    text: () => text,
    cleared: () => void cleared++,
    close: async () => void closed++,
    emit: async (event, payload) => {
      if (broken) throw new Error(broken);
      sent.push({ event, payload });
    },
    listen: async () => undefined,
    make: (tag) => Object.assign(fakeEl(), { tagName: tag }),
    attachments: () => attachments,
    note: (msg) => notes.push(msg),
    now: () => clock,
    row,
    ...over,
  };
  return {
    deps,
    notes,
    sent,
    row,
    get cleared() {
      return cleared;
    },
    get closed() {
      return closed;
    },
    setText(value: string) {
      text = value;
    },
    /** the bar's clock and its timers move together */
    async tick(ms: number) {
      clock += ms;
      await vi.advanceTimersByTimeAsync(ms);
    },
    withAttachments() {
      attachments = true;
    },
    /** the bus (or one event) fails; null = it works again */
    breakWith(msg: string | null) {
      broken = msg;
    },
    create: (over2: Partial<CollectDeps> = {}) => createCollect({ ...deps, ...over2 }),
  };
}

const parts = (over: Partial<SendParts> = {}): SendParts => ({
  anything: true,
  text: "die Nachricht",
  images: [],
  files: [],
  ocr: null,
  choice: { model: null, thinking: null, preset: null },
  ...over,
});

beforeEach(() => vi.useFakeTimers());

describe("Enter and ⌘Enter", () => {
  it("puts the input away as a note, empties it and closes the bar", async () => {
    const s = setup();
    const c = s.create();
    await c.enter(false);
    expect(s.sent).toHaveLength(1);
    expect(s.sent[0].event).toBe(CollectorEvent.add);
    expect(s.sent[0].payload).toMatchObject({ text: "notiz", target: DAY });
    expect(s.cleared).toBe(1);
    expect(s.closed).toBe(1);
  });

  it("⌘Enter puts the note away and sends the collection of this target at once", async () => {
    const s = setup();
    const c = s.create();
    await c.enter(true);
    expect(s.sent.map((x) => x.event)).toEqual([CollectorEvent.add, CollectorEvent.sendNow]);
    expect((s.sent[1].payload as { target: QuickTarget }).target).toMatchObject({ slot: "standard" });
  });

  it("collects nothing while the setting is off: Enter sends as before", async () => {
    const s = setup({ bar: () => cleanBar(null) });
    const c = s.create();
    expect(c.collecting()).toBe(false);
    await c.enter(true);
    await c.dictated();
    expect(s.sent).toHaveLength(0);
    expect(s.cleared).toBe(0);
  });

  it("collects nothing for an empty input and leaves the bar alone", async () => {
    const s = setup();
    s.setText("   ");
    const c = s.create();
    await c.enter(false);
    await c.dictated();
    expect(s.sent).toHaveLength(0);
    expect(s.cleared).toBe(0);
    expect(s.closed).toBe(0);
  });

  // Pflichtfall 1 – Concurrency: two Enters in a row collect two notes, not one and not a lost one
  it("collects two notes when Enter comes twice before the main window answers", async () => {
    const s = setup();
    const c = s.create();
    s.setText("erste");
    const first = c.enter(false);
    s.setText("zweite");
    const second = c.enter(false);
    await Promise.all([first, second]);
    expect(
      s.sent.filter((x) => x.event === CollectorEvent.add).map((x) => (x.payload as { text: string }).text),
    ).toEqual(["erste", "zweite"]);
  });

  // Pflichtfall 3 – Fehler-Propagation: a note the bus cannot carry is shown and rethrown, the input keeps it
  it("shows a failed collection in the hint line and lets its caller see it", async () => {
    const s = setup();
    const c = s.create();
    s.breakWith("bus kaputt");
    await expect(c.enter(false)).rejects.toThrow(/bus kaputt/);
    expect(s.notes).toEqual(["bus kaputt"]);
    expect(s.cleared).toBe(0); // the input was not emptied
    expect(s.closed).toBe(0); // and the bar did not close
  });

  it("sends this target's collection at once from the row's button", async () => {
    const s = setup();
    const c = s.create();
    c.wire();
    const send = s.row.send as unknown as { listeners: Map<string, () => void> };
    send.listeners.get("click")!();
    await Promise.resolve();
    expect(s.sent.map((x) => x.event)).toEqual([CollectorEvent.request, CollectorEvent.sendNow]);
    c.dispose();
  });
});

describe("dictation and attachments", () => {
  it("makes the whole input one note when the dictation ends", async () => {
    const s = setup();
    s.setText("getippt ");
    const c = s.create();
    await c.dictated();
    expect(s.sent).toHaveLength(1);
    expect((s.sent[0].payload as { text: string }).text).toBe("getippt");
    expect(s.cleared).toBe(1);
  });

  it("takes the collected notes of this target in front of a message with an attachment", async () => {
    const s = setup();
    const c = s.create();
    c.state(
      state({
        entries: [
          note("1", NOW - 120_000, "erste Notiz"),
          note("2", NOW - 60_000, "zweite Notiz"),
          note("3", NOW - 30_000, "von einem anderen Ziel", "bar:alternative:2026-12-11"),
        ],
      }),
    );
    s.withAttachments();
    const out = c.withCollected(parts({ images: [{ data: "x", mimeType: "image/png" }] }));
    expect(out.text.startsWith("Collected notes (2):")).toBe(true);
    expect(out.text).toContain("[13:58] erste Notiz"); // the time the note was collected at
    expect(out.text).not.toContain("von einem anderen Ziel");
    expect(out.text.endsWith("\n\n" + "die Nachricht")).toBe(true);
  });

  it("leaves a message without an attachment alone", async () => {
    const s = setup();
    const c = s.create();
    c.state(state({ entries: [note("1", NOW, "erste Notiz")] }));
    expect(c.withCollected(parts()).text).toBe("die Nachricht");
  });

  // Pflichtfall 2 – Rollback-Integrität: the notes go out of the store only after the message went out
  it("removes the notes that went with the message only afterwards", async () => {
    const s = setup();
    const c = s.create();
    c.state(state({ entries: [note("1", NOW, "erste Notiz"), note("2", NOW - 1000, "noch eine")] }));
    s.withAttachments();
    c.withCollected(parts({ images: [{ data: "x", mimeType: "image/png" }] }));
    expect(s.sent).toHaveLength(0); // nothing was removed before the send
    await c.afterSend();
    expect(s.sent.map((x) => (x.payload as { id: string }).id)).toEqual(["2", "1"]); // oldest first
    // a send without a collection removes nothing
    await c.afterSend();
    expect(s.sent).toHaveLength(2);
  });

  it("keeps the notes when their removal fails and says so", async () => {
    const s = setup();
    const c = s.create();
    c.state(state({ entries: [note("1", NOW, "erste Notiz")] }));
    s.withAttachments();
    c.withCollected(parts({ images: [{ data: "x", mimeType: "image/png" }] }));
    s.breakWith("bus kaputt");
    await expect(c.afterSend()).rejects.toThrow(/bus kaputt/);
    expect(s.notes).toEqual(["bus kaputt"]);
  });
});

describe("the row", () => {
  it("shows only while something of this target is collected", () => {
    const s = setup();
    const c = s.create();
    c.render();
    expect((s.row.row as unknown as { hidden: boolean }).hidden).toBe(true);
    c.state(state({ entries: [note("1", NOW - 60_000, "erste Notiz")] }));
    expect((s.row.row as unknown as { hidden: boolean }).hidden).toBe(false);
    expect((s.row.line as unknown as { textContent: string }).textContent).toBe("1 collected · sends in 9:00");
    // the notes of another target do not show up here
    c.state(state({ entries: [note("1", NOW, "x", "bar:alternative:2026-12-11")] }));
    expect((s.row.row as unknown as { hidden: boolean }).hidden).toBe(true);
  });

  it("counts down every second and shows the failure of the last send", async () => {
    const s = setup();
    const c = s.create();
    c.wire();
    c.state(state({ entries: [note("1", NOW, "erste Notiz")] }));
    expect((s.row.line as unknown as { textContent: string }).textContent).toBe("1 collected · sends in 10:00");
    await s.tick(60_000);
    expect((s.row.line as unknown as { textContent: string }).textContent).toBe("1 collected · sends in 9:00");
    c.state(state({ entries: [note("1", NOW, "erste Notiz")], errors: [{ target: GROUP, msg: "Host offline" }] }));
    expect((s.row.line as unknown as { textContent: string }).textContent).toContain("Send failed – trying again");
    c.dispose();
  });

  it("asks the main window for the state when the bar opens", () => {
    const s = setup();
    const c = s.create();
    c.request();
    expect(s.sent.map((x) => x.event)).toEqual([CollectorEvent.request]);
  });

  it("unfolds the list with ⌄ and folds it again", () => {
    const s = setup();
    const c = s.create();
    c.wire();
    c.state(state({ entries: [note("1", NOW, "erste Notiz")] }));
    const toggle = s.row.toggle as unknown as { listeners: Map<string, () => void> };
    toggle.listeners.get("click")!();
    expect((s.row.list as unknown as { hidden: boolean }).hidden).toBe(false);
    toggle.listeners.get("click")!();
    expect((s.row.list as unknown as { hidden: boolean }).hidden).toBe(true);
  });
});

describe("collectView", () => {
  it("counts this target's notes and their countdown, and nothing when the setting is off", () => {
    const payload = state({ entries: [note("1", NOW - 60_000, "a"), note("2", NOW, "b")] });
    expect(collectView(payload, GROUP, true, NOW)).toMatchObject({ visible: true, count: 2, dueIn: 10 * 60_000 });
    expect(collectView(payload, "bar:alternative:2026-12-11", true, NOW).visible).toBe(false);
    expect(collectView(payload, GROUP, false, NOW).visible).toBe(false);
    expect(collectView(null, GROUP, true, NOW).visible).toBe(false);
    // a note that is already due counts as "now", never as a negative time
    expect(collectView(state({ entries: [note("1", NOW - 60 * 60_000, "a")] }), GROUP, true, NOW).dueIn).toBe(0);
  });
});
