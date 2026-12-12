// Settings of the quick window (the "bar", ui.bar): repair them from anything, the double-tap conflict check and the
// effective notification of a session (session → project → settings). Pure logic for desktop and webapp, tested in
// barTarget.test.ts.
import type { BarCfg, BarTarget, CollectCfg, Project, SessionMeta } from "./api";
import { resolveProject } from "./subprojects";

export type BarMode = BarTarget["mode"];
export type Notify = "on" | "off";

export const BAR_MODES: BarMode[] = ["day", "last", "new", "pick"];

/** Names of the double-tap keys (TapKey::parse in src-tauri/src/doubletap.rs); "off" = no double tap */
export const TAP_KEYS = ["off", "option", "rightOption", "command", "rightCommand", "control", "shift"];

export const MIN_COLLECT_MINUTES = 1;
export const MAX_COLLECT_MINUTES = 120;
export const DEFAULT_COLLECT_MINUTES = 10;

/** A number of minutes within 1 … 120, whole; anything that is no number gives the default (10) */
export function clampMinutes(v: unknown): number {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN;
  if (!Number.isFinite(n)) return DEFAULT_COLLECT_MINUTES;
  return Math.min(MAX_COLLECT_MINUTES, Math.max(MIN_COLLECT_MINUTES, Math.round(n)));
}

const obj = (v: unknown): Record<string, unknown> =>
  typeof v === "object" && v !== null ? (v as Record<string, unknown>) : {};

/** A non-empty trimmed string, else undefined */
function text(v: unknown): string | undefined {
  return typeof v === "string" && v.trim() ? v.trim() : undefined;
}

/**
 * One target repaired: an unknown mode becomes "last" (today's behaviour), and so does "day" without a project (it
 * cannot work); an empty project or preset is dropped.
 */
export function cleanTarget(v: unknown): BarTarget {
  const o = obj(v);
  const projectId = text(o.projectId);
  const preset = text(o.preset);
  let mode: BarMode = BAR_MODES.includes(o.mode as BarMode) ? (o.mode as BarMode) : "last";
  if (mode === "day" && !projectId) mode = "last";
  return { mode, ...(projectId ? { projectId } : {}), ...(preset ? { preset } : {}) };
}

/** Collect settings repaired: off and 10 minutes by default, minutes within 1 … 120 */
export function cleanCollect(v: unknown): CollectCfg {
  const o = obj(v);
  return { enabled: o.enabled === true, minutes: clampMinutes(o.minutes) };
}

/**
 * ui.bar from anything (missing, half written, hand edited): every field has a valid value. The defaults are today's
 * behaviour: standard target "last", no alternative, no collecting, main window shown after sending, not pinned, no
 * call shortcut. An alternative that is not an object means "off" (null).
 */
export function cleanBar(v: unknown): BarCfg {
  const o = obj(v);
  const alt = o.alternative;
  return {
    standard: cleanTarget(o.standard),
    alternative: typeof alt === "object" && alt !== null && !Array.isArray(alt) ? cleanTarget(alt) : null,
    collect: cleanCollect(o.collect),
    showMain: o.showMain !== false,
    pinned: o.pinned === true,
    callTap: typeof o.callTap === "string" && TAP_KEYS.includes(o.callTap) ? o.callTap : "off",
  };
}

/** Which physical key(s) a tap name listens to ("option" = both sides, "rightOption" = the right one only) */
function tapKeys(name: string): string[] {
  switch (name) {
    case "option":
      return ["optionLeft", "optionRight"];
    case "rightOption":
      return ["optionRight"];
    case "command":
      return ["commandLeft", "commandRight"];
    case "rightCommand":
      return ["commandRight"];
    case "control":
      return ["controlLeft", "controlRight"];
    case "shift":
      return ["shiftLeft", "shiftRight"];
    default:
      return []; // "off" and unknown names listen to nothing
  }
}

/**
 * Do the double tap of the bar (ui.doubleTap) and the one of the call (ui.bar.callTap) use the same key? Also when one
 * is "option" and the other "rightOption" (the right key would trigger both), same for "command". "off" never
 * conflicts.
 */
export function tapConflict(barTap: string, callTap: string): boolean {
  const a = tapKeys(barTap);
  return tapKeys(callTap).some((k) => a.includes(k));
}

const asNotify = (v: unknown): Notify | undefined => (v === "on" || v === "off" ? v : undefined);

/**
 * Is the notification of a session on? The session's own choice (SessionMeta.notify) wins, then its project (a
 * subproject inherits it, see PROJECT_SETTINGS), then `fallback` (the settings, null = nothing decides yet). null when
 * no layer says anything.
 */
export function notifyFor(
  meta: Pick<SessionMeta, "notify"> | undefined,
  project: Project | undefined,
  projects: Project[],
  fallback: Notify | null,
): Notify | null {
  return asNotify(meta?.notify) ?? asNotify(project ? resolveProject(projects, project).notify : undefined) ?? fallback;
}
