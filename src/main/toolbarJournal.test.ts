// The journal day of the toolbar 📓 button (src/main/toolbarJournal.ts journalDay): the pure night-rule decision
// without DOM and without Tauri. The stored-answer read counts as "no answer" in the test environment (there is no
// localStorage), so these tests pin the silent defaults the module documents in its head.
import { describe, expect, it } from "vitest";
import type { DailyCfg } from "../shared/api";
import { journalDay } from "./toolbarJournal";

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
