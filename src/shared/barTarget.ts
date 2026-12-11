// Settings of the quick bar, pure logic: cleaning ui.bar (defaults, broken values, spec 2.1), the double-tap
// conflict with ui.doubleTap (spec 2.5) and the notification value of a session (session meta → project → default,
// spec 2.7); tested in barTarget.test.ts.

import type { BarCfg, BarTarget, Project, SessionMeta } from "./api";
import { resolveProject } from "./subprojects";

/** The double-tap keys of doubletap.rs (TapKey::parse); anything else counts as "off" */
export const TAP_KEYS = ["off", "option", "rightOption", "command", "rightCommand", "control", "shift"];

const BAR_MODES = ["day", "last", "new", "pick"];

/** Clean one bar target: unknown mode → "last", broken texts dropped */
export function cleanBarTarget(t: BarTarget | undefined | null): BarTarget | undefined {
  if (!t || typeof t !== "object") return undefined;
  const mode = BAR_MODES.includes(t.mode) ? t.mode : "last";
  const projectId = typeof t.projectId === "string" && t.projectId.trim() ? t.projectId : undefined;
  const preset = typeof t.preset === "string" && t.preset.trim() ? t.preset : undefined;
  return { mode, projectId, preset };
}

/**
 * ui.bar with every field usable: missing or broken values fall back to the defaults (standard { mode: "last" },
 * alternative off, collect off with 10 minutes – minutes stay inside 1…120, showMain on, pinned off, callTap "off").
 */
export function cleanBar(bar: BarCfg | undefined | null): BarCfg {
  const standard = cleanBarTarget(bar?.standard) ?? { mode: "last" };
  const alternative = cleanBarTarget(bar?.alternative) ?? null;
  const m = bar?.collect?.minutes;
  const minutes = typeof m === "number" && Number.isFinite(m) ? Math.min(120, Math.max(1, Math.round(m))) : 10;
  const callTap = typeof bar?.callTap === "string" && TAP_KEYS.includes(bar.callTap) ? bar.callTap : "off";
  return {
    standard,
    alternative,
    collect: { enabled: bar?.collect?.enabled === true, minutes },
    showMain: bar?.showMain !== false,
    pinned: bar?.pinned === true,
    callTap,
  };
}

/** The keys that mean the same physical key on the left and the right side */
const TWIN_TAPS: Record<string, string[]> = {
  option: ["option", "rightOption"],
  rightOption: ["option", "rightOption"],
  command: ["command", "rightCommand"],
  rightCommand: ["command", "rightCommand"],
};

/**
 * Do the bar's call tap (ui.bar.callTap) and the quick launcher's double tap (ui.doubleTap) mean the same key?
 * "off" never conflicts; "option" vs. "rightOption" and "command" vs. "rightCommand" count as the same key.
 */
export function tapConflict(barTap: string | undefined, callTap: string | undefined): boolean {
  const a = (barTap ?? "").trim();
  const b = (callTap ?? "").trim();
  if (!a || !b || a === "off" || b === "off") return false;
  const twins = (k: string) => TWIN_TAPS[k] ?? [k];
  return twins(a).includes(b);
}

/**
 * The notification value that works for a session (spec 2.7): its own SessionMeta.notify, else the project's
 * (subprojects inherit it), else the fallback. null = no choice made anywhere → the default behaviour.
 */
export function notifyFor(
  meta: SessionMeta | undefined,
  project: Project | undefined,
  projects: Project[],
  fallback: "on" | "off" | null,
): "on" | "off" | null {
  if (meta?.notify === "on" || meta?.notify === "off") return meta.notify;
  if (project) {
    const notify = resolveProject(projects, project).notify;
    if (notify === "on" || notify === "off") return notify;
  }
  return fallback;
}
