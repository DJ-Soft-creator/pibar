// Tests for barTargets.ts with the session functions replaced: the first message to a day target creates the day
// session once, the next ones (also at the same moment, also after the tab was closed, also while it has no file yet)
// find it again, and a target that does not work ends in a message instead of a new session.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Project, SessionInfo } from "../shared/api";
import { defaultDaily } from "../shared/daily";

interface FakeTab {
  key: string;
  hostId: string;
  cwd: string;
  sessionPath: string | null;
  newId: string;
  title: string;
  pendingName: string;
}

const h = vi.hoisted(() => ({
  state: {
    config: {} as Record<string, unknown>,
    tabs: new Map<string, unknown>(),
  },
  listSessions: vi.fn(),
  openSession: vi.fn(),
  nameNewSession: vi.fn(),
  activate: vi.fn(),
  toast: vi.fn(),
}));

vi.mock("./state", () => ({ state: h.state }));
vi.mock("../shared/api", () => ({ api: { listSessions: h.listSessions } }));
vi.mock("../shared/dom", () => ({
  toast: h.toast,
  errMsg: (e: unknown) => (e instanceof Error ? e.message : String(e)),
}));
vi.mock("./sessions", () => ({ openSession: h.openSession, nameNewSession: h.nameNewSession, activate: h.activate }));

import { resolveBarTarget } from "./barTargets";

const main: Project = { id: "m", name: "Notes", hostId: "h", dir: "~/notes", collapsed: false, daily: defaultDaily() };
const NAME = "2026-12-11_Journal";
const day = { kind: "bar", slot: "standard", date: "2026-12-11" } as const;
let created = 0;

beforeEach(() => {
  vi.clearAllMocks();
  created = 0;
  h.state.tabs.clear();
  h.state.config = {
    hosts: [{ id: "h", name: "Mac", defaultDir: "~/work" }],
    projects: [main],
    presets: [],
    sessionMeta: {},
    ui: { bar: { standard: { mode: "day", projectId: "m" } } },
  };
  h.listSessions.mockResolvedValue([]);
  // like openSession: a placeholder entry from the start, the tab joins the open tabs only when Pi has started
  h.openSession.mockImplementation(
    async (
      hostId: string,
      path: string | null,
      cwd: string,
      title: string,
      _preset?: string,
      _subproject?: string,
      pendingId?: string,
    ) => {
      const meta = h.state.config.sessionMeta as Record<string, unknown>;
      const newId = pendingId ?? `new-${++created}`;
      const tab: FakeTab = {
        key: `${hostId}|${path ?? newId}`,
        hostId,
        cwd,
        sessionPath: path,
        newId,
        title,
        pendingName: "",
      };
      if (!path) meta[tab.key] ??= { cwd, createdAt: created };
      await new Promise((r) => setTimeout(r, 5));
      h.state.tabs.set(tab.key, tab);
      return tab;
    },
  );
  // like nameNewSession: the name belongs to the session from the start
  h.nameNewSession.mockImplementation(async (tab: FakeTab, name: string) => {
    tab.title = name;
    tab.pendingName = name;
    (h.state.config.sessionMeta as Record<string, Record<string, unknown>>)[tab.key]!.name = name;
  });
});

describe("resolveBarTarget: the day session", () => {
  it("the first message creates it once, in the project folder, named; the second one finds it again", async () => {
    const first = (await resolveBarTarget(day)) as unknown as FakeTab;
    expect(h.openSession).toHaveBeenCalledTimes(1);
    expect(h.openSession).toHaveBeenCalledWith("h", null, "~/notes", NAME, undefined, undefined);
    expect(h.nameNewSession).toHaveBeenCalledWith(first, NAME);
    expect(h.listSessions).toHaveBeenCalledWith("h");

    // it has no file yet (Pi saves with the first answer): still the same session
    const second = await resolveBarTarget(day);
    expect(second).toBe(first);
    expect(h.openSession).toHaveBeenCalledTimes(1);
    expect(h.activate).toHaveBeenCalledWith(first);
  });

  it("two messages at the same moment still make one session", async () => {
    const [a, b] = await Promise.all([resolveBarTarget(day), resolveBarTarget(day)]);
    expect(a).toBe(b);
    expect(h.openSession).toHaveBeenCalledTimes(1);
  });

  it("after its tab was closed the placeholder opens again under its stable id, without asking the host", async () => {
    const first = (await resolveBarTarget(day)) as unknown as FakeTab;
    h.state.tabs.delete(first.key);
    h.listSessions.mockClear();
    const again = (await resolveBarTarget(day)) as unknown as FakeTab;
    expect(h.openSession).toHaveBeenCalledTimes(2);
    expect(h.openSession).toHaveBeenLastCalledWith("h", null, "~/notes", NAME, undefined, undefined, first.newId);
    expect(again.key).toBe(first.key);
    expect(h.listSessions).not.toHaveBeenCalled();
  });

  it("a day session that exists as a file (created on the phone) is opened, not created", async () => {
    const file: SessionInfo = {
      path: "/s/day.jsonl",
      id: "x",
      cwd: "~/notes",
      timestamp: "2026-12-11T05:00:00.000Z",
      title: "",
      name: NAME,
    };
    h.listSessions.mockResolvedValue([file]);
    await resolveBarTarget(day);
    expect(h.openSession).toHaveBeenCalledTimes(1);
    expect(h.openSession).toHaveBeenCalledWith("h", "/s/day.jsonl", "~/notes", NAME);
    expect(h.nameNewSession).not.toHaveBeenCalled();
  });

  it("another day gets another session", async () => {
    await resolveBarTarget(day);
    await resolveBarTarget({ ...day, date: "2026-12-12" });
    expect(h.openSession).toHaveBeenCalledTimes(2);
    expect(h.openSession).toHaveBeenLastCalledWith("h", null, "~/notes", "2026-12-12_Journal", undefined, undefined);
  });
});

describe("resolveBarTarget: a target that does not work", () => {
  it("a deleted project gives a message and creates nothing", async () => {
    h.state.config.projects = [];
    await expect(resolveBarTarget(day)).rejects.toThrow(/project of the bar target no longer exists/);
    expect(h.openSession).not.toHaveBeenCalled();
    expect(h.listSessions).not.toHaveBeenCalled();
  });

  it("no project, mode choose-every-time, switched-off alternative: each says what to do", async () => {
    const ui = h.state.config.ui as { bar: Record<string, unknown> };
    ui.bar = { standard: { mode: "pick" } };
    await expect(resolveBarTarget(day)).rejects.toThrow(/Choose a session in the bar/);
    ui.bar = { standard: { mode: "last" } };
    await expect(resolveBarTarget({ ...day, slot: "alternative" })).rejects.toThrow(
      /alternative target is switched off/,
    );
    expect(h.openSession).not.toHaveBeenCalled();
  });

  it("a host that cannot be asked gives a message instead of a possible second day session", async () => {
    h.listSessions.mockRejectedValue(new Error("ssh: timeout"));
    await expect(resolveBarTarget(day)).rejects.toThrow(/Could not load the sessions of Mac: ssh: timeout/);
    expect(h.openSession).not.toHaveBeenCalled();
    // and the queue goes on: the next message is not stuck behind the failure
    h.listSessions.mockResolvedValue([]);
    await resolveBarTarget(day);
    expect(h.openSession).toHaveBeenCalledTimes(1);
  });
});

describe("resolveBarTarget: new sessions and the session last used", () => {
  it("mode new: every message a new session in the project, named by the naming setting", async () => {
    (h.state.config.ui as { bar: unknown }).bar = { standard: { mode: "new", projectId: "m", preset: "fast" } };
    (h.state.config as { presets: unknown }).presets = [{ id: "fast" }];
    const a = await resolveBarTarget({ kind: "bar" });
    const b = await resolveBarTarget({ kind: "bar" });
    expect(a).not.toBe(b);
    expect(h.openSession).toHaveBeenCalledTimes(2);
    expect(h.openSession.mock.calls[0]!.slice(0, 2)).toEqual(["h", null]);
    expect(h.openSession.mock.calls[0]![4]).toBe("fast");
    expect(h.nameNewSession).toHaveBeenCalledTimes(2);
  });

  it("a remembered session without a file: the open tab; gone: a new session with a notice", async () => {
    const first = (await resolveBarTarget({ kind: "bar" })) as unknown as FakeTab;
    const open = await resolveBarTarget({ kind: "tab", key: first.key, hostId: "h", cwd: "~/notes" });
    expect(open).toBe(first);
    h.openSession.mockClear();
    await resolveBarTarget({ kind: "tab", key: "h|new-gone", hostId: "h", cwd: "~/notes/x" });
    expect(h.toast).toHaveBeenCalledTimes(1);
    expect(h.openSession).toHaveBeenCalledWith("h", null, "~/notes/x", expect.any(String), undefined, undefined);
    expect(h.nameNewSession).toHaveBeenCalledTimes(1); // only the first (day) session was named
  });
});
