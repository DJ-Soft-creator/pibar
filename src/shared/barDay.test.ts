// Tests for barDay.ts: the day target as the bar sees it (journal day, name, existence, night question).
import { describe, expect, it } from "vitest";
import type { BarTarget, Project, SessionInfo, SessionMeta } from "./api";
import { dayView, readNightAnswer, type DayInput, type DayView } from "./barDay";
import { defaultDaily, nightKey } from "./daily";

/** Local time, month 1-12 */
const at = (y: number, mo: number, d: number, h = 0, mi = 0) => new Date(y, mo - 1, d, h, mi, 0);

const main: Project = { id: "m", name: "Notes", hostId: "h", dir: "~/notes", collapsed: false, daily: defaultDaily() };
const sub: Project = { id: "s", name: "Sub", hostId: "h", dir: "~/notes", collapsed: false, parentId: "m" };
const target: BarTarget = { mode: "day", projectId: "m" };
const file = (path: string, name: string | null, cwd = "~/notes"): SessionInfo => ({
  path,
  id: path,
  cwd,
  timestamp: "2026-12-11T08:00:00.000Z",
  title: "",
  name,
});
const input = (over: Partial<DayInput> = {}): DayInput => ({
  target,
  projects: [main, sub],
  metas: {},
  sessionsOf: () => [],
  now: at(2026, 12, 12, 14, 0),
  ...over,
});
const view = (over: Partial<DayInput> = {}): DayView => {
  const v = dayView(input(over));
  if (typeof v === "string") throw new Error(v);
  return v;
};

describe("dayView", () => {
  it("names today's session and knows whether it exists", () => {
    const none = view();
    expect(none).toMatchObject({ date: "2026-12-12", name: "2026-12-12_Journal", ask: false, exists: false });
    const there = view({ sessionsOf: () => [file("/a", "2026-12-12_Journal")] });
    expect(there.exists).toBe(true);
  });

  it("does not know before the host's list is there", () => {
    expect(view({ sessionsOf: () => undefined }).exists).toBeUndefined();
  });

  it("a subproject uses the settings and folder of its main project", () => {
    const v = view({ target: { mode: "day", projectId: "s" }, sessionsOf: () => [file("/a", "2026-12-12_Journal")] });
    expect(v.main.id).toBe("m");
    expect(v.exists).toBe(true);
  });

  it("finds a session without a file among the placeholders", () => {
    const metas: Record<string, SessionMeta> = {
      "h|new-abc-123456": { name: "2026-12-12_Journal", cwd: "~/notes", createdAt: 1 },
    };
    expect(view({ metas, sessionsOf: () => undefined }).exists).toBe(true);
    // a placeholder of another folder does not count
    const elsewhere = { "h|new-abc-123456": { name: "2026-12-12_Journal", cwd: "~/other", createdAt: 1 } };
    expect(view({ metas: elsewhere }).exists).toBe(false);
  });

  it("gives the reason when there is no project", () => {
    expect(dayView(input({ target: { mode: "day" } }))).toBe("no-project");
    expect(dayView(input({ target: { mode: "last" } }))).toBe("no-project");
    expect(dayView(input({ target: { mode: "day", projectId: "gone" } }))).toBe("project-gone");
  });

  describe("the night", () => {
    const night = at(2026, 12, 12, 1, 0);
    const yesterdays = [file("/y", "2026-12-11_Journal")];

    it("asks when yesterday's session exists and nobody answered", () => {
      const v = view({ now: night, sessionsOf: () => yesterdays });
      expect(v).toMatchObject({
        ask: true,
        pending: false,
        date: "2026-12-11",
        today: "2026-12-12",
        yesterday: "2026-12-11",
      });
      expect(v.name).toBe("2026-12-11_Journal");
      expect(v.exists).toBe(true);
    });

    it("counts today silently when yesterday has no session", () => {
      const v = view({ now: night, sessionsOf: () => [] });
      expect(v).toMatchObject({ ask: false, pending: false, date: "2026-12-12", exists: false });
    });

    it("waits for the list: no question and today's day until it is known, but pending", () => {
      const v = view({ now: night, sessionsOf: () => undefined });
      expect(v).toMatchObject({ ask: false, pending: true, date: "2026-12-12" });
    });

    it("a placeholder of yesterday is enough to ask", () => {
      const metas = { "h|new-x-000001": { name: "2026-12-11_Journal", cwd: "~/notes", createdAt: 1 } };
      expect(view({ now: night, metas, sessionsOf: () => undefined })).toMatchObject({ ask: true, pending: false });
    });

    it("the answer decides and ends the question", () => {
      const keep = view({ now: night, sessionsOf: () => yesterdays, answer: "keep" });
      expect(keep).toMatchObject({ ask: false, pending: false, date: "2026-12-11", exists: true });
      const fresh = view({ now: night, sessionsOf: () => yesterdays, answer: "new" });
      expect(fresh).toMatchObject({ ask: false, date: "2026-12-12", name: "2026-12-12_Journal", exists: false });
    });

    it("the rules keep and new never ask", () => {
      const rule = (night: "keep" | "new") => ({ ...main, daily: { ...defaultDaily(), night } });
      const keep = view({ now: night, projects: [rule("keep")], sessionsOf: () => yesterdays });
      expect(keep).toMatchObject({ ask: false, pending: false, date: "2026-12-11" });
      const fresh = view({ now: night, projects: [rule("new")], sessionsOf: () => yesterdays });
      expect(fresh).toMatchObject({ ask: false, pending: false, date: "2026-12-12" });
    });

    it("from the switch time on it is today again (05:59 asks, 06:00 does not)", () => {
      const list = () => yesterdays;
      expect(view({ now: at(2026, 12, 12, 5, 59), sessionsOf: list }).ask).toBe(true);
      const six = view({ now: at(2026, 12, 12, 6, 0), sessionsOf: list });
      expect(six).toMatchObject({ ask: false, date: "2026-12-12" });
    });

    it("works over a year border", () => {
      const v = view({
        now: at(2027, 1, 1, 0, 30),
        sessionsOf: () => [file("/y", "2026-12-31_Journal")],
      });
      expect(v).toMatchObject({ ask: true, yesterday: "2026-12-31", today: "2027-01-01", name: "2026-12-31_Journal" });
    });
  });
});

describe("readNightAnswer", () => {
  const get = (store: Record<string, string>) => (k: string) => store[k] ?? null;
  const night = at(2026, 12, 12, 1, 0);

  it("reads the answer stored for this calendar day", () => {
    expect(readNightAnswer(night, get({ [nightKey("2026-12-12")]: "keep" }))).toBe("keep");
    expect(readNightAnswer(night, get({ [nightKey("2026-12-12")]: "new" }))).toBe("new");
  });

  it("ignores answers of another night and broken ones", () => {
    expect(readNightAnswer(night, get({ [nightKey("2026-12-11")]: "keep" }))).toBeUndefined();
    expect(readNightAnswer(night, get({ [nightKey("2026-12-12")]: "maybe" }))).toBeUndefined();
    expect(readNightAnswer(night, get({}))).toBeUndefined();
  });

  it("an answer left over from the night does not change the day view in the daytime", () => {
    const day = at(2026, 12, 12, 9, 0);
    const v = dayView(input({ now: day, answer: readNightAnswer(day, get({ [nightKey("2026-12-12")]: "keep" })) }));
    expect(v).toMatchObject({ date: "2026-12-12", ask: false });
  });
});
