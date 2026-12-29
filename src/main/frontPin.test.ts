// Journal pin persistence, from the toolbar through the real save queue and API. The Rust config test consumes
// the same IPC payload (frontPin.save.json) and reloads it from disk.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api, type AppConfig, type QuickSubmit } from "../shared/api";
import { defaultBar } from "../shared/barTarget";
import { $, openModal, toast } from "../shared/dom";
import { openBarTarget } from "./quickBridge";
import { activate, nameNewSession, openSession } from "./sessions";
import { onBeforeConfigSave, onConfigSaved } from "./configSync";
import expected from "./frontPin.save.json";
import type { SessionTab } from "./sessionTab";
import { applyFrontPin } from "./sessionTabs";
import { saveConfig, saveConfigStrict, state } from "./state";
import { wireToolbarJournal } from "./toolbarJournal";

vi.mock("./screenControl", () => ({ grantScreen: vi.fn() }));

vi.mock("./sessions", () => ({ activate: vi.fn(), openSession: vi.fn(), nameNewSession: vi.fn() }));
vi.mock("./sessionGroups", () => ({ metaOf: (key: string) => state.config.sessionMeta[key] }));
vi.mock("../shared/dom", async (original) => ({
  ...(await original<typeof import("../shared/dom")>()),
  $: vi.fn(() => ({ addEventListener() {}, children: [], insertBefore() {} })),
  h: () => ({ setAttribute() {}, firstElementChild: {}, remove() {} }),
  openModal: vi.fn(),
  toast: vi.fn(),
}));

const day = "h|day";
const other = "h|other";
const tab = () => ({ key: day, hostId: "h", cwd: "~", title: "Day", alive: true }) as SessionTab;
const writes = vi.fn(async (_payload: { cfg: AppConfig }) => {});
const saved = vi.fn();
const off: (() => void)[] = [];

beforeEach(() => {
  state.config = {
    hosts: [],
    ui: { showTools: true },
    sessionMeta: { [day]: { name: "Day" }, [other]: { tabPin: true, tabPos: 1, tabName: "Keep" } },
  } as unknown as AppConfig;
  state.tabs.set(day, tab());
  let disk = JSON.stringify(state.config);
  vi.stubGlobal("localStorage", { getItem: () => null });
  vi.stubGlobal("window", {
    setInterval: vi.fn(),
    __TAURI_INTERNALS__: {
      async invoke(cmd: string, args: unknown) {
        if (cmd === "get_config") return JSON.parse(disk);
        if (cmd !== "save_config") throw new Error(cmd);
        const payload = JSON.parse(JSON.stringify(args));
        await writes(payload);
        disk = JSON.stringify(payload.cfg);
      },
    },
  });
  off.push(onConfigSaved(() => saved(state.config.sessionMeta[day]?.tabPin)));
});

afterEach(() => {
  for (const unsubscribe of off.splice(0)) unsubscribe();
  state.tabs.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

/** Stop one write at IPC, not at a mocked save helper. */
function holdWrite() {
  let release!: () => void;
  let fail!: (e: Error) => void;
  const gate = new Promise<void>((resolve, reject) => {
    release = resolve;
    fail = reject;
  });
  const started = new Promise<void>((resolve) => {
    writes.mockImplementationOnce(() => {
      resolve();
      return gate;
    });
  });
  return { started, release, fail };
}

function wireClick(picker = false) {
  state.config.projects = [
    {
      id: "p",
      name: "Project",
      hostId: "h",
      dir: "~",
      collapsed: false,
      daily: { pattern: "Day", switchAt: "06:00", night: "ask" },
    },
  ];
  if (picker) state.config.projects.push({ ...state.config.projects[0], id: "second" });
  const button = new EventTarget() as HTMLElement;
  if (!picker) vi.mocked($).mockReturnValueOnce(button); // title
  vi.mocked($).mockReturnValueOnce(button); // listener
  wireToolbarJournal();
  return () => button.dispatchEvent(new Event("click"));
}

it("opens an existing day through the toolbar and sends the exact full-save payload roundtripped by Rust", async () => {
  const click = wireClick();
  const gate = holdWrite();
  click();
  click();
  await gate.started;
  click();
  gate.release();
  await vi.dynamicImportSettled();
  expect(activate).toHaveBeenCalledTimes(1);
  expect(toast).not.toHaveBeenCalled();
  expect(writes).toHaveBeenCalledExactlyOnceWith(expected);
  expect(saved).toHaveBeenCalledExactlyOnceWith(true);
  expect($).toHaveBeenCalledWith("session-tabs");
  expect(await api.getConfig()).toEqual(expected.cfg);
});

it("ignores duplicate clicks during selection and unlocks after picker cancellation", async () => {
  const click = wireClick(true);
  click();
  click();
  expect(openModal).toHaveBeenCalledTimes(1);
  vi.mocked(openModal).mock.calls[0][3]?.();
  await vi.dynamicImportSettled();
  expect(activate).not.toHaveBeenCalled();
  expect(writes).not.toHaveBeenCalled();
  expect(toast).not.toHaveBeenCalled();
  state.config.projects?.pop();
  click();
  await vi.dynamicImportSettled();
  expect(writes).toHaveBeenCalledTimes(1);
});

const quick = { target: { kind: "bar" } } as QuickSubmit;

it.each(["dead", "read-only"])("handles a listed file opening as %s without creating a duplicate", async (mode) => {
  const click = wireClick();
  state.config.ui.bar = { ...defaultBar(), standard: { mode: "day", projectId: "p" } };
  state.tabs.clear();
  vi.spyOn(api, "listSessions").mockResolvedValue([
    { path: "day", cwd: "~", name: "Day", title: "", id: "d", timestamp: "" },
  ]);
  const owner = tab();
  owner.alive = false;
  if (mode === "read-only") owner.readOnly = { holder: "webapp", since: 0 };
  vi.mocked(openSession).mockImplementationOnce(async () => {
    state.tabs.set(day, owner);
    return owner;
  });
  click();
  await vi.dynamicImportSettled();
  expect(openSession).toHaveBeenCalledExactlyOnceWith("h", "day", "~", "Day", undefined, undefined, undefined, "day");
  expect(writes).toHaveBeenCalledTimes(mode === "dead" ? 0 : 1);
  expect(toast).toHaveBeenCalledTimes(mode === "dead" ? 1 : 0);
  await expect(openBarTarget(quick)).rejects.toThrow();
  expect(nameNewSession).not.toHaveBeenCalled();
});

it("shares a pending day startup with Quick Bar and passes only the stable id", async () => {
  const click = wireClick();
  state.config.ui.bar = { ...defaultBar(), standard: { mode: "day", projectId: "p" } };
  state.tabs.clear();
  const key = "h|new-stable";
  state.config.sessionMeta[key] = { name: "Day", cwd: "~" };
  const list = vi.spyOn(api, "listSessions").mockResolvedValue([]);
  const owner = Object.assign(tab(), { key });
  let finish!: () => void;
  const started = new Promise<void>((resolve) => {
    vi.mocked(openSession).mockImplementationOnce(
      () =>
        new Promise((ready) => {
          finish = () => {
            state.tabs.set(key, owner);
            ready(owner);
          };
          resolve();
        }),
    );
  });
  click();
  await started;
  const bar = openBarTarget(quick);
  await vi.dynamicImportSettled();
  finish();
  expect((await bar).tab).toBe(owner);
  await vi.dynamicImportSettled();
  expect(list).toHaveBeenCalledTimes(1);
  expect(openSession).toHaveBeenCalledExactlyOnceWith("h", null, "~", "Day", undefined, undefined, "new-stable", "day");
  expect(nameNewSession).not.toHaveBeenCalled();
  expect(state.config.sessionMeta[key].tabPin).toBe(true);
  expect(writes).toHaveBeenCalledTimes(1);
});

it.each(["list", "start", "dead", "close", "replace", "name", "save"])(
  "reports %s failure once and allows retry",
  async (failure) => {
    const click = wireClick();
    state.tabs.clear();
    const list = vi.spyOn(api, "listSessions").mockResolvedValue([]);
    if (failure === "list") list.mockRejectedValueOnce(new Error("list"));
    else
      vi.mocked(openSession).mockImplementationOnce(async () => {
        if (failure === "start") throw new Error("start");
        const owner = tab();
        owner.alive = failure !== "dead";
        state.tabs.set(day, owner);
        if (owner.alive)
          vi.mocked(nameNewSession).mockImplementationOnce(async () => {
            if (failure === "close") state.tabs.delete(day);
            if (failure === "replace") state.tabs.set(day, tab());
            if (failure === "name") throw new Error("name");
          });
        return owner;
      });
    if (failure === "save") writes.mockRejectedValueOnce(new Error("save"));
    click();
    await vi.dynamicImportSettled();
    expect(toast).toHaveBeenCalledExactlyOnceWith(expect.any(String), "err");
    expect(writes).toHaveBeenCalledTimes(failure === "save" ? 1 : 0);
    expect(state.config.sessionMeta[day].tabPin).toBeUndefined();
    expect(state.config.sessionMeta[other].tabPos).toBe(1);
    if (failure === "list") expect(openSession).not.toHaveBeenCalled();
    if (failure === "dead") expect(nameNewSession).not.toHaveBeenCalled();
    state.tabs.set(day, tab());
    click();
    await vi.dynamicImportSettled();
    expect(state.config.sessionMeta[day].tabPin).toBe(true);
  },
);

it("never exposes a failed pin, and queued saves persist later edits without the pin", async () => {
  const live = state.config;
  const gate = holdWrite();
  const pin = applyFrontPin(day);
  await gate.started;
  expect(writes.mock.calls[0][0].cfg.sessionMeta).toEqual(expected.cfg.sessionMeta);
  expect(state.config).toBe(live);
  expect(live.sessionMeta[day].tabPin).toBeUndefined();
  expect(live.sessionMeta[other].tabPos).toBe(1);
  live.ui.showTools = false;
  const queued = saveConfig();
  live.sessionMeta[day].name = "Edited";
  await Promise.resolve();
  expect(writes).toHaveBeenCalledTimes(1);
  const error = new Error("disk full");
  gate.fail(error);
  await expect(pin).rejects.toBe(error);
  await queued;
  expect(saved).toHaveBeenCalledExactlyOnceWith(undefined);
  expect($).not.toHaveBeenCalled();
  expect(state.config).toBe(live);
  expect((await api.getConfig()).sessionMeta[day]).toEqual({ name: "Edited" });
  expect((await api.getConfig()).ui.showTools).toBe(false);
});

it("merges only pin fields and dequeues strict saves against the committed, latest state", async () => {
  const live = state.config;
  live.sessionMeta["h|removed"] = { name: "Remove" };
  const gate = holdWrite();
  const pin = applyFrontPin(day);
  await gate.started;
  const queued = saveConfigStrict();
  delete live.sessionMeta["h|removed"];
  const replacement = (live.sessionMeta[day] = { name: "Renamed", color: "red" });
  delete live.sessionMeta[other].tabName;
  live.ui.language = "de";
  await Promise.resolve();
  expect(writes).toHaveBeenCalledTimes(1);
  expect(saved).not.toHaveBeenCalled();
  gate.release();
  expect(await pin).toBe(true);
  await queued;
  expect(state.config).toBe(live);
  expect(live.sessionMeta["h|removed"]).toBeUndefined();
  expect(live.sessionMeta[day]).toBe(replacement);
  expect(replacement).toEqual({ name: "Renamed", color: "red", tabPin: true, tabPos: 1 });
  expect(live.sessionMeta[other]).toEqual({ tabPin: true, tabPos: 2 });
  expect(saved.mock.calls).toEqual([[true], [true]]);
  expect(await api.getConfig()).toEqual(live);
});

it("rechecks ownership after a preceding save; a replacement tab with the same key is not the caller", async () => {
  const gate = holdWrite();
  const first = saveConfigStrict();
  await gate.started;
  const pin = applyFrontPin(day);
  state.tabs.set(day, tab());
  gate.release();
  await first;
  expect(await pin).toBe(false);
  expect(writes).toHaveBeenCalledTimes(1);
});

it.each(["close", "exit", "replace", "delete target", "delete peer", "unpin", "drag", "replace config"])(
  "cancels during IPC on %s and repairs disk from current state, not a rollback snapshot",
  async (change) => {
    const gate = holdWrite();
    const pin = applyFrontPin(day);
    await gate.started;
    const metas = state.config.sessionMeta;
    if (change === "close") state.tabs.delete(day);
    if (change === "exit") state.tabs.get(day)!.alive = false;
    if (change === "replace") state.tabs.set(day, tab());
    if (change === "delete target") delete metas[day];
    if (change === "delete peer") delete metas[other];
    if (change === "unpin") delete metas[other].tabPin;
    if (change === "drag") metas[other].tabPos = 9;
    if (change === "replace config") state.config = structuredClone(state.config);
    state.config.ui.showTools = false;
    const latest = structuredClone(state.config);
    gate.release();
    expect(await pin).toBe(false);
    expect($).not.toHaveBeenCalled();
    expect(saved).toHaveBeenCalledExactlyOnceWith(undefined);
    expect(state.config).toEqual(latest);
    expect(await api.getConfig()).toEqual(latest);
  },
);

it("reports failed cancellation repairs and lets the next save restore the current settings", async () => {
  const gate = holdWrite();
  const pin = applyFrontPin(day);
  await gate.started;
  state.tabs.delete(day);
  writes.mockRejectedValueOnce(new Error("repair failed"));
  const queued = saveConfigStrict();
  gate.release();
  await expect(pin).rejects.toThrow("repair failed");
  await queued;
  expect(saved).toHaveBeenCalledExactlyOnceWith(undefined);
  expect((await api.getConfig()).sessionMeta[day]).toEqual({ name: "Day" });
  expect(await applyFrontPin(day)).toBe(false);
  expect(writes).toHaveBeenCalledTimes(3);
});

it("skips empty plans and replans consecutive pins rather than saving a stale plan twice", async () => {
  const prepare = vi.fn();
  off.push(onBeforeConfigSave(prepare));
  delete state.config.sessionMeta[other];
  expect(await applyFrontPin(day)).toBe(false);
  state.config.sessionMeta[other] = { tabPin: true };
  delete state.config.sessionMeta[day];
  expect(await Promise.all([applyFrontPin(day), applyFrontPin(day)])).toEqual([true, false]);
  expect(prepare).toHaveBeenCalledTimes(1);
  expect(writes).toHaveBeenCalledTimes(1);
  expect(state.config.sessionMeta[day]).toEqual({ tabPin: true, tabPos: 1 });
});

it("propagates preparation errors, keeps the normal toast path, and recovers the queue", async () => {
  const stop = onBeforeConfigSave(() => {
    throw new Error("prepare");
  });
  off.push(stop);
  await expect(applyFrontPin(day)).rejects.toThrow("prepare");
  expect(writes).not.toHaveBeenCalled();
  stop();
  writes.mockRejectedValueOnce(new Error("failed"));
  await saveConfig();
  expect(toast).toHaveBeenCalledWith(expect.stringContaining("failed"), "err");
  expect(saved).not.toHaveBeenCalled();
  await saveConfigStrict();
  expect(saved).toHaveBeenCalledExactlyOnceWith(undefined);
});

it("stamps the private candidate, not live metadata or the sync baseline, until IPC succeeds", async () => {
  // Startup installs lifetime hooks. Give them a private registry even when tests run in random order.
  vi.resetModules();
  const sync = await import("./configExchange");
  const isolated = await import("./state");
  const tabs = await import("./sessionTabs");
  isolated.state.config = state.config;
  isolated.state.tabs.set(day, tab());
  const metas = state.config.sessionMeta;
  for (const m of Object.values(metas)) m.updatedAt = 1;
  sync.wireConfigAutoSync();
  const gate = holdWrite();
  const pin = tabs.applyFrontPin(day);
  await gate.started;
  expect(writes.mock.calls[0][0].cfg.sessionMeta[day].updatedAt).toBeGreaterThan(1);
  expect(metas[day].updatedAt).toBe(1);
  gate.fail(new Error("rejected"));
  await expect(pin).rejects.toThrow("rejected");
  await isolated.saveConfigStrict();
  expect(metas[day].updatedAt).toBe(1);
  expect(await tabs.applyFrontPin(day)).toBe(true);
  expect(metas[day].updatedAt).toBeGreaterThan(1);
  expect((await api.getConfig()).sessionMeta).toEqual(metas);
});
