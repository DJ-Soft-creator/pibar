import { afterEach, expect, it, vi } from "vitest";
import type { ListRow } from "./sessions";

const io = vi.hoisted(() => ({ adoptSessionFile: vi.fn(), loadSessions: vi.fn() }));
vi.mock("./sessions", () => io);
vi.mock("./sessionTab", () => ({}));
vi.mock("./sessionGroups", () => ({ metaOf: () => ({}), refKey: () => "parent" }));
vi.mock("./state", () => ({ state: {} }));
vi.mock("./activity", () => ({ isWorking: () => false }));
vi.mock("../shared/api", () => ({}));
vi.mock("../shared/dom", () => ({ h: () => ({}) }));
vi.mock("../shared/i18n", () => ({ t: (key: string) => key }));

const { sessionKids } = await import("./subagents");

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("repeated renders during a live subsession never rescan the host, even before the file appears", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("window", { setTimeout });
  const runs = [{ agent: "session", status: "running", task: "test", sessionFile: "/child.jsonl" }];
  const tab = { hostId: "host", sessionPath: null, subagentCalls: new Map([["call", { runs }]]) };
  const row = { ref: { tab } } as unknown as ListRow;
  for (let i = 0; i < 50; i++) {
    expect(sessionKids(row, [], vi.fn())).not.toBeNull();
    await vi.advanceTimersByTimeAsync(500);
  }
  expect(io.adoptSessionFile).toHaveBeenCalledTimes(1);
  expect(io.loadSessions).not.toHaveBeenCalled();
});
