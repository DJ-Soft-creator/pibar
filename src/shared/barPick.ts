// Pure logic of the quick bar's target picking (spec 2.3) and of the night rule (spec 2.2): the text the bar
// preselects for a target mode, the target a "last" send resolves to, when the night question is due and which
// journal day it leads to, and when the ⇄ switch falls back to the standard target at the switch time. No DOM and
// no Tauri here – the bar (src/quick/targets.ts) gathers the names and stores the answers. Tested in
// barPick.test.ts.

import type { BarTarget, Project, QuickTarget } from "./api";
import { cleanDaily, dailyDate, DEFAULT_SWITCH_AT, ymd } from "./daily";
import { isPendingKey } from "./pendingSessions";
import { mainOf } from "./subprojects";

/** Which of the bar's two targets is active (ui.bar.standard / ui.bar.alternative) */
export type BarSlot = "standard" | "alternative";

/** What the main window reported after a send (QuickSent in src/main/quickBridge.ts), as far as the bar cares */
export interface QuickSentLike {
  key: string;
  hostId: string;
  path?: string;
  cwd: string;
  title: string;
}

/** A stored night answer: "keep" (yesterday's day session) or "new" (today's); anything else = no answer */
export type NightAnswer = "keep" | "new";

/** Storage key of the night answer of this device; it lasts until the next switch time (src/shared/daily.ts) */
export function nightStoreKey(date: string): string {
  return `pibar.night.${date}`;
}

/** A stored night answer, cleaned: "keep"/"new"; missing or broken = no answer (asked again) */
export function cleanNightAnswer(raw: string | null | undefined): NightAnswer | null {
  return raw === "keep" || raw === "new" ? raw : null;
}

/** "YYYY-MM-DD" → "11.12." for the night question (day and month, written the same way in both languages) */
export function dayMonth(date: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  return m ? `${m[3]}.${m[2]}.` : date;
}

/** "HH:MM" → minutes since midnight; anything else gives null */
function minutesOf(switchAt: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec((switchAt ?? "").trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  return h > 23 || min > 59 ? null : h * 60 + min;
}

/**
 * The switch time that decides when the bar's day changes: the target project's own `daily`, else the main
 * project's (day sessions live in that folder), else the default (06:00).
 */
export function switchAtOf(projects: Project[], target: BarTarget | undefined | null): string {
  const p = target?.projectId ? projects.find((x) => x.id === target.projectId) : undefined;
  const main = p ? (mainOf(projects, p) ?? p) : undefined;
  const cfg = cleanDaily(p?.daily ?? main?.daily);
  return minutesOf(cfg.switchAt) === null ? DEFAULT_SWITCH_AT : cfg.switchAt;
}

/**
 * The most recent switch time at or before `now` as a timestamp: today's when it has passed, else yesterday's.
 * A broken switch time falls back to the default.
 */
export function lastSwitchAt(now: Date, switchAt: string): number {
  const mins = minutesOf(switchAt) ?? minutesOf(DEFAULT_SWITCH_AT) ?? 0;
  const at = new Date(now);
  at.setHours(Math.floor(mins / 60), mins % 60, 0, 0);
  if (now.getTime() < at.getTime()) at.setDate(at.getDate() - 1);
  return at.getTime();
}

/** When the bar's ⇄ slot was chosen (Date.now()), together with the slot itself */
export interface SlotMark {
  slot: BarSlot;
  at: number;
}

/**
 * Which slot the bar shows (spec 2.3): the chosen one stays until the next switch time has passed – then the
 * standard target is back, so a journal entry cannot land in the wrong project by accident.
 */
export function slotAfterSwitch(saved: SlotMark | null | undefined, now: Date, switchAt: string): BarSlot {
  if (!saved || saved.slot !== "alternative") return "standard";
  return lastSwitchAt(now, switchAt) > lastSwitchAt(new Date(saved.at), switchAt) ? "standard" : "alternative";
}

/** Names the preselection text is built from: the bar fills them from the config, the words come from t() */
export interface PickNames {
  /** Name of the day session of the journal day (dailyName) */
  dayName?: string;
  /** Dotted name of the target project (pathName) */
  project?: string;
  /** Host name, for a target without a project */
  host?: string;
  /** Title of the session the bar last sent to */
  last?: string;
  /** t("New") */
  newWord: string;
  /** t("Choose a session …") – the entry of the "pick" mode */
  pickWord: string;
}

/** "a · b", but only what is there (an empty project keeps the text short) */
function join(a: string, b: string): string {
  return b ? `${a} · ${b}` : a;
}

/**
 * What the bar preselects for a target mode (spec 2.3): the day session with its name and project, a new session
 * in the project (or on the host), the title of the session the bar last sent to, or the "choose" entry.
 */
export function pickLabel(mode: BarTarget["mode"], n: PickNames): string {
  const place = n.project || n.host || "";
  switch (mode) {
    case "day": {
      const name = (n.dayName ?? "").trim();
      return [name ? `📓 ${name}` : "", place].filter(Boolean).join(" · ");
    }
    case "new":
      return join(n.newWord, place);
    case "last":
      return (n.last ?? "").trim();
    default:
      return n.pickWord;
  }
}

/**
 * The target a send goes to when the bar's mode is "last": the session the bar last sent to (quick-sent), with
 * or without a file yet. A key without a file ("…|new-…") is a session tab (kind "tab"), a known path a session
 * file, and without anything the folder of that host. null = the bar has not sent anything yet.
 */
export function sentTarget(s: QuickSentLike | null | undefined): QuickTarget | null {
  if (!s) return null;
  if (isPendingKey(s.key)) return { kind: "tab", key: s.key };
  if (s.path) return { kind: "session", hostId: s.hostId, path: s.path, cwd: s.cwd, title: s.title };
  return { kind: "new", hostId: s.hostId, cwd: s.cwd };
}

/**
 * The journal day the bar works with (spec 2.2) and whether it has to ask: dailyDate decides, but the night
 * question is only asked when yesterday's day session really exists – otherwise today counts silently.
 */
export function nightPlan(
  now: Date,
  daily: Parameters<typeof dailyDate>[1],
  o: { hasYesterday: boolean; answer?: NightAnswer | null },
): { date: string; ask: boolean } {
  const r = dailyDate(now, daily, o.answer);
  if (r.ask && !o.hasYesterday) return { date: ymd(now), ask: false };
  return r;
}
