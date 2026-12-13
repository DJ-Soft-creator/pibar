// The quick bar's settings and what they resolve to: cleaning `ui.bar` (defaults, broken values repaired, the
// collector's minutes clamped), the double-tap conflict between the bar and the call, and the notification setting
// that counts for a session (its own → its project → the caller's fallback). Pure logic, tested in barTarget.test.ts.
//
// Nothing here writes: `cleanBar` returns a new object and keeps the fields it does not know, so a save can only
// ever add usable values and never drop the rest of a settings file.

import type { BarCfg, BarTarget, NotifySetting, Project, SessionMeta } from "./api";
import { resolveProject } from "./subprojects";

/** Mode a target falls back to when the stored one is not one of the four (the behaviour of 2.0.0) */
export const DEFAULT_BAR_MODE: BarTarget["mode"] = "last";
/** The four values of `BarTarget.mode` */
export const BAR_MODES: BarTarget["mode"][] = ["day", "last", "new", "pick"];
/** Collecting is off by default and waits 10 minutes of quiet; the wait can be set between 1 and 120 minutes */
export const DEFAULT_COLLECT_MINUTES = 10;
export const MIN_COLLECT_MINUTES = 1;
export const MAX_COLLECT_MINUTES = 120;
/** Double tap that starts a call: nothing is bound */
export const NO_TAP = "off";
/** Names of doubletap.rs (`TapKey::parse`); anything else counts as "off" there too */
export const TAP_KEYS = ["off", "option", "rightOption", "command", "rightCommand", "control", "shift"];

/** An object with string keys; anything else (null, an array, a number) counts as empty */
function record(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

/** Trimmed text; anything else is "" */
function text(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

/** Minutes to wait, whole and inside MIN_COLLECT_MINUTES … MAX_COLLECT_MINUTES; unusable = the default */
export function collectMinutes(v: unknown): number {
  if (typeof v !== "number" || !Number.isFinite(v)) return DEFAULT_COLLECT_MINUTES;
  return Math.min(MAX_COLLECT_MINUTES, Math.max(MIN_COLLECT_MINUTES, Math.round(v)));
}

/** The bar without any setting: the behaviour of 2.0.0 ("last", no alternative, no collecting, main window shown) */
export function defaultBar(): BarCfg {
  return {
    standard: { mode: DEFAULT_BAR_MODE },
    alternative: null,
    collect: { enabled: false, minutes: DEFAULT_COLLECT_MINUTES },
    showMain: true,
    pinned: false,
    callTap: NO_TAP,
  };
}

/**
 * One target with usable values: a mode that is not one of the BAR_MODES becomes DEFAULT_BAR_MODE, empty ids stay
 * unset, and every other field of the object is kept. Returns a new object.
 */
export function cleanTarget(raw: unknown): BarTarget {
  const src = record(raw);
  const mode = BAR_MODES.includes(src.mode as BarTarget["mode"]) ? (src.mode as BarTarget["mode"]) : DEFAULT_BAR_MODE;
  const projectId = text(src.projectId);
  return { ...src, mode, projectId: projectId || undefined, preset: text(src.preset) || undefined };
}

/** Stored tap name; unknown or empty becomes NO_TAP */
export function tapKey(v: unknown): string {
  const t = text(v);
  return TAP_KEYS.includes(t) ? t : NO_TAP;
}

/**
 * Do two double-tap bindings mean the same key? "option" and "rightOption" (and "command"/"rightCommand") count as
 * the same: a modifier key fires under either hand, so the settings must not offer the pair twice. NO_TAP never
 * conflicts – nothing is bound then – and a name that is not a TAP_KEY counts as NO_TAP.
 */
export function tapConflict(a: unknown, b: unknown): boolean {
  const same = (t: string) => t.replace(/^right/, "").toLowerCase();
  const x = tapKey(a);
  const y = tapKey(b);
  return x !== NO_TAP && y !== NO_TAP && same(x) === same(y);
}

/** Stored notification value; anything else is "not set" */
export function notifySetting(v: unknown): NotifySetting | undefined {
  return v === "on" || v === "off" ? v : undefined;
}

/**
 * The notification setting that counts for a session (spec 2.7): its own `notify`, else the project's – a
 * subproject inherits it unless it keeps its own (PROJECT_SETTINGS) – else `fallback`. `null` means nothing is set
 * and today's rule applies (ui.notifyDone on the desktop, "was open on the phone" in the webapp).
 */
export function notifyFor(
  meta: Pick<SessionMeta, "notify"> | undefined,
  project: Project | undefined,
  projects: Project[] | undefined,
  fallback: NotifySetting | null = null,
): NotifySetting | null {
  const own = notifySetting(meta?.notify);
  if (own) return own;
  const chain = project ? resolveProject(projects ?? [], project) : undefined;
  return notifySetting(chain?.notify) ?? fallback;
}

/**
 * The bar settings with every value usable: what is missing takes the default of defaultBar(), a broken value is
 * repaired (an unknown mode, minutes outside 1 … 120, a tap name that doubletap.rs does not know) and the fields
 * this version does not know are kept. An alternative that is no object counts as off: a broken setting must not
 * bring a switch into the bar. Returns a new object; `raw` itself is never changed.
 */
export function cleanBar(raw: unknown): BarCfg {
  const src = record(raw);
  const base = defaultBar();
  const collect = record(src.collect);
  const isObject = (v: unknown) => !!v && typeof v === "object" && !Array.isArray(v);
  return {
    ...src,
    standard: isObject(src.standard) ? cleanTarget(src.standard) : base.standard,
    alternative: isObject(src.alternative) ? cleanTarget(src.alternative) : null,
    collect: { enabled: collect.enabled === true, minutes: collectMinutes(collect.minutes) },
    showMain: typeof src.showMain === "boolean" ? src.showMain : base.showMain,
    pinned: src.pinned === true,
    callTap: tapKey(src.callTap),
  };
}
