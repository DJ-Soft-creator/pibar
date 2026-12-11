// Tests for barTarget.ts: cleaning ui.bar (defaults, repairs, minutes 1…120), the double-tap conflict and the
// notification value per session and project.
import { describe, expect, it } from "vitest";
import type { BarCfg, BarTarget, Project, SessionMeta } from "./api";
import { cleanBar, cleanBarTarget, notifyFor, tapConflict } from "./barTarget";

const proj = (id: string, over: Partial<Project> = {}): Project => ({
  id,
  name: id,
  hostId: "h",
  dir: "~/p",
  collapsed: false,
  ...over,
});

describe("cleanBar", () => {
  it("missing settings give the defaults", () => {
    expect(cleanBar(undefined)).toEqual({
      standard: { mode: "last", projectId: undefined, preset: undefined },
      alternative: null,
      collect: { enabled: false, minutes: 10 },
      showMain: true,
      pinned: false,
      callTap: "off",
    });
  });
  it("keeps usable values", () => {
    const bar: BarCfg = {
      standard: { mode: "day", projectId: "p1", preset: "fast" },
      alternative: { mode: "new" },
      collect: { enabled: true, minutes: 45 },
      showMain: false,
      pinned: true,
      callTap: "rightOption",
    };
    expect(cleanBar(bar)).toEqual(bar);
  });
  it("repairs broken targets, modes and keys", () => {
    const broken = {
      standard: { mode: "nope" },
      alternative: { mode: 42 },
      collect: { enabled: "yes", minutes: "soon" },
      showMain: "off",
      pinned: 1,
      callTap: "fn",
    } as unknown as BarCfg;
    const c = cleanBar(broken);
    expect(c.standard.mode).toBe("last");
    // the alternative object stays but its broken mode is repaired to "last"
    expect(c.alternative).toEqual({ mode: "last", projectId: undefined, preset: undefined });
    expect(c.collect).toEqual({ enabled: false, minutes: 10 });
    expect(c.showMain).toBe(true); // only false switches it off
    expect(c.pinned).toBe(false);
    expect(c.callTap).toBe("off");
  });
  it("minutes stay inside 1…120", () => {
    expect(
      cleanBar({ standard: { mode: "last" }, collect: { enabled: true, minutes: 0 } } as BarCfg).collect.minutes,
    ).toBe(1);
    expect(
      cleanBar({ standard: { mode: "last" }, collect: { enabled: true, minutes: 500 } } as BarCfg).collect.minutes,
    ).toBe(120);
    expect(
      cleanBar({ standard: { mode: "last" }, collect: { enabled: true, minutes: NaN } } as BarCfg).collect.minutes,
    ).toBe(10);
    expect(
      cleanBar({ standard: { mode: "last" }, collect: { enabled: true, minutes: 7.4 } } as BarCfg).collect.minutes,
    ).toBe(7);
  });
});

describe("cleanBarTarget", () => {
  it("drops empty texts and unknown modes", () => {
    expect(cleanBarTarget({ mode: "day", projectId: "  ", preset: "" })).toEqual({
      mode: "day",
      projectId: undefined,
      preset: undefined,
    });
    expect(cleanBarTarget({ mode: "broken" as BarTarget["mode"] })).toEqual({
      mode: "last",
      projectId: undefined,
      preset: undefined,
    });
    expect(cleanBarTarget(null)).toBeUndefined();
  });
});

describe("tapConflict", () => {
  it("the same key conflicts", () => {
    expect(tapConflict("option", "option")).toBe(true);
    expect(tapConflict("shift", "shift")).toBe(true);
    expect(tapConflict("control", "control")).toBe(true);
  });
  it("left and right of the same key conflict", () => {
    expect(tapConflict("rightOption", "option")).toBe(true);
    expect(tapConflict("option", "rightOption")).toBe(true);
    expect(tapConflict("command", "rightCommand")).toBe(true);
  });
  it("different keys and off never conflict", () => {
    expect(tapConflict("option", "command")).toBe(false);
    expect(tapConflict("option", "control")).toBe(false);
    expect(tapConflict("off", "option")).toBe(false);
    expect(tapConflict("option", "off")).toBe(false);
    expect(tapConflict("off", "off")).toBe(false);
    expect(tapConflict(undefined, "option")).toBe(false);
  });
});

describe("notifyFor", () => {
  const main = proj("m");
  const sub = proj("s", { parentId: "m" });
  const own = proj("o", { parentId: "m", own: ["notify"], notify: "on" });
  const projects = [main, sub, own];
  const meta = (over: Partial<SessionMeta> = {}): SessionMeta => ({ name: "X", ...over });

  it("the session's own choice wins", () => {
    expect(notifyFor(meta({ notify: "off" }), main, projects, "on")).toBe("off");
    expect(notifyFor(meta({ notify: "on" }), main, projects, null)).toBe("on");
  });
  it("else the project's, subprojects inherit it", () => {
    expect(notifyFor(meta(), proj("m2", { notify: "on" }), projects, null)).toBe("on");
    const list = [proj("m", { notify: "off" }), sub, own];
    expect(notifyFor(meta(), sub, list, null)).toBe("off");
    expect(notifyFor(meta(), own, list, null)).toBe("on"); // keeps its own
  });
  it("else the fallback; no choice anywhere gives null", () => {
    expect(notifyFor(meta(), proj("m2"), projects, "on")).toBe("on");
    expect(notifyFor(meta(), undefined, projects, null)).toBeNull();
    expect(notifyFor(meta(), proj("m2"), projects, null)).toBeNull();
  });
});
