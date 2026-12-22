// Tests of the bar's choice logic (spec 2.3 and the night question of 2.2): what an opening resets and keeps, the
// ⇄ switch and its way back to the standard target, the night answer and its storage, the "last" target from
// `quick-sent` and the payload of a send. The three Pflichtfälle of rule 3 are marked: concurrency (a second event
// while the first runs), rollback integrity (a failure in the middle leaves the bar as it was) and error
// propagation (the error shows up and reaches the caller – "empty" never hides a failure).
import { beforeEach, describe, expect, it } from "vitest";
import type { AppConfig, BarCfg, Project, SessionInfo } from "../shared/api";
import type { QuickSent } from "../main/quickBridge";
import { createPicker, type PickDeps } from "./pick";
import { freshState, state } from "./state";

beforeEach(() => Object.assign(state, freshState()));

const at = (year: number, month: number, day: number, hour = 0, minute = 0) =>
  new Date(year, month - 1, day, hour, minute, 0, 0);

const lastBar = () => settings({ standard: { mode: "last" } });

const project: Project = {
  id: "p1",
  name: "PiBar",
  hostId: "h",
  dir: "~/work/pibar",
  collapsed: false,
  daily: { pattern: "YYYY-MM-DD_Journal", switchAt: "06:00", night: "ask" },
};
const altProject: Project = { ...project, id: "p2", name: "Webapp", parentId: "p1" };

const settings = (bar?: Partial<BarCfg>): AppConfig =>
  ({
    hosts: [{ id: "h", name: "agent", defaultDir: "~/work" } as AppConfig["hosts"][number]],
    projects: [project, altProject],
    sessionMeta: {},
    ui: { bar: { standard: { mode: "day", projectId: "p1" }, ...bar } as BarCfg },
  }) as unknown as AppConfig;

/** A text file as it is attached in the bar */
const textFile = { kind: "text" as const, name: "a.txt", mimeType: "text/plain", text: "hi" };

/** What the main window reports after a send (`quick-sent`, src/main/quickBridge.ts) */
const sent = (over: Partial<QuickSent> = {}): QuickSent => ({
  slot: "standard",
  mode: "last",
  hostId: "h",
  path: "/s/a.jsonl",
  key: "h|/s/a.jsonl",
  name: "Note",
  created: false,
  ...over,
});

/** A device that cannot keep the night answer (private mode, a full disk) – rule 2a: nothing changes then */
function failStorage(): void {
  throw new Error("disk full");
}

/** let the microtasks of an opening run (the settings, then the session lists) */
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

const session = (path: string, name: string): SessionInfo => ({
  path,
  id: path,
  cwd: "~/work/pibar",
  timestamp: "2026-12-11T10:00:00.000Z",
  title: name,
  name,
});

/** The session lists of the fixture: yesterday's day session exists */
const hasYesterday = async () => [session("/s/a.jsonl", "2026-12-11_Journal")];

/** A picker whose settings, session lists, storage, clock and drawing the test controls */
function setup(over: Partial<PickDeps> = {}) {
  let now = at(2026, 12, 12, 1); // 01:00, the switch is at 06:00 → the night question is due
  const stored = new Map<string, string>();
  const notes: string[] = [];
  let redraws = 0;
  const deps: PickDeps = {
    config: async () => settings(),
    list: async () => [],
    redraw: () => redraws++,
    note: (m) => notes.push(m),
    readNight: (night) => stored.get(night) ?? "",
    writeNight: (night, answer) => void stored.set(night, answer),
    now: () => now,
    ...over,
  };
  return {
    deps,
    notes,
    stored,
    get redraws() {
      return redraws;
    },
    setNow: (d: Date) => void (now = d),
    create: () => createPicker(deps),
  };
}

describe("opening the bar", () => {
  it("preselects the configured day session and asks the night question (spec 2.2)", async () => {
    const s = setup({ list: async () => [session("/s/a.jsonl", "2026-12-11_Journal")] });
    const picker = s.create();
    expect(await picker.open()).toBe(true);
    const plan = picker.plan();
    expect(plan.value).toBe("bar");
    expect(plan.label).toBe("📓 2026-12-11_Journal · PiBar");
    expect(plan.day).toMatchObject({ date: "2026-12-11", ask: true, yesterday: "11.12.", today: "12.12." });
    expect(plan.ask).toBe(true);
    expect(plan.blocked).toBe("");
    expect(plan.send).toMatchObject({ kind: "bar", slot: "standard", date: "2026-12-11" });
  });

  it("does not ask when yesterday's day session does not exist", async () => {
    const s = setup({ list: async () => [session("/s/a.jsonl", "Something else")] });
    const picker = s.create();
    await picker.open();
    expect(picker.plan().day).toMatchObject({ date: "2026-12-12", ask: false });
    expect(picker.plan().ask).toBe(false);
  });

  it("reads the stored night answer back, so the same night is not asked twice", async () => {
    const s = setup({
      list: async () => [session("/s/a.jsonl", "2026-12-11_Journal"), session("/s/b.jsonl", "2026-12-12_Journal")],
    });
    const picker = s.create();
    await picker.open();
    picker.answer("new");
    expect([...s.stored.entries()]).toEqual([["pibar.night.2026-12-11", "new"]]);
    expect(picker.plan()).toMatchObject({ ask: false });
    // a second opening of the same night keeps the answer
    await picker.open();
    expect(picker.plan()).toMatchObject({ ask: false, day: { date: "2026-12-12" } });
    // the next night has a key of its own and asks again
    s.setNow(at(2026, 12, 13, 1));
    await picker.open();
    expect(picker.plan().ask).toBe(true);
  });

  // Pflichtfall 1 – Concurrency: the bar is opened twice, the second opening replaces the first
  it("lets a second opening replace the first one (double quick-show)", async () => {
    const gates: ((v: AppConfig) => void)[] = [];
    const s = setup({ config: () => new Promise<AppConfig>((resolve) => gates.push(resolve)) });
    const picker = s.create();
    const first = picker.open();
    const second = picker.open();
    gates[1]!(settings()); // the second opening gets its settings first
    expect(await second).toBe(true);
    gates[0]!(settings({ standard: { mode: "new" } })); // the first one arrives late
    expect(await first).toBe(false); // it commits nothing
    expect(state.config?.ui.bar?.standard.mode).toBe("day"); // the newer settings are the ones the bar shows
  });

  it("drops the session lists of an opening that was replaced", async () => {
    const cfgGates: ((v: AppConfig) => void)[] = [];
    const listGates: ((v: SessionInfo[]) => void)[] = [];
    const s = setup({
      config: () => new Promise<AppConfig>((resolve) => cfgGates.push(resolve)),
      list: () => new Promise<SessionInfo[]>((resolve) => listGates.push(resolve)),
    });
    const picker = s.create();
    const first = picker.open();
    cfgGates[0]!(settings());
    await tick(); // the first opening has its settings and waits for the session lists
    const second = picker.open(); // a second opening takes the generation
    cfgGates[1]!(settings());
    await tick(); // the second opening waits for its session lists too
    listGates[1]!([session("/s/new.jsonl", "2026-12-12_Journal")]);
    expect(await second).toBe(true);
    listGates[0]!([session("/s/late.jsonl", "2026-12-11_Journal")]); // arrives after the second one
    expect(await first).toBe(false);
    expect([...state.sessions.values()].flat().map((x) => x.name)).toEqual(["2026-12-12_Journal"]);
  });

  it("knows the journal day before a slow host answers, except while the night question may be due", async () => {
    const s = setup({ list: () => new Promise<SessionInfo[]>(() => {}) }); // the host never answers
    const picker = s.create();
    let ready = 0;
    void picker.open(() => ready++);
    await tick();
    expect(ready).toBe(0); // 01:00: yesterday's session decides
    expect(picker.plan().day).toBeNull();
    s.setNow(at(2026, 12, 12, 10));
    void picker.open(() => ready++);
    await tick();
    expect(ready).toBe(1);
    expect(picker.plan().send).toMatchObject({ kind: "bar", date: "2026-12-12" });
  });

  // Pflichtfall 2 – Rollback-Integrität: a failure in the middle leaves the bar as it was
  it("keeps the bar as it was when the settings cannot be read", async () => {
    const s = setup({ config: async () => Promise.reject(new Error("config broken")) });
    const picker = s.create();
    state.slot = "alternative";
    state.night = "keep";
    state.files = [textFile];
    await expect(picker.open()).rejects.toThrow("config broken");
    expect(state.config).toBeNull(); // nothing was committed
    expect(state.slot).toBe("alternative");
    expect(state.night).toBe("keep");
    expect(state.files).toHaveLength(1); // the typed text and the attachment are untouched
    expect(s.redraws).toBe(0);
  });

  it("keeps the last target and says so when a host's session list fails", async () => {
    const s = setup({ config: async () => lastBar(), list: async () => Promise.reject(new Error("ssh down")) });
    const picker = s.create();
    picker.noteSent(sent());
    await picker.open();
    expect(state.sessions.size).toBe(0); // a failed list is not an empty one
    expect(s.notes).toContain("ssh down"); // rule 2b: shown, never hidden as "no sessions"
    // the choice survives: the session the bar sent to last still sends, the failed list changed nothing
    expect(picker.plan().send).toMatchObject({ kind: "bar", path: "/s/a.jsonl", title: "Note" });
  });

  it("shows why a target cannot send instead of sending somewhere else", async () => {
    const s = setup({ config: async () => settings({ standard: { mode: "day" } }) });
    const picker = s.create();
    await picker.open();
    expect(picker.plan().blocked).toBe("Day sessions need a project");
    expect(picker.plan().ask).toBe(false); // nothing is asked for a target that cannot send
  });
});

describe("the ⇄ switch", () => {
  const withAlt = () =>
    settings({ standard: { mode: "day", projectId: "p1" }, alternative: { mode: "day", projectId: "p2" } });
  it("switches to the alternative and remembers the night it was chosen in", async () => {
    const s = setup({ config: async () => withAlt(), list: hasYesterday });
    const picker = s.create();
    await picker.open();
    picker.toggleSlot();
    // the day session of a subproject belongs to the folder of its main project, so the label names that one
    expect(picker.plan()).toMatchObject({ slot: "alternative", label: "📓 2026-12-11_Journal · PiBar" });
    expect(state.slotNight).toBe("2026-12-11");
    picker.toggleSlot();
    expect(picker.plan().slot).toBe("standard");
    expect(state.slotNight).toBe("");
  });

  it("does nothing while no alternative is set", async () => {
    const s = setup();
    const picker = s.create();
    state.config = settings();
    await picker.open();
    picker.toggleSlot();
    expect(picker.plan().slot).toBe("standard");
  });

  it("goes back to the standard target when the switch time has passed (spec 2.3)", async () => {
    const s = setup({ config: async () => withAlt() });
    const picker = s.create();
    await picker.open();
    picker.toggleSlot();
    s.setNow(at(2026, 12, 12, 7)); // 07:00, after the switch at 06:00
    await picker.open();
    expect(picker.plan().slot).toBe("standard");
  });

  // Pflichtfall 1 – Concurrency: the target changes while a send is on its way
  it("leaves a running send and the typed text alone when the target changes", async () => {
    const s = setup({ config: async () => withAlt() });
    const picker = s.create();
    await picker.open();
    state.sending = true; // a send is running
    state.files = [textFile];
    picker.setManual("sess|h|/s/a.jsonl");
    picker.toggleSlot();
    expect(state.sending).toBe(true); // the latch is not touched
    expect(state.files).toHaveLength(1);
    expect(picker.plan().value).toBe("bar"); // the manual choice belonged to the old target
    state.sending = false;
  });

  it("works the journal day out again for the new target", async () => {
    const s = setup({ config: async () => withAlt(), list: async () => [session("/s/a.jsonl", "2026-12-11_Journal")] });
    const picker = s.create();
    await picker.open();
    picker.toggleSlot();
    expect(picker.plan().day).toMatchObject({ date: "2026-12-11", ask: true });
    expect(picker.plan().send).toMatchObject({ slot: "alternative", date: "2026-12-11" });
  });
});

describe("the night question", () => {
  const askSetup = (over: Partial<PickDeps> = {}) => setup({ list: hasYesterday, ...over });

  it("answers with the day it was asked for and keeps asking until then", async () => {
    const s = askSetup();
    const picker = s.create();
    await picker.open();
    expect(picker.plan().ask).toBe(true);
    picker.answer("keep");
    expect(picker.plan()).toMatchObject({ ask: false, day: { date: "2026-12-11", night: "keep" } });
    expect(picker.plan().send).toMatchObject({ night: "keep", date: "2026-12-11" });
    picker.answer("new");
    expect(picker.plan().day).toMatchObject({ date: "2026-12-12" });
  });

  // Pflichtfall 1 – Concurrency: quick-sent arrives while the question is open
  it("keeps the question and the answer when quick-sent arrives in between", async () => {
    const s = askSetup();
    const picker = s.create();
    await picker.open();
    picker.noteSent(sent({ path: "/s/b.jsonl", key: "h|/s/b.jsonl" }));
    expect(picker.plan().ask).toBe(true); // the question is still there
    picker.answer("keep");
    expect(picker.plan()).toMatchObject({ ask: false, day: { date: "2026-12-11" } });
    expect(state.last?.name).toBe("Note"); // and the new target is remembered
  });

  // Pflichtfall 2 – Rollback-Integrität: the answer cannot be stored
  it("changes nothing when the device cannot store the answer", async () => {
    const s = askSetup({ writeNight: failStorage });
    const picker = s.create();
    await picker.open();
    state.night = "keep";
    expect(() => picker.answer("new")).toThrow("disk full");
    expect(state.night).toBe("keep"); // the previous answer is the one that counts (rule 2a)
    expect(picker.plan().ask).toBe(true); // the question stays until an answer was stored
  });

  // Pflichtfall 3 – Fehler-Propagation
  it("passes the storage error on to the caller", async () => {
    const s = askSetup({ writeNight: failStorage });
    const picker = s.create();
    await picker.open();
    expect(() => picker.answer("new")).toThrow(/disk full/);
  });

  it("refuses an answer that is not one of the two", async () => {
    const s = askSetup();
    const picker = s.create();
    await picker.open();
    expect(() => picker.answer("later" as "keep")).toThrow();
    expect(s.stored.size).toBe(0);
    expect(state.night).toBeNull();
  });
});

describe('quick-sent and the "last" target', () => {
  it("takes the session the main window used, also one without a file", async () => {
    const s = setup({ config: async () => lastBar() });
    const picker = s.create();
    await picker.open();
    picker.noteSent(sent({ path: "", key: "h|new-42", created: true }));
    expect(picker.plan()).toMatchObject({ label: "🕘 Note" });
    // a session without a file travels as a key: the main window opens it as a tab (quickBridge.ts)
    expect(picker.plan().send).toMatchObject({ kind: "bar", key: "h|new-42" });
    picker.noteSent(sent());
    expect(picker.plan().send).toMatchObject({ kind: "bar", path: "/s/a.jsonl", title: "Note" });
  });

  // Pflichtfall 3 – Fehler-Propagation: an incomplete event is reported, not silently ignored
  it("says so when the main window did not say where the message went", async () => {
    const s = setup({ config: async () => lastBar() });
    const picker = s.create();
    await picker.open();
    picker.noteSent(null);
    picker.noteSent(sent({ path: "", key: "", name: "" }));
    expect(s.notes.join(" ")).toContain("did not say where the message went");
    expect(state.last).toBeNull();
  });

  it("keeps the manual choice while quick-sent arrives during a send", async () => {
    const s = setup({ config: async () => lastBar() });
    const picker = s.create();
    await picker.open();
    picker.setManual("sess|h|/s/a.jsonl");
    state.sending = true;
    picker.noteSent(sent({ path: "/s/b.jsonl", key: "h|/s/b.jsonl" }));
    expect(picker.plan().value).toBe("sess|h|/s/a.jsonl"); // what the user picked still sends
    expect(picker.plan().send).toMatchObject({ kind: "session", path: "/s/a.jsonl" });
    state.sending = false;
  });
});

describe("the target modes of spec 2.3", () => {
  it("preselects a new session in the project's folder", async () => {
    const s = setup({ config: async () => settings({ standard: { mode: "new", projectId: "p2" } }) });
    const picker = s.create();
    await picker.open();
    expect(picker.plan()).toMatchObject({ label: "New · PiBar", blocked: "", hostId: "h" });
    expect(picker.plan().send).toMatchObject({ kind: "bar", slot: "standard", hostId: "h", cwd: "~/work/pibar" });
  });

  it('locks the send button in "pick" mode until a session is chosen', async () => {
    const s = setup({ config: async () => settings({ standard: { mode: "pick" } }) });
    const picker = s.create();
    await picker.open();
    expect(picker.plan().blocked).toBe("Choose a session in the bar first.");
    picker.setManual("sess|h|/s/a.jsonl");
    expect(picker.plan().blocked).toBe("");
    expect(picker.plan().send).toMatchObject({ kind: "session", hostId: "h", path: "/s/a.jsonl" });
  });

  it("keeps the manual choice until the bar closes", async () => {
    const s = setup({ config: async () => settings({ standard: { mode: "day", projectId: "p1" } }) });
    const picker = s.create();
    await picker.open();
    picker.setManual("active");
    expect(picker.plan().send).toEqual({ kind: "active" });
    picker.setManual("bar"); // picking the configured target again means "no manual choice"
    expect(picker.plan().value).toBe("bar");
    await picker.open(); // the bar closes and opens again
    expect(picker.plan().value).toBe("bar");
    expect(picker.plan().send).toMatchObject({ kind: "bar" });
  });

  it("starts a new session in a project picked in the dropdown", async () => {
    const s = setup();
    const picker = s.create();
    await picker.open();
    picker.setManual("proj|p2");
    // a subproject runs in the folder of its main project
    expect(picker.plan().send).toEqual({ kind: "new", hostId: "h", cwd: "~/work/pibar", projectId: "p2" });
  });

  it('opens "choose in the bar" with the target picked last, only for that mode', async () => {
    let kept = "";
    let bar: Partial<BarCfg> = { standard: { mode: "pick" } };
    const s = setup({
      config: async () => settings(bar),
      readPick: () => kept,
      writePick: (v) => void (kept = v),
    });
    const picker = s.create();
    await picker.open();
    picker.setManual("proj|p1");
    await picker.open();
    expect(picker.plan()).toMatchObject({ value: "proj|p1", blocked: "" });
    bar = { standard: { mode: "day", projectId: "p1" }, alternative: { mode: "pick" } };
    await picker.open();
    expect(picker.plan().value).toBe("bar"); // the journal is not replaced by the pick
    picker.setManual("active");
    expect(kept).toBe("proj|p1"); // a choice by hand on the journal is not kept
    picker.toggleSlot();
    expect(picker.plan().value).toBe("proj|p1");
  });

  it("sends nothing for a target whose project has no folder, and says why", async () => {
    const broken: Project = { ...project, dir: "  " };
    const s = setup({
      config: async () => ({ ...settings(), projects: [broken] }) as AppConfig,
    });
    const picker = s.create();
    await picker.open();
    expect(picker.plan().blocked).toContain("no folder");
    expect(s.notes.join(" ")).toContain("no folder"); // the broken project is reported, not hidden
  });
});
