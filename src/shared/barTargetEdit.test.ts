// Tests of the "PiBar" settings section as pure logic (spec 2.3): the check of the edited draft (rule 2a – a
// refused value writes nothing: unknown mode, day without a project, a project that is gone, minutes outside
// 1 … 120) and the write step (a project without day settings gets the standard ones, an existing `daily` is
// kept, a refused value writes nothing, a failed save puts the project back and reaches the caller).
import { describe, expect, it } from "vitest";
import type { Project } from "./api";
import { DEFAULT_DAILY_PATTERN } from "./daily";
import { checkBarSettings, saveBarSettings, type BarSettingsDraft, type BarSettingsSaved } from "./barTargetEdit";

const HOST = "h1";
const DIR = "~/proj";

const project = (over: Partial<Project> = {}): Project => ({
  id: "p1",
  name: "PiBar",
  hostId: HOST,
  dir: DIR,
  collapsed: false,
  ...over,
});
const projects = [project()];

/** The section as the dialog hands it over, with the values a test cares about */
const draft = (over: Partial<BarSettingsDraft> = {}): BarSettingsDraft => ({
  standard: { mode: "last", projectId: "", preset: "" },
  alternativeOn: false,
  alternative: { mode: "last", projectId: "", preset: "" },
  collectOn: false,
  minutes: "10",
  showMain: true,
  ...over,
});

describe("checkBarSettings (rule 2a)", () => {
  it("takes a valid section as it is", () => {
    const result = checkBarSettings(draft({ standard: { mode: "day", projectId: "p1", preset: "pr1" } }), projects);
    expect(result.value).toEqual({
      standard: { mode: "day", projectId: "p1", preset: "pr1" },
      alternative: null,
      collect: { enabled: false, minutes: 10 },
      showMain: true,
    });
  });
  it("refuses minutes outside 1 … 120 while collecting is on", () => {
    for (const minutes of ["0", "121", "12.5", "abc", ""])
      expect(checkBarSettings(draft({ collectOn: true, minutes }), projects).message).toBe(
        "Collecting waits between 1 and 120 minutes",
      );
    expect(checkBarSettings(draft({ collectOn: true, minutes: "1" }), projects).value?.collect).toEqual({
      enabled: true,
      minutes: 1,
    });
  });
  it("needs a project for the day mode and refuses a project that is gone", () => {
    expect(checkBarSettings(draft({ standard: { mode: "day", projectId: "", preset: "" } }), projects).message).toBe(
      "Day sessions need a project",
    );
    expect(
      checkBarSettings(draft({ standard: { mode: "day", projectId: "gone", preset: "" } }), projects).message,
    ).toBe("The chosen project no longer exists");
    expect(
      checkBarSettings(draft({ standard: { mode: "sometimes", projectId: "", preset: "" } }), projects).message,
    ).toBe("Unknown bar target mode");
  });
  it("checks the alternative target only while it is on", () => {
    const off = draft({ alternative: { mode: "day", projectId: "", preset: "" } });
    expect(checkBarSettings(off, projects).value?.alternative).toBe(null);
    expect(checkBarSettings({ ...off, alternativeOn: true }, projects).message).toBe("Day sessions need a project");
  });
});

describe("saveBarSettings (async: rule 2a, rollback, error propagation)", () => {
  it("adds the standard day settings to a project that has none and keeps an existing one", async () => {
    const bare = project({ id: "p1" });
    const kept = project({ id: "p3", daily: { pattern: "Tag YYYY", switchAt: "04:30", night: "new" } });
    const list = [bare, kept];
    let writes = 0;
    const res: BarSettingsSaved = await saveBarSettings(
      draft({ standard: { mode: "day", projectId: "p1", preset: "" } }),
      list,
      async () => void writes++,
    );
    expect(writes).toBe(1);
    expect(bare.daily).toEqual({ pattern: DEFAULT_DAILY_PATTERN, switchAt: "06:00", night: "ask" });
    expect(kept.daily).toEqual({ pattern: "Tag YYYY", switchAt: "04:30", night: "new" });
    expect(res.bar).toMatchObject({ standard: { mode: "day", projectId: "p1" } });
  });
  it("writes nothing when a value is refused: the project stays as it was", async () => {
    const bare = project({ id: "p1" });
    let writes = 0;
    await expect(
      saveBarSettings(draft({ collectOn: true, minutes: "0" }), [bare], async () => void writes++),
    ).rejects.toThrow("Collecting waits between 1 and 120 minutes");
    expect(writes).toBe(0);
    expect(bare.daily).toBeUndefined();
  });
  // rule 2a (wiring): save receives the checked bar value **before** the write – the caller puts that candidate
  // into the state it persists (src/main/barTargetSettings.ts), so the save can never carry a stale stand
  it("hands the checked bar value to save, so the persisted payload is exactly it (change → save → reload)", async () => {
    const bare = project({ id: "p1" });
    /** the fake disk: what the caller's save writes, as a reload of the settings would read it back */
    const disk: { value?: { bar: { standard: { mode: string; projectId: string } }; projects: Project[] } } = {};
    const res = await saveBarSettings(
      draft({ standard: { mode: "day", projectId: "p1", preset: "" } }),
      [bare],
      async (bar) => {
        disk.value = JSON.parse(JSON.stringify({ bar, projects: [bare] }));
      },
    );
    expect(disk.value).toBeDefined();
    expect(disk.value?.bar).toEqual(res.bar); // the save carries exactly the checked value, never a stale stand
    expect(disk.value?.bar.standard.mode).toBe("day");
    expect(disk.value?.projects[0].daily).toBeDefined(); // the day settings went with it
  });

  it("gives a target in mode 'new' no day settings: only the 'day' mode lives from them", async () => {
    const bare = project({ id: "p1" });
    await saveBarSettings(draft({ standard: { mode: "new", projectId: "p1", preset: "" } }), [bare], async () => {});
    expect(bare.daily).toBeUndefined();
  });

  it("puts a project back when the save fails and lets the caller see the error", async () => {
    const bare = project({ id: "p1" });
    const kept = project({ id: "p3", daily: { pattern: "Tag YYYY", switchAt: "04:30", night: "new" } });
    await expect(
      saveBarSettings(
        draft({
          alternativeOn: true,
          alternative: { mode: "day", projectId: "p3", preset: "" },
          standard: { mode: "day", projectId: "p1", preset: "" },
        }),
        [bare, kept],
        async () => {
          throw new Error("disk full");
        },
      ),
    ).rejects.toThrow("disk full");
    expect(bare.daily).toBeUndefined();
    expect(kept.daily).toEqual({ pattern: "Tag YYYY", switchAt: "04:30", night: "new" });
  });
});
