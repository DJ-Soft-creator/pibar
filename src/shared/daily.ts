// Day sessions of the journal bar: the name of a day's session ("2026-12-11_Journal"), which journal day an input
// belongs to (switch time and night rule) and how to find the day's session in a session list. Pure logic for
// desktop and webapp, tested in daily.test.ts; opening or creating the session is done by the shells.
import type { DailyCfg, Project, SessionInfo, SessionMeta } from "./api";
import { projectAt } from "./projects";
import { mainOf } from "./subprojects";

/** Answer to the night question: continue yesterday's session or start a new one for today */
export type NightAnswer = "keep" | "new";

export const DEFAULT_DAILY_PATTERN = "YYYY-MM-DD_Journal";
export const DEFAULT_SWITCH_AT = "06:00";
export const DEFAULT_NIGHT: DailyCfg["night"] = "ask";

const DATE_KEY = /^(\d{4})-(\d{2})-(\d{2})$/;
const MAX_PATTERN = 80;

const pad = (n: number) => String(n).padStart(2, "0");

/** The calendar day of a moment in local time: "YYYY-MM-DD" */
export function dateKey(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** The standard settings of day sessions (a fresh object each time) */
export function defaultDaily(): DailyCfg {
  return { pattern: DEFAULT_DAILY_PATTERN, switchAt: DEFAULT_SWITCH_AT, night: DEFAULT_NIGHT };
}

/** A usable name pattern: has all three date tokens (else two days would share a name), no path or control characters */
function validPattern(p: string): boolean {
  // eslint-disable-next-line no-control-regex
  if (!p || p.length > MAX_PATTERN || /[/\\\u0000-\u001f]/.test(p)) return false;
  return p.includes("YYYY") && p.includes("MM") && p.includes("DD");
}

/** "6:00" and "06:00" → "06:00"; anything else (25:00, "6", empty) → undefined */
function normTime(v: string): string | undefined {
  const m = /^(\d{1,2}):(\d{2})$/.exec(v.trim());
  if (!m) return undefined;
  const h = Number(m[1]);
  const min = Number(m[2]);
  return h <= 23 && min <= 59 ? `${pad(h)}:${pad(min)}` : undefined;
}

/** Minutes after midnight of a cleaned "HH:MM" */
function minutesOf(hm: string): number {
  return Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3, 5));
}

/** Repair day-session settings from anything (a hand-edited or old config, the webapp): every field has a value */
export function cleanDaily(v: unknown): DailyCfg {
  const o = typeof v === "object" && v !== null ? (v as Record<string, unknown>) : {};
  const pattern = typeof o.pattern === "string" ? o.pattern.trim() : "";
  const switchAt = typeof o.switchAt === "string" ? normTime(o.switchAt) : undefined;
  const night = o.night === "keep" || o.night === "new" || o.night === "ask" ? o.night : DEFAULT_NIGHT;
  return {
    pattern: validPattern(pattern) ? pattern : DEFAULT_DAILY_PATTERN,
    switchAt: switchAt ?? DEFAULT_SWITCH_AT,
    night,
  };
}

/**
 * Name of the day session of a journal day ("2026-12-11_Journal"): the tokens YYYY, MM and DD of the pattern are
 * replaced; an empty or broken pattern means the standard one. A date that is not "YYYY-MM-DD" gives "".
 */
export function dailyName(pattern: string, date: string): string {
  const m = DATE_KEY.exec(date);
  if (!m) return "";
  const p = validPattern((pattern ?? "").trim()) ? pattern.trim() : DEFAULT_DAILY_PATTERN;
  return p.replaceAll("YYYY", m[1]!).replaceAll("MM", m[2]!).replaceAll("DD", m[3]!);
}

/** The day before a calendar day, month and year borders included (computed at noon: daylight saving cannot slip a day) */
export function dayBefore(date: string): string {
  const m = DATE_KEY.exec(date);
  if (!m) return "";
  return dateKey(new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]) - 1, 12));
}

/** Is `now` in the night: from 00:00 up to (not including) the switch time? A switch time of 00:00 has no night */
export function inNight(now: Date, cfg: DailyCfg): boolean {
  return now.getHours() * 60 + now.getMinutes() < minutesOf(cleanDaily(cfg).switchAt);
}

/** Which journal day an input belongs to; `ask`: the user has to answer the night question first (yesterday = proposal) */
export interface DailyDate {
  /** "YYYY-MM-DD" */
  date: string;
  ask: boolean;
}

/**
 * Journal day of a moment. From the switch time to 23:59 it is today. From 00:00 to the switch time: night "new" =
 * today, "keep" = yesterday, "ask" = the `answer` decides; without one `ask` is true and yesterday is proposed –
 * but only when yesterday's session exists (`yesterdayExists`, default true): otherwise today counts silently.
 * The answer only counts while the night rule is "ask" and is valid for one night (see nightKey).
 */
export function dailyDate(now: Date, cfg: DailyCfg, answer?: NightAnswer, yesterdayExists = true): DailyDate {
  const today = dateKey(now);
  if (!inNight(now, cfg)) return { date: today, ask: false };
  const yesterday = dayBefore(today);
  const rule = cleanDaily(cfg).night;
  if (rule === "new") return { date: today, ask: false };
  if (rule === "keep") return { date: yesterday, ask: false };
  if (answer === "keep") return { date: yesterday, ask: false };
  if (answer === "new") return { date: today, ask: false };
  return yesterdayExists ? { date: yesterday, ask: true } : { date: today, ask: false };
}

/** localStorage key of the night answer of a night (the calendar day it began at 00:00): stale answers never match */
export function nightKey(date: string | Date): string {
  return `pibar.nightAnswer.${typeof date === "string" ? date : dateKey(date)}`;
}

/** The newer creation time first; same time: the newer change, then the path (so the result never depends on the order) */
function newer(a: SessionInfo, b: SessionInfo): number {
  const ta = Date.parse(a.timestamp) || 0;
  const tb = Date.parse(b.timestamp) || 0;
  return tb - ta || (b.modified ?? 0) - (a.modified ?? 0) || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
}

/**
 * The day session called `name` in the folder of the project's main project: a session whose Pi name or PiBar name
 * (SessionMeta.name, key "<host>|<path>") equals the name. With several, the newest wins. undefined = none yet.
 * `sessions` are the sessions of the project's host.
 */
export function findDailySession(
  sessions: SessionInfo[],
  metas: Record<string, SessionMeta | undefined>,
  project: Project,
  projects: Project[],
  name: string,
): SessionInfo | undefined {
  const main = mainOf(projects, project);
  const wanted = name.trim();
  if (!main || !wanted) return undefined;
  return sessions
    .filter((s) => {
      if (projectAt(projects, main.hostId, s.cwd)?.id !== main.id) return false;
      return s.name?.trim() === wanted || metas[`${main.hostId}|${s.path}`]?.name?.trim() === wanted;
    })
    .sort(newer)[0];
}
