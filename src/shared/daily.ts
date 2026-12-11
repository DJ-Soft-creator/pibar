// Day sessions (journal) of a project, pure logic for desktop and webapp: the journal day a bar input belongs to
// (switch time and night rule, spec 2.2), the name pattern, and finding the day session by name. Cleaned settings
// and the storage key of the night answer live here too; tested in daily.test.ts.

import type { DailyCfg, Project, SessionInfo, SessionMeta } from "./api";
import { inFolder } from "./format";
import { isPlaceholder } from "./pendingSessions";
import { mainOf } from "./subprojects";

/** Name pattern and switch time when a project has no usable `daily` */
export const DEFAULT_PATTERN = "YYYY-MM-DD_Journal";
export const DEFAULT_SWITCH_AT = "06:00";

const pad = (n: number) => String(n).padStart(2, "0");

/** Local date as "YYYY-MM-DD" (the journal date, sessionNames.timestampName uses the same shape) */
export function ymd(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Local time as minutes since midnight */
function minutesOfDay(d: Date): number {
  return d.getHours() * 60 + d.getMinutes();
}

/** The day before `date` ("YYYY-MM-DD"), DST-safe */
function yesterdayOf(date: string): string {
  const d = new Date(`${date}T12:00:00`);
  d.setDate(d.getDate() - 1);
  return ymd(d);
}

/** "HH:MM" → minutes since midnight; anything else gives null */
function parseSwitchAt(switchAt: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(switchAt.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return h * 60 + min;
}

/**
 * The day settings of a project with every field usable: missing or broken values fall back to the defaults
 * (pattern "YYYY-MM-DD_Journal", switchAt "06:00", night "ask").
 */
export function cleanDaily(daily: DailyCfg | undefined | null): DailyCfg {
  const pattern = typeof daily?.pattern === "string" && daily.pattern.trim() ? daily.pattern : DEFAULT_PATTERN;
  const switchAt =
    typeof daily?.switchAt === "string" && parseSwitchAt(daily.switchAt) !== null ? daily.switchAt : DEFAULT_SWITCH_AT;
  const night = daily?.night === "keep" || daily?.night === "new" ? daily.night : "ask";
  return { pattern, switchAt, night };
}

/** Name of the day session for a journal date ("YYYY-MM-DD"); empty or broken pattern → the default pattern */
export function dailyName(pattern: string, date: string): string {
  const p = typeof pattern === "string" && pattern.trim() ? pattern : DEFAULT_PATTERN;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) return p;
  return p.replace(/YYYY/g, m[1]).replace(/MM/g, m[2]).replace(/DD/g, m[3]);
}

/**
 * The journal day a bar input belongs to (spec 2.2). From switchAt to midnight: today. From 00:00 to switchAt, the
 * night rule decides: "new" → today, "keep" → yesterday, "ask" with an answer ("keep"/"new") like those; without an
 * answer `ask: true` and yesterday as the suggestion. Whether yesterday's day session exists is the caller's job
 * (findDailySession): ask only makes sense when it does.
 */
export function dailyDate(now: Date, cfg: DailyCfg, answer?: "keep" | "new" | null): { date: string; ask: boolean } {
  const c = cleanDaily(cfg);
  const today = ymd(now);
  const yesterday = yesterdayOf(today);
  const switchAt = parseSwitchAt(c.switchAt) ?? 0;
  if (minutesOfDay(now) >= switchAt) return { date: today, ask: false };
  const mode = answer === "keep" || answer === "new" ? answer : c.night;
  if (mode === "new") return { date: today, ask: false };
  if (mode === "keep") return { date: yesterday, ask: false };
  return { date: yesterday, ask: true };
}

/**
 * Storage key of a night answer: the date of the night it was given on (00:00 … switchAt), so an answer lasts
 * until the next switch time (a new night has a new date) and is asked again afterwards.
 */
export function nightKey(date: string): string {
  return date;
}

/** A day session found for a journal day: its settings key "<hostId>|<path>" (or "<hostId>|new-…" without a file) */
export interface DailySession {
  key: string;
}

/**
 * The day session named `name` in the folder of the project's main project (a subproject shares that folder).
 * The name matches the Pi name or the PiBar name (SessionMeta.name). Sessions without a file yet (open tabs and
 * placeholders, pendingSessions.ts) are checked first, so a created day session is never duplicated; among the
 * session files the newest wins. undefined = not found (the caller creates it).
 */
export function findDailySession(
  sessions: SessionInfo[],
  metas: Record<string, SessionMeta> | undefined,
  project: Project,
  projects: Project[],
  name: string,
): DailySession | undefined {
  const main = mainOf(projects, project) ?? project;
  const dir = main.dir;
  const prefix = `${main.hostId}|`;
  // 1) sessions without a file yet (open tabs and placeholders): the day session we just created, still saving
  let bestPending: DailySession | undefined;
  let bestAt = -1;
  for (const [key, meta] of Object.entries(metas ?? {})) {
    if (!key.startsWith(prefix) || !isPlaceholder(key, meta)) continue;
    if (!inFolder(meta.cwd ?? "", dir) || meta.name?.trim() !== name) continue;
    const at = meta.createdAt ?? 0;
    if (at > bestAt) {
      bestAt = at;
      bestPending = { key };
    }
  }
  if (bestPending) return bestPending;
  // 2) session files in the folder: Pi name or SessionMeta.name matches, the newest wins
  let best: DailySession | undefined;
  let newest = -1;
  for (const s of sessions) {
    if (!inFolder(s.cwd, dir)) continue;
    const meta = metas?.[`${prefix}${s.path}`];
    const sessionName = meta?.name?.trim() || s.name?.trim() || s.title?.trim();
    if (!sessionName || sessionName !== name) continue;
    const at = s.modified ? s.modified * 1000 : Date.parse(s.timestamp) || 0;
    if (at > newest) {
      newest = at;
      best = { key: `${prefix}${s.path}` };
    }
  }
  return best;
}
