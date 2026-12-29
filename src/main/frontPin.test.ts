// Journal pin persistence, from the toolbar through the real save queue and API. The Rust config test consumes
// the same IPC payload (frontPin.save.json) and reloads it from disk.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api, type AppConfig } from "../shared/api";
import { $, toast } from "../shared/dom";
import { onBeforeConfigSave, onConfigSaved } from "./configSync";
import expected from "./frontPin.save.json";
import type { SessionTab } from "./sessionTab";
import { applyFrontPin } from "./sessionTabs";
import { saveConfig, saveConfigStrict, state } from "./state";
import { openTodaySession } from "./toolbarJournal";

vi.mock("./sessions", () => ({ activate: vi.fn(), openSession: vi.fn(), nameNewSession: vi.fn() }));
vi.mock("./sessionGroups", () => ({ metaOf: (key: string) => state.config.sessionMeta[key] }));
vi.mock("../shared/dom", async (original) => ({
  ...(await original<typeof import("../shared/dom")>()),
  $: vi.fn(() => ({ addEventListener() {}, children: [], insertBefore() {} })),
  h: () => ({ setAttribute() {}, firstElementChild: {}, remove() {} }),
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

it("opens an existing day through the toolbar and sends the exact full-save payload roundtripped by Rust", async () => {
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
  openTodaySession();
  await vi.dynamicImportSettled();
  expect(toast).not.toHaveBeenCalled();
  expect(writes).toHaveBeenCalledExactlyOnceWith(expected);
  expect(saved).toHaveBeenCalledExactlyOnceWith(true);
  expect($).toHaveBeenCalledWith("session-tabs");
  expect(await api.getConfig()).toEqual(expected.cfg);
});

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

it.each(["close", "delete target", "delete peer", "unpin", "drag", "replace config"])(
  "cancels during IPC on %s and repairs disk from current state, not a rollback snapshot",
  async (change) => {
    const gate = holdWrite();
    const pin = applyFrontPin(day);
    await gate.started;
    const metas = state.config.sessionMeta;
    if (change === "close") state.tabs.delete(day);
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
