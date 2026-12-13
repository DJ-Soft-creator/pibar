// The journal day: which date a message belongs to (switch time and night rule), the name of a day session, the
// night answer stored for one night, and the day session that answers to a name. Pure logic without DOM or Tauri,
// used by the desktop and the webapp alike so both open the same session; tested in daily.test.ts.
//
// Conflicts are reported, never hidden: findDailySession returns null only when really no session matches, throws
// when it cannot work with its input, and marks `ambiguous` when several sessions answer to the name. The caller
// decides (open tabs and placeholders first, then the newest) and serialises the find-or-create flow itself – this
// module never creates, deletes or writes anything.

import type { DailyCfg, Project, SessionInfo, SessionMeta } from "./api";
import { inFolder } from "./format";
import { isPendingKey } from "./pendingSessions";
import { mainOf } from "./subprojects";

/** Name of a day session when the project has no usable pattern of its own */
export const DEFAULT_DAILY_PATTERN = "YYYY-MM-DD_Journal";
/** Local time the journal day changes: 00:00 … switchAt still belongs to the previous day */
export const DEFAULT_SWITCH_AT = "06:00";
/** Night rule of a project whose value is missing or broken */
export const DEFAULT_NIGHT: DailyCfg["night"] = "ask";
/** The four values of `DailyCfg.night` */
export const NIGHT_RULES: DailyCfg["night"][] = ["ask", "keep", "new"];

const pad = (n: number) => String(n).padStart(2, "0");

/** An object with string keys; anything else (null, an array, a number) counts as empty */
function record(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

/** Local midnight of `d` as a new Date (the caller's date is never changed) */
function midnight(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

/** `d` moved by `delta` days; the Date arithmetic rolls over months and years by itself */
function addDays(d: Date, delta: number): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + delta);
}

/** Minutes since local midnight */
function minutesOfDay(d: Date): number {
  return d.getHours() * 60 + d.getMinutes();
}

/** A date this module can work with; a broken one is an error, not an empty result */
function validDate(d: Date, what: string): Date {
  if (!(d instanceof Date) || !Number.isFinite(d.getTime())) throw new Error(`${what}: not a valid date`);
  return d;
}

/** Clean pattern text: not a string or empty becomes the default (the rest of a value is never touched) */
export function cleanPattern(pattern: unknown): string {
  const p = typeof pattern === "string" ? pattern.trim() : "";
  return p || DEFAULT_DAILY_PATTERN;
}

/** Minutes since midnight of an "HH:MM" text; NaN when it is no time (also 24:00, 12:75, "6") */
export function switchMinutes(value: unknown): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(typeof value === "string" ? value.trim() : "");
  if (!m) return Number.NaN;
  const h = Number(m[1]);
  const mi = Number(m[2]);
  return h > 23 || mi > 59 ? Number.NaN : h * 60 + mi;
}

/** Clean switch time: not a time or out of range becomes the default */
export function cleanSwitchAt(value: unknown): string {
  return Number.isFinite(switchMinutes(value)) ? (value as string).trim() : DEFAULT_SWITCH_AT;
}

/** Clean night rule: not one of the NIGHT_RULES becomes the default */
export function cleanNight(value: unknown): DailyCfg["night"] {
  return NIGHT_RULES.includes(value as DailyCfg["night"]) ? (value as DailyCfg["night"]) : DEFAULT_NIGHT;
}

/**
 * The day settings of a project with every value usable: a broken pattern, switch time or night rule takes its
 * default, every other field of the object stays as it is (the sync keeps fields this version does not know yet).
 * Returns a new object; `cfg` itself is never changed.
 */
export function cleanDaily(cfg?: DailyCfg | null): DailyCfg {
  const src = record(cfg);
  return {
    ...src,
    pattern: cleanPattern(src.pattern),
    switchAt: cleanSwitchAt(src.switchAt),
    night: cleanNight(src.night),
  };
}

/**
 * Name of a day session for `date`: the pattern's tokens (YYYY, MM, DD) filled in with the local date. A pattern
 * that is empty or leaves nothing behind counts as broken and becomes DEFAULT_DAILY_PATTERN.
 */
export function dailyName(pattern: unknown, date: Date): string {
  const d = validDate(date, "dailyName");
  const name = cleanPattern(pattern).replace(/YYYY|MM|DD/g, (token) => {
    if (token === "YYYY") return String(d.getFullYear());
    if (token === "MM") return pad(d.getMonth() + 1);
    return pad(d.getDate());
  });
  return name.trim() || DEFAULT_DAILY_PATTERN;
}

/** Which journal day a message belongs to, and whether the night rule wants to ask */
export interface DailyDate {
  /** The journal day: local midnight of that date (never the passed-in moment) */
  date: Date;
  /** True = ask the user (only before the switch time, with the rule "ask" and no answer yet) */
  ask: boolean;
}

/**
 * The journal day of `now` (spec 2.2):
 * - from `switchAt` on (06:00 … 23:59): today;
 * - 00:00 … switchAt: the night rule decides – "new" today, "keep" yesterday, "ask" the stored answer of this
 *   night, or ask once and suggest yesterday.
 *
 * `answer` is the answer stored for this night (see nightKey); a value that is not "keep"/"new" asks again.
 * `hasYesterday` says whether yesterday's day session really exists: without one there is nothing to continue, so
 * the day counts as today and nothing is asked (the caller knows this from findDailySession).
 */
export function dailyDate(now: Date, cfg: DailyCfg, answer?: string, hasYesterday = true): DailyDate {
  const at = validDate(now, "dailyDate");
  const conf = cleanDaily(cfg);
  const today = midnight(at);
  if (minutesOfDay(at) >= switchMinutes(conf.switchAt)) return { date: today, ask: false };
  if (conf.night === "new") return { date: today, ask: false };
  if (conf.night === "keep") return { date: addDays(today, -1), ask: false };
  if (!hasYesterday) return { date: today, ask: false };
  if (answer === "keep") return { date: addDays(today, -1), ask: false };
  if (answer === "new") return { date: today, ask: false };
  return { date: addDays(today, -1), ask: true };
}

/** A day as "YYYY-MM-DD" in local time */
export function dateKey(d: Date): string {
  const x = validDate(d, "dateKey");
  return `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}`;
}

/**
 * Key of the night answer stored for the night `date` falls in: the day that is continued ("2026-12-11" at 01:00 on
 * the 12th with the switch at 06:00), the day itself once the switch time has passed. The answer therefore holds
 * until the next switch time, and every new night gets a key of its own.
 */
export function nightKey(date: Date, switchAt: unknown = DEFAULT_SWITCH_AT): string {
  const d = validDate(date, "nightKey");
  const today = midnight(d);
  return dateKey(minutesOfDay(d) < switchMinutes(cleanSwitchAt(switchAt)) ? addDays(today, -1) : today);
}

/** One session that answers to the name of a day session */
export interface DailyMatch {
  /** Key in AppConfig.sessionMeta: "<hostId>|<session path>", or "<hostId>|new-…" while it has no file */
  key: string;
  /** Session file; "" while the session has no file yet */
  path: string;
  /** Name: Pi's name or the name in SessionMeta */
  name: string;
  /** When the session started (ms since epoch), 0 = unknown */
  at: number;
  /** Session without a file yet: a placeholder row in the list (see pendingSessions.ts) */
  pending: boolean;
}

/** What was found for the name of a day session */
export interface DailyFound {
  /** The session to use: the newest match (dailyMatches explains the order) */
  session: DailyMatch;
  /** Every match, in the order of dailyMatches */
  all: DailyMatch[];
  /** More than one session answers to the name: the caller decides which one to use */
  ambiguous: boolean;
}

/** Does any of these names equal `want` (compared trimmed, as it is typed)? */
function named(want: string, ...values: (string | null | undefined)[]): boolean {
  return values.some((v) => (v ?? "").trim() === want);
}

/** Newest first. A session with a file comes before a placeholder of the same day: the file holds the conversation */
function byNewest(a: DailyMatch, b: DailyMatch): number {
  return Number(a.pending) - Number(b.pending) || b.at - a.at || a.key.localeCompare(b.key);
}

/**
 * Every session that answers to `name` and lies in the folder of `main` (a subproject shares that folder, so its
 * sessions count too): the files of `sessions` (Pi's name or the name in their meta) and the placeholders of
 * `metas` (a session without a file yet, its name and folder come from the meta). Sorted by dailyMatches' rule:
 * newest first, a session with a file before a placeholder of the same day. Throws when the project has no folder,
 * so broken input cannot look like "nothing found".
 */
export function dailyMatches(
  sessions: SessionInfo[] | undefined,
  metas: Record<string, SessionMeta> | undefined,
  main: Project,
  name: string,
): DailyMatch[] {
  const dir = (main?.dir ?? "").trim();
  if (!dir) throw new Error(`dailyMatches: project "${main?.id ?? ""}" has no folder`);
  const host = main.hostId ?? "";
  const want = (name ?? "").trim();
  const out: DailyMatch[] = [];
  for (const s of sessions ?? []) {
    if (!s?.path || !inFolder(s.cwd ?? "", dir)) continue;
    const key = `${host}|${s.path}`;
    const meta = metas?.[key];
    const own = (s.name ?? "").trim(); // Pi's name
    const saved = (meta?.name ?? "").trim(); // the name PiBar gave the session
    if (!named(want, own, saved)) continue;
    const at = Date.parse(s.timestamp) || (s.modified ?? 0) * 1000; // no usable start time: the last change
    out.push({ key, path: s.path, name: own === want ? own : saved, at, pending: false });
  }
  for (const [key, meta] of Object.entries(metas ?? {})) {
    if (!isPendingKey(key) || !key.startsWith(`${host}|`) || !meta?.cwd) continue;
    if (!inFolder(meta.cwd, dir) || !named(want, meta.name)) continue;
    out.push({
      key,
      path: "",
      name: (meta.name ?? "").trim(),
      at: meta.createdAt ?? meta.updatedAt ?? 0,
      pending: true,
    });
  }
  return out.sort(byNewest);
}

/**
 * The day session of `name` in the folder of `project`'s main project (a subproject takes the folder and host of its
 * main project). Returns null when no session matches – the caller then creates the day session, after it checked
 * its open tabs. Throws instead of an empty result when the input cannot be worked with (no name, no project folder),
 * so a broken settings entry cannot be mistaken for "nothing found yet".
 *
 * When several sessions answer to the name, `session` is the newest and `ambiguous` is true; this function does not
 * pick a side for the caller: open tabs, placeholders and the user's choice come first.
 */
export function findDailySession(
  sessions: SessionInfo[] | undefined,
  metas: Record<string, SessionMeta> | undefined,
  project: Project | undefined,
  projects: Project[] | undefined,
  name: string,
): DailyFound | null {
  const want = (name ?? "").trim();
  if (!want) throw new Error("findDailySession: no name for the day session");
  const main = project ? (mainOf(projects ?? [], project) ?? project) : undefined;
  if (!main?.dir?.trim()) throw new Error(`findDailySession: project "${project?.id ?? ""}" has no folder`);
  const all = dailyMatches(sessions, metas, main, want);
  if (!all.length) return null;
  return { session: all[0], all, ambiguous: all.length > 1 };
}
