// What the quick bar preselects and sends (spec 2.3) and which journal day its day session belongs to (spec 2.2):
// the target of the slot that sends, the label the bar shows for it, when the ⇄ switch goes back to the standard
// target, the night question and the payload of a send. Pure logic without DOM or Tauri, tested in barPick.test.ts.
//
// Rule 2c – no second truth: the modes, the alternative and `pinned` stay in the Rust config (`ui.bar`, cleaned by
// cleanBar in barTarget.ts); this module only reads them. Finding or creating the session stays with the main
// window (src/main/barTargets.ts) and the day helpers in daily.ts are reused, never rebuilt. A target that cannot
// send is reported as a reason, never quietly replaced by another session.

import type { BarCfg, BarTarget, DailyCfg, Project, QuickTarget, SessionInfo, SessionMeta } from "./api";
import { cleanBar } from "./barTarget";
import { DEFAULT_SWITCH_AT, cleanDaily, dailyDate, dailyName, dateKey, findDailySession, nightKey } from "./daily";
import { t } from "./i18n";
import { mainOf } from "./subprojects";

/** Which of the two targets of `ui.bar` the bar sends (same wording as src/main/barTargets.ts BarSlot) */
export type BarSlot = "standard" | "alternative";

/** Prefix of the key the night answer is stored under on this device (same format as the webapp's journalPlan) */
export const NIGHT_PREFIX = "pibar.night.";

/** The target of a slot; null when there is none (no alternative set, or a broken one – cleanBar already fixed it) */
export function slotTarget(bar: BarCfg | null | undefined, slot: BarSlot): BarTarget | null {
  const cfg = cleanBar(bar ?? null);
  return slot === "alternative" ? (cfg.alternative ?? null) : cfg.standard;
}

/** Does the bar get a ⇄ switch? Only with a real alternative target (spec 2.3: nothing appears without a setting) */
export function hasAlternative(bar: BarCfg | null | undefined): boolean {
  return cleanBar(bar ?? null).alternative !== null;
}

/** Key of the night answer of this device, for the night `nightKey` returned (valid until the next switch time) */
export function nightStoreKey(night: string): string {
  return `${NIGHT_PREFIX}${night}`;
}

/** A stored night answer, cleaned: "keep"/"new"; anything else (missing, broken) = no answer */
export function cleanNightAnswer(raw: unknown): "keep" | "new" | null {
  return raw === "keep" || raw === "new" ? raw : null;
}

/** Host, folder and name of the (main) project a target uses; `project` is the project itself, `null` when unset */
export interface TargetPlace {
  project: Project | null;
  hostId: string;
  dir: string;
  name: string;
}

/** A subproject writes into the folder of its main project (the day sessions live there, dailyMatches agrees) */
export function placeOf(target: BarTarget, projects: Project[]): TargetPlace {
  const project = target.projectId ? (projects.find((p) => p.id === target.projectId) ?? null) : null;
  const main = project ? (mainOf(projects, project) ?? project) : null;
  return { project, hostId: main?.hostId ?? "", dir: main?.dir ?? "", name: main?.name ?? "" };
}

/**
 * The switch time that decides the journal day of the bar: the standard target's project, else the default of
 * daily.ts. The alternative may use another project – the bar switches back with the standard's day, so a message
 * can never land in the project by accident.
 */
export function barSwitchAt(bar: BarCfg | null | undefined, projects: Project[]): string {
  const std = cleanBar(bar ?? null).standard;
  const place = placeOf(std, projects);
  return place.project ? cleanDaily(place.project.daily).switchAt : DEFAULT_SWITCH_AT;
}

/** The night `now` falls in (daily.ts nightKey), for the storage key of the answer */
export function nightOf(now: Date, switchAt: unknown): string {
  return nightKey(now, switchAt);
}

/**
 * Which slot the bar uses when it opens (spec 2.3): the chosen alternative stays – also over a closing of the bar –
 * but as soon as its switch time has passed the bar is back at the standard target, so a journal entry cannot end
 * up in the project by accident. `storedNight` is the night the choice was made in ("" = never chosen).
 */
export function slotOnOpen(slot: BarSlot, storedNight: string, now: Date, switchAt: unknown): BarSlot {
  if (slot !== "alternative") return "standard";
  return storedNight && storedNight === nightKey(now, switchAt) ? "alternative" : "standard";
}

/** Local midnight of `now` minus `delta` days */
export function shiftDay(now: Date, delta: number): Date {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + delta);
}

/** "11.12." – the day numbers of the night question, the same in both languages */
export function shortDay(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.`;
}

/** The journal day of a day target: the date to send, its session name and whether the night rule wants to ask */
export interface JournalDay {
  /** "YYYY-MM-DD", the journal day the message belongs to */
  date: string;
  /** Name of that day session (pattern of the project) */
  name: string;
  /** True = ask (only before the switch time, rule "ask", yesterday's session exists, no answer yet) */
  ask: boolean;
  /** "11.12." – yesterday, for the question */
  yesterday: string;
  /** "12.12." – today, for the question */
  today: string;
  /** The answer in effect this night (null = none stored) */
  night: "keep" | "new" | null;
}

/**
 * The journal day a day target writes to (spec 2.2): dailyDate decides, dailyName names it. `hasYesterday` must say
 * whether yesterday's day session really exists – without one there is nothing to continue, so nothing is asked
 * and the day counts as today. Throws on a broken date, a broken answer is simply "no answer".
 */
export function journalDay(now: Date, cfg: DailyCfg, answer: "keep" | "new" | null, hasYesterday: boolean): JournalDay {
  const conf = cleanDaily(cfg);
  const r = dailyDate(now, conf, answer ?? undefined, hasYesterday);
  const today = shiftDay(now, 0);
  return {
    date: dateKey(r.date),
    name: dailyName(conf.pattern, r.date),
    ask: r.ask,
    yesterday: shortDay(shiftDay(today, -1)),
    today: shortDay(today),
    night: answer,
  };
}

/**
 * Does yesterday's day session really exist (spec 2.2: ask only then)? Uses the same pure finder as the main
 * window and the webapp (daily.ts findDailySession) over the session lists of every host and the session metadata.
 * A project without a folder throws – an unreadable list must not look like "nothing there".
 */
export function hasYesterdaySession(
  lists: SessionInfo[][],
  metas: Record<string, SessionMeta> | undefined,
  project: Project,
  projects: Project[],
  pattern: string,
  now: Date,
): boolean {
  const name = dailyName(pattern, shiftDay(now, -1));
  return !!findDailySession(lists.flat(), metas, project, projects, name);
}

/** The label of a target in the bar: the day session, the session sent last, the project or "choose in the bar" */
export function targetLabel(
  target: BarTarget,
  projects: Project[],
  info: { dayName?: string; hostName?: string; lastLabel?: string } = {},
): string {
  const place = placeOf(target, projects);
  if (target.mode === "day") {
    // the name of the day session the bar resolved (journalDay); today's name when it has none yet
    const name = info.dayName ?? dailyName(cleanDaily(place.project?.daily).pattern, new Date());
    return `📓 ${name}${place.name ? ` · ${place.name}` : ""}`;
  }
  if (target.mode === "new") {
    const where = place.name || info.hostName || "";
    return `${t("New")}${where ? ` · ${where}` : ""}`;
  }
  if (target.mode === "last") return info.lastLabel ? `🕘 ${info.lastLabel}` : t("Last session");
  return t("Choose in the bar");
}

/**
 * Dropdown value of the configured target: the bar's own option at the top of the list, labelled by targetLabel.
 * Picking it again after a manual choice means "back to the configured target" – so it never reaches manualTarget.
 */
export const CONFIGURED = "bar";

/**
 * What a dropdown value stands for. The bar's own values sit in front of the ones it inherited from 2.0.0:
 * `bar` the configured target, `last|<key>` the session the bar sent to last (a key may be a placeholder without
 * a file), and `active`, `new|<hostId>` and `sess|<hostId>|<path>` as before;
 * `proj|<projectId>` a new session in a project.
 */
export interface ParsedValue {
  kind: "active" | "new" | "session" | "configured" | "last" | "project";
  hostId: string;
  /** Session file; "" when the value carries none */
  path: string;
  /** Key of a session ("<hostId>|<path>"), also of one without a file, or the id of a project; "" = none */
  key: string;
}

export function parseValue(value: string): ParsedValue {
  const none: ParsedValue = { kind: "session", hostId: "", path: "", key: "" };
  const v = value || "";
  if (v === CONFIGURED) return { ...none, kind: "configured" };
  if (v === "active") return { ...none, kind: "active" };
  if (v.startsWith("last|")) return { ...none, kind: "last", key: v.slice("last|".length) };
  if (v.startsWith("proj|")) return { ...none, kind: "project", key: v.slice("proj|".length) };
  if (v.startsWith("new|")) return { ...none, kind: "new", hostId: v.slice("new|".length) };
  if (v.startsWith("sess|")) {
    const rest = v.slice("sess|".length);
    const cut = rest.indexOf("|");
    if (cut < 0) return { ...none, kind: "session", hostId: rest };
    return { ...none, kind: "session", hostId: rest.slice(0, cut), path: rest.slice(cut + 1) };
  }
  return { ...none, kind: "session" };
}

/** Host of a session key ("<hostId>|<path>"), also of a placeholder key without a file */
export function hostOfKey(key: string): string {
  const cut = key.indexOf("|");
  return cut < 0 ? "" : key.slice(0, cut);
}

/** What the bar sends for the configured target of a slot (spec 2.3): `kind: "bar"` plus the journal day */
export interface SendInfo {
  slot: BarSlot;
  mode: BarTarget["mode"];
  /** Journal day of a "day" target (null for the other modes) */
  day: JournalDay | null;
  /** What the dropdown currently stands for: the host, folder, session or key the bar knows */
  from: { hostId: string; cwd: string; key: string; path: string; title: string };
  /** Host and folder to fall back to (the first host of the settings) */
  fallback: { hostId: string; dir: string };
}

/**
 * The QuickTarget of a send. The configured target travels as `kind: "bar"` – the main window knows the open tabs,
 * the placeholders and the settings, so it resolves it there (quickBridge.ts). `last` and `pick` add what the bar
 * resolved itself from `quick-sent`; a day target adds its journal day and the night answer in effect.
 */
export function barSend(info: SendInfo): QuickTarget {
  const target: QuickTarget = { kind: "bar", slot: info.slot };
  if (info.mode === "day" && info.day) {
    target.date = info.day.date;
    if (info.day.night) target.night = info.day.night;
  }
  const hostId = info.from.hostId || info.fallback.hostId;
  if (hostId) target.hostId = hostId;
  const cwd = info.from.cwd || info.fallback.dir;
  if (cwd) target.cwd = cwd;
  if (info.from.key) target.key = info.from.key;
  if (info.from.path) {
    target.path = info.from.path;
    if (info.from.title) target.title = info.from.title;
  }
  return target;
}
