// Tests of the quick bar settings (spec 2.1/2.3 of JOURNAL_BAR_TASKS.md): cleaning ui.bar (defaults of 2.0.0, broken
// values repaired, minutes 1 … 120), the double-tap conflict between bar and call, and the notification setting of a
// session (its own → its project, inherited → fallback; "daily" is not inherited).
import { describe, expect, it } from "vitest";
import type { BarCfg, Project, SessionMeta } from "./api";
import {
  DEFAULT_COLLECT_MINUTES,
  MAX_COLLECT_MINUTES,
  MIN_COLLECT_MINUTES,
  cleanBar,
  cleanTarget,
  collectMinutes,
  defaultBar,
  notifyFor,
  notifySetting,
  tapConflict,
  tapKey,
} from "./barTarget";

describe("defaultBar", () => {
  it("is the behaviour of 2.0.0", () => {
    expect(defaultBar()).toEqual({
      standard: { mode: "last" },
      alternative: null,
      collect: { enabled: false, minutes: DEFAULT_COLLECT_MINUTES },
      showMain: true,
      pinned: false,
      callTap: "off",
    });
  });
  it("is what cleanBar gives for a settings file without ui.bar", () => {
    expect(cleanBar(undefined)).toEqual(defaultBar());
    expect(cleanBar({})).toEqual(defaultBar());
    expect(cleanBar("nonsense")).toEqual(defaultBar());
  });
});

describe("cleanBar", () => {
  it("keeps what is set", () => {
    const raw = {
      standard: { mode: "day", projectId: "p1", preset: "fast" },
      alternative: { mode: "new" },
      collect: { enabled: true, minutes: 45 },
      showMain: false,
      pinned: true,
      callTap: "rightOption",
    };
    expect(cleanBar(raw)).toEqual({ ...raw, alternative: { mode: "new", projectId: undefined, preset: undefined } });
  });
  it("repairs values that are broken", () => {
    const clean = cleanBar({
      standard: { mode: "somewhere" },
      alternative: "on",
      collect: { enabled: "yes", minutes: 0 },
      showMain: "no",
      pinned: 1,
      callTap: "banana",
    });
    expect(clean.standard.mode).toBe("last");
    expect(clean.alternative).toBeNull();
    expect(clean.collect).toEqual({ enabled: false, minutes: MIN_COLLECT_MINUTES });
    expect(clean.showMain).toBe(true);
    expect(clean.pinned).toBe(false);
    expect(clean.callTap).toBe("off");
  });
  it("clamps the minutes of the collector into 1 … 120", () => {
    expect(collectMinutes(0)).toBe(MIN_COLLECT_MINUTES);
    expect(collectMinutes(-5)).toBe(MIN_COLLECT_MINUTES);
    expect(collectMinutes(1e6)).toBe(MAX_COLLECT_MINUTES);
    expect(collectMinutes(7.4)).toBe(7);
    expect(collectMinutes("10")).toBe(DEFAULT_COLLECT_MINUTES);
    expect(collectMinutes(null)).toBe(DEFAULT_COLLECT_MINUTES);
    expect(cleanBar({ collect: { minutes: 500 } }).collect.minutes).toBe(MAX_COLLECT_MINUTES);
    expect(cleanBar({ collect: { minutes: -3 } }).collect.minutes).toBe(MIN_COLLECT_MINUTES);
  });
  it("keeps fields it does not know and never changes the object it was given", () => {
    const raw = { standard: { mode: "pick" }, later: { a: 1 } } as unknown as BarCfg & { later: unknown };
    const clean = cleanBar(raw) as BarCfg & { later: unknown };
    expect(clean.later).toEqual({ a: 1 });
    expect((raw as BarCfg).standard.mode).toBe("pick");
    expect(clean).not.toBe(raw);
    expect(clean.standard).not.toBe(raw.standard);
  });
  it("cleans one target", () => {
    expect(cleanTarget({ mode: "day", projectId: " p1 " })).toEqual({ mode: "day", projectId: "p1" });
    expect(cleanTarget({ mode: "pick", projectId: "  " })).toEqual({ mode: "pick", projectId: undefined });
    expect(cleanTarget(null)).toEqual({ mode: "last", projectId: undefined, preset: undefined });
  });
});

describe("tapConflict", () => {
  it("sees the same key twice, also under the other hand", () => {
    expect(tapConflict("rightOption", "rightOption")).toBe(true);
    expect(tapConflict("option", "rightOption")).toBe(true);
    expect(tapConflict("command", "rightCommand")).toBe(true);
    expect(tapConflict("control", "control")).toBe(true);
  });
  it("lets different keys and nothing at all side by side", () => {
    expect(tapConflict("option", "control")).toBe(false);
    expect(tapConflict("option", "command")).toBe(false);
    expect(tapConflict("off", "option")).toBe(false);
    expect(tapConflict("option", "off")).toBe(false);
    expect(tapConflict(undefined, undefined)).toBe(false);
    expect(tapConflict("", "option")).toBe(false);
    // a name doubletap.rs does not know counts as "off" there and cannot conflict here
    expect(tapKey("banana")).toBe("off");
    expect(tapConflict("banana", "option")).toBe(false);
  });
});

const main: Project = { id: "p1", name: "PiBar", hostId: "h", dir: "~/work/pibar", collapsed: false };
const child: Project = { id: "p2", name: "Webapp", hostId: "h", dir: "~/work/pibar", collapsed: false, parentId: "p1" };
const grandchild: Project = {
  id: "p3",
  name: "Login",
  hostId: "h",
  dir: "~/work/pibar",
  collapsed: false,
  parentId: "p2",
};

describe("notifyFor", () => {
  const list = [main, child, grandchild];

  it("takes the session's own setting first", () => {
    expect(notifyFor({ notify: "off" }, main, list, "on")).toBe("off");
    expect(notifyFor({ notify: "on" }, { ...main, notify: "off" }, list, null)).toBe("on");
  });
  it("falls back to the project and to its parents (a subproject inherits)", () => {
    expect(notifyFor(undefined, { ...main, notify: "on" }, list)).toBe("on");
    expect(notifyFor(undefined, child, [{ ...main, notify: "on" }, child])).toBe("on");
    expect(notifyFor(undefined, grandchild, [{ ...main, notify: "on" }, child])).toBe("on");
    // a subproject that keeps its own does not inherit
    const own = { ...child, own: ["notify"] };
    expect(notifyFor(undefined, own, [{ ...main, notify: "on" }, own])).toBeNull();
    expect(notifyFor(undefined, own, [{ ...main, notify: "on" }, own], "off")).toBe("off");
  });
  it("says null when nothing is set: today's rule then applies", () => {
    expect(notifyFor(undefined, main, list)).toBeNull();
    expect(notifyFor(undefined, undefined, list, "on")).toBe("on");
  });
  it("ignores a stored value that is not on or off", () => {
    // a value that is not "on"/"off" counts as not set (an older or hand-edited settings file)
    expect(notifyFor({ notify: "yes" } as unknown as SessionMeta, { ...main, notify: "on" }, list)).toBe("on");
    expect(notifySetting("off")).toBe("off");
    expect(notifySetting("ON")).toBeUndefined();
    expect(notifySetting(undefined)).toBeUndefined();
  });
  it("does not let the journal settings of a project reach its subprojects", () => {
    const journal = { ...main, daily: { pattern: "J DD.MM", switchAt: "05:00", night: "keep" as const } };
    const resolved = [journal, child];
    expect(notifyFor(undefined, child, resolved)).toBeNull();
    // resolveProject keeps the subproject's own daily and never copies the main project's
    expect(child.daily).toBeUndefined();
    expect(journal.daily?.pattern).toBe("J DD.MM");
  });
});
