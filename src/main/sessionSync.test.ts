// Tests for how an open desktop session follows another device: host and tab are faked, the decisions are the real ones.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionWatch } from "../shared/sessionSync";
import { freshSync } from "../shared/sessionSync";
import type { SessionLock } from "../shared/sessionLock";
import type { SessionTab } from "./sessionTab";

const { host, state } = vi.hoisted(() => ({
  host: { watch: null as unknown, file: "", looks: 0 },
  state: { tabs: new Map<string, unknown>(), active: null },
}));
vi.mock("./state", () => ({ state }));
vi.mock("../shared/api", () => ({
  api: {
    sessionWatch: () => {
      host.looks++;
      return Promise.resolve(host.watch);
    },
    readSessionFile: () => Promise.resolve(host.file),
  },
}));

const { syncBeforeSend, syncTab } = await import("./sessionSync");

const look = (o: Partial<SessionWatch> = {}): SessionWatch => ({
  size: 100,
  messages: 2,
  background: false,
  holder: "",
  since: 0,
  ...o,
});
const entry = (message: object) => JSON.stringify({ type: "message", id: "a", message });
const DONE = entry({ role: "assistant", provider: "p", model: "phone-model", stopReason: "stop", content: [] });
const OPEN = entry({ role: "assistant", provider: "p", model: "phone-model", stopReason: "toolUse", content: [] });

function fakeTab() {
  const calls: string[] = [];
  const tab = {
    hostId: "h",
    sessionPath: "/s.jsonl",
    key: "h|/s.jsonl",
    alive: true,
    streaming: false,
    bg: null,
    detached: false,
    isRestarting: false,
    readOnly: null as SessionLock | null,
    model: { provider: "p", id: "mac-model" },
    sync: freshSync(),
    syncEpoch: 0,
    fileDone: true,
    yieldTo(lock: SessionLock) {
      calls.push(`read:${lock.holder}`);
      tab.readOnly = lock;
      tab.alive = false;
    },
    followElsewhere() {
      calls.push("background");
      return Promise.resolve();
    },
    reload() {
      calls.push(`reload:${tab.model.id}`);
      tab.readOnly = null;
      tab.alive = true;
      tab.sync = freshSync();
      tab.syncEpoch++;
      return Promise.resolve();
    },
  };
  state.tabs.set(tab.key, tab);
  return { tab: tab as unknown as SessionTab, raw: tab, calls };
}

async function see(tab: SessionTab, w: SessionWatch, file = host.file) {
  host.watch = w;
  host.file = file;
  await syncTab(tab);
}

beforeEach(() => {
  state.tabs.clear();
  host.file = "";
  host.looks = 0;
});

describe("syncTab", () => {
  it("loads the session again when a complete answer came from elsewhere, with the model used there", async () => {
    const { tab, calls } = fakeTab();
    await see(tab, look());
    await see(tab, look({ size: 300, messages: 4 }), DONE);
    expect(calls).toEqual(["reload:phone-model"]);
    // the reload took a new look itself: the same file is no news
    await see(tab, look({ size: 300, messages: 4 }));
    expect(calls).toHaveLength(1);
  });
  it("reads along while an answer is written elsewhere, then starts Pi again", async () => {
    const { tab, calls, raw } = fakeTab();
    await see(tab, look());
    await see(tab, look({ size: 200, messages: 3 }), OPEN);
    expect(calls).toEqual(["read:other"]);
    const end = look({ size: 400, messages: 5 });
    await see(tab, end, DONE);
    raw.fileDone = true;
    await see(tab, end);
    await see(tab, end);
    expect(calls).toEqual(["read:other", "read:other", "reload:mac-model"]);
  });
  it("gives way to another Pi and comes back when that is gone", async () => {
    const { tab, calls } = fakeTab();
    await see(tab, look({ holder: "webapp" }), DONE);
    await see(tab, look({ holder: "webapp" }));
    expect(calls).toEqual(["read:webapp"]);
    await see(tab, look());
    await see(tab, look());
    expect(calls[calls.length - 1]).toMatch(/^reload/);
  });
  it("follows a run in the background", async () => {
    const { tab, calls } = fakeTab();
    await see(tab, look({ background: true }));
    expect(calls).toEqual(["background"]);
  });
  it("leaves a working, closed or newly used session alone", async () => {
    const { tab, raw, calls } = fakeTab();
    raw.streaming = true;
    await see(tab, look({ holder: "webapp" }));
    raw.streaming = false;
    host.watch = look({ holder: "webapp" });
    const going = syncTab(tab);
    raw.syncEpoch++; // a message was sent while the host was asked
    await going;
    state.tabs.clear();
    await see(tab, look({ holder: "webapp" }));
    expect(calls).toEqual([]);
  });
  it("before a message one look is enough for a moment", async () => {
    const { tab } = fakeTab();
    host.watch = look();
    await syncBeforeSend(tab);
    await syncBeforeSend(tab);
    expect(host.looks).toBe(1);
  });
});
