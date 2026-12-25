// The pure decisions of the toolbar 📓 button (src/main/toolbarJournal.ts): the silent night rule (journalDay),
// the dated button title (journalButtonTitle), which project gives the title (journalTitleProject) and the
// in-flight guard (journalOpenAllowed) – without DOM and without Tauri. The stored-answer read counts as
// "no answer" in the test environment (there is no localStorage), so these tests pin the silent defaults the
// module documents in its head.
import { describe, expect, it } from "vitest";
import type { DailyCfg, Project } from "../shared/api";
import { journalButtonTitle, journalDay, journalOpenAllowed, journalTitleProject } from "./toolbarJournal";

const cfg = (over: Partial<DailyCfg> = {}): DailyCfg => ({
  pattern: "YYYY-MM-DD_Journal",
  switchAt: "06:00",
  night: "ask",
  ...over,
});

/** 23:00 on the 11th: after the switch time, always "today" */
const lateNight = new Date(2026, 1, 11, 23, 0);
/** 02:00 on the 12th: before the switch time, the night rule decides */
const earlyMorning = new Date(2026, 1, 12, 2, 0);
const day = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

describe("journalDay (the toolbar's silent night rule)", () => {
  it("takes today from the switch time on", () => {
    expect(day(journalDay(lateNight, cfg()))).toBe("2026-02-11");
  });

  it("keeps yesterday before the switch time when the rule says keep", () => {
    expect(day(journalDay(earlyMorning, cfg({ night: "keep" })))).toBe("2026-02-11");
  });

  it("takes today before the switch time when the rule says new", () => {
    expect(day(journalDay(earlyMorning, cfg({ night: "new" })))).toBe("2026-02-12");
  });

  it("suggests yesterday silently when the rule asks and nothing is stored (no dialog, nothing stored)", () => {
    // dailyDate suggests the previous day for "ask"; the toolbar uses the suggestion instead of asking
    expect(day(journalDay(earlyMorning, cfg({ night: "ask" })))).toBe("2026-02-11");
  });

  it("takes today at night when yesterday's day session does not exist", () => {
    expect(day(journalDay(earlyMorning, cfg({ night: "ask" }), false))).toBe("2026-02-12");
  });
});

describe('journalButtonTitle (the 📓 button shows the resolved day, not "today")', () => {
  it("combines the Journal label with the local YYYY-MM-DD date", () => {
    expect(journalButtonTitle(new Date(2026, 11, 25, 23, 0))).toBe("Journal · 2026-12-25");
  });

  it("zero-pads single-digit months and days", () => {
    expect(journalButtonTitle(new Date(2026, 0, 5, 9, 0))).toBe("Journal · 2026-01-05");
    expect(journalButtonTitle(new Date(2026, 9, 9, 9, 0))).toBe("Journal · 2026-10-09");
  });
});

const proj = (over: Partial<Project> = {}): Project => ({
  id: "p1",
  name: "P1",
  hostId: "h1",
  dir: "~/p1",
  collapsed: false,
  ...over,
});

const daily = (over: Partial<Project> = {}): Project =>
  proj({ daily: { pattern: "YYYY-MM-DD_Journal", switchAt: "06:00", night: "ask" }, ...over });

describe("journalTitleProject (which project gives the button its dated title)", () => {
  it("lets an explicitly picked project win over the default", () => {
    const def = daily({ id: "def", journalDefault: true });
    const picked = daily({ id: "picked" });
    expect(journalTitleProject([def, picked], picked)).toBe(picked);
  });

  it("takes the default journal project when several day projects exist", () => {
    const def = daily({ id: "def", journalDefault: true });
    expect(journalTitleProject([daily({ id: "other" }), def])).toBe(def);
  });

  it("takes the only day project when there is no default", () => {
    const only = daily({ id: "only" });
    expect(journalTitleProject([proj({ id: "plain" }), only])).toBe(only);
  });

  it("returns null for several day projects without a default, so the static title stays", () => {
    expect(journalTitleProject([daily({ id: "a" }), daily({ id: "b" })])).toBeNull();
  });

  it("returns null when no project has day sessions", () => {
    expect(journalTitleProject([proj({ id: "plain" })])).toBeNull();
    expect(journalTitleProject([])).toBeNull();
  });
});

describe("journalOpenAllowed (one 📓 open at a time)", () => {
  it("allows a click when nothing is in flight and ignores one while the first runs", () => {
    expect(journalOpenAllowed(false)).toBe(true);
    expect(journalOpenAllowed(true)).toBe(false);
  });
});
