// Tests for barTarget.ts: repairing ui.bar, the double-tap conflict and the effective notification.
import { describe, expect, it } from "vitest";
import type { BarCfg, Project } from "./api";
import { clampMinutes, cleanBar, cleanTarget, notifyFor, tapConflict } from "./barTarget";

const STANDARD: BarCfg = {
  standard: { mode: "last" },
  alternative: null,
  collect: { enabled: false, minutes: 10 },
  showMain: true,
  pinned: false,
  callTap: "off",
};

describe("cleanBar", () => {
  it("anything missing gives today's behaviour", () => {
    for (const v of [undefined, null, {}, "x", 5, []]) expect(cleanBar(v)).toEqual(STANDARD);
  });

  it("keeps valid settings", () => {
    const full: BarCfg = {
      standard: { mode: "day", projectId: "p1", preset: "fast" },
      alternative: { mode: "new", projectId: "p2" },
      collect: { enabled: true, minutes: 15 },
      showMain: false,
      pinned: true,
      callTap: "rightOption",
    };
    expect(cleanBar(full)).toEqual(full);
    expect(cleanBar(JSON.parse(JSON.stringify(full)))).toEqual(full);
  });

  it("repairs broken values field by field", () => {
    const r = cleanBar({
      standard: { mode: "weekly", projectId: 7, preset: "  " },
      alternative: "off",
      collect: { enabled: "yes", minutes: "abc" },
      showMain: "no",
      pinned: 1,
      callTap: "leftOption",
    });
    expect(r).toEqual({ ...STANDARD, showMain: true });
    // a half-written object keeps what is valid
    expect(cleanBar({ pinned: true, collect: { minutes: 30 } })).toEqual({
      ...STANDARD,
      pinned: true,
      collect: { enabled: false, minutes: 30 },
    });
    expect(cleanBar({ showMain: false }).showMain).toBe(false);
  });

  it("an alternative that is an object counts; null, missing or other types switch it off", () => {
    expect(cleanBar({ alternative: { mode: "new" } }).alternative).toEqual({ mode: "new" });
    expect(cleanBar({ alternative: {} }).alternative).toEqual({ mode: "last" });
    for (const alternative of [null, undefined, false, "x", []])
      expect(cleanBar({ alternative }).alternative).toBeNull();
  });

  it("is idempotent and does not touch its input", () => {
    const input = { standard: { mode: "day", projectId: " p " }, collect: { minutes: 500 } };
    const copy = JSON.stringify(input);
    const once = cleanBar(input);
    expect(cleanBar(once)).toEqual(once);
    expect(JSON.stringify(input)).toBe(copy);
  });
});

describe("cleanTarget", () => {
  it("knows four modes; an unknown one becomes last", () => {
    for (const mode of ["day", "last", "new", "pick"]) {
      expect(cleanTarget({ mode, projectId: "p" }).mode).toBe(mode);
    }
    expect(cleanTarget({ mode: "" }).mode).toBe("last");
    expect(cleanTarget({ mode: null }).mode).toBe("last");
  });

  it("day needs a project, else it cannot work and becomes last", () => {
    expect(cleanTarget({ mode: "day" })).toEqual({ mode: "last" });
    expect(cleanTarget({ mode: "day", projectId: "" })).toEqual({ mode: "last" });
    expect(cleanTarget({ mode: "new" })).toEqual({ mode: "new" });
    expect(cleanTarget({ mode: "pick" })).toEqual({ mode: "pick" });
  });

  it("trims project and preset and drops empty ones", () => {
    expect(cleanTarget({ mode: "new", projectId: " p ", preset: " fast " })).toEqual({
      mode: "new",
      projectId: "p",
      preset: "fast",
    });
    expect(cleanTarget({ mode: "new", projectId: "", preset: "" })).toEqual({ mode: "new" });
  });
});

describe("collect minutes", () => {
  it("stay within 1 … 120 and whole", () => {
    expect(clampMinutes(0)).toBe(1);
    expect(clampMinutes(-5)).toBe(1);
    expect(clampMinutes(1)).toBe(1);
    expect(clampMinutes(120)).toBe(120);
    expect(clampMinutes(121)).toBe(120);
    expect(clampMinutes(1e9)).toBe(120);
    expect(clampMinutes(7.6)).toBe(8);
    expect(clampMinutes("25")).toBe(25);
  });

  it("anything that is no number gives 10", () => {
    for (const v of [undefined, null, NaN, Infinity, "", "abc", {}, true]) expect(clampMinutes(v)).toBe(10);
    expect(cleanBar({ collect: { enabled: true, minutes: 0 } }).collect).toEqual({ enabled: true, minutes: 1 });
    expect(cleanBar({ collect: { enabled: true, minutes: 999 } }).collect.minutes).toBe(120);
  });
});

describe("tapConflict", () => {
  it("the same key conflicts", () => {
    for (const k of ["option", "rightOption", "command", "rightCommand", "control", "shift"]) {
      expect(tapConflict(k, k)).toBe(true);
    }
  });

  it("option vs rightOption and command vs rightCommand conflict, in both directions", () => {
    expect(tapConflict("option", "rightOption")).toBe(true);
    expect(tapConflict("rightOption", "option")).toBe(true);
    expect(tapConflict("command", "rightCommand")).toBe(true);
    expect(tapConflict("rightCommand", "command")).toBe(true);
  });

  it("different keys and the off state do not conflict", () => {
    expect(tapConflict("option", "command")).toBe(false);
    expect(tapConflict("rightOption", "rightCommand")).toBe(false);
    expect(tapConflict("control", "shift")).toBe(false);
    expect(tapConflict("option", "off")).toBe(false);
    expect(tapConflict("off", "off")).toBe(false);
    expect(tapConflict("off", "rightOption")).toBe(false);
    expect(tapConflict("", "")).toBe(false);
    expect(tapConflict("bogus", "bogus")).toBe(false);
  });
});

describe("notifyFor", () => {
  const main: Project = { id: "m", name: "M", hostId: "h", dir: "~/m", collapsed: false, notify: "on" };
  const sub: Project = { id: "s", name: "S", hostId: "h", dir: "~/m", collapsed: false, parentId: "m" };
  const own: Project = { ...sub, id: "o", own: ["notify"], notify: "off" };
  const ownEmpty: Project = { ...sub, id: "e", own: ["notify"] };
  const quiet: Project = { id: "q", name: "Q", hostId: "h", dir: "~/q", collapsed: false };
  const list = [main, sub, own, ownEmpty, quiet];

  it("the session's own choice wins over everything", () => {
    expect(notifyFor({ notify: "off" }, main, list, "on")).toBe("off");
    expect(notifyFor({ notify: "on" }, own, list, "off")).toBe("on");
  });

  it("then the project; a subproject inherits unless it keeps its own", () => {
    expect(notifyFor({}, main, list, "off")).toBe("on");
    expect(notifyFor(undefined, main, list, null)).toBe("on");
    expect(notifyFor({}, sub, list, "off")).toBe("on");
    expect(notifyFor({}, own, list, "on")).toBe("off");
    // keeps its own, and has none: the settings decide, the parent does not
    expect(notifyFor({}, ownEmpty, list, "off")).toBe("off");
  });

  it("then the fallback; null when nothing says anything", () => {
    expect(notifyFor({}, quiet, list, "on")).toBe("on");
    expect(notifyFor({}, quiet, list, "off")).toBe("off");
    expect(notifyFor({}, quiet, list, null)).toBeNull();
    expect(notifyFor(undefined, undefined, list, null)).toBeNull();
    expect(notifyFor(undefined, undefined, list, "on")).toBe("on");
  });

  it("ignores values that are neither on nor off", () => {
    const bad = { notify: "yes" } as unknown as { notify: "on" };
    expect(notifyFor(bad, quiet, list, "off")).toBe("off");
  });
});
