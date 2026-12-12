// What the bar knows about its day target, pure logic for the quick window: which journal day a message sent now
// belongs to, the name of that day's session, whether it exists already (the model of an existing session is kept) and
// whether the night question is due. The bar only looks at its own copy of the facts (settings, session lists);
// the main window finds or creates the session (src/main/barTargets.ts). Tested in barDay.test.ts.
import type { BarTarget, DailyCfg, Project, SessionInfo, SessionMeta } from "./api";
import {
  cleanDaily,
  dailyDate,
  dailyName,
  dateKey,
  dayBefore,
  findDailySession,
  inNight,
  nightKey,
  type NightAnswer,
} from "./daily";
import { isPlaceholder } from "./pendingSessions";
import { projectAt } from "./projects";
import { mainOf } from "./subprojects";

export interface DayInput {
  /** The target (its mode is "day"; other modes give no view) */
  target: BarTarget;
  projects: Project[];
  /** AppConfig.sessionMeta, placeholders of sessions without a file included */
  metas: Record<string, SessionMeta | undefined>;
  /** The up-to-date session list of a host; undefined = not loaded (yet, or it failed) */
  sessionsOf: (hostId: string) => SessionInfo[] | undefined;
  now: Date;
  /** The stored answer to this night's question */
  answer?: NightAnswer;
}

export interface DayView {
  project: Project;
  main: Project;
  daily: DailyCfg;
  /** Journal day a message sent now belongs to, "YYYY-MM-DD" */
  date: string;
  /** Name of that day's session */
  name: string;
  /** The night question is due: yesterday's session exists and nobody answered yet */
  ask: boolean;
  /** The night question cannot be decided before the host's session list is there */
  pending: boolean;
  /** Calendar day of `now` and the one before it, "YYYY-MM-DD" (the choices of the night question) */
  today: string;
  yesterday: string;
  /** Does the session of `date` exist? undefined = not known (list not loaded) */
  exists: boolean | undefined;
}

/** The reason a day target cannot be shown or used */
export type DayProblem = "no-project" | "project-gone";

/** Is there a session called `name` in the main project's folder, among the placeholders or the host's session list? */
function sessionExists(i: DayInput, project: Project, main: Project, name: string): boolean | undefined {
  const named = (n: string | undefined) => !!n && n.trim() === name;
  const placeholder = Object.entries(i.metas).some(
    ([key, meta]) =>
      !!meta &&
      key.startsWith(`${main.hostId}|`) &&
      isPlaceholder(key, meta) &&
      named(meta.name) &&
      projectAt(i.projects, main.hostId, meta.cwd ?? "")?.id === main.id,
  );
  if (placeholder) return true;
  const list = i.sessionsOf(main.hostId);
  if (!list) return undefined;
  return !!findDailySession(list, i.metas, project, i.projects, name);
}

/** The view of a day target, or why there is none (no project chosen, the project was deleted) */
export function dayView(i: DayInput): DayView | DayProblem {
  if (i.target.mode !== "day" || !i.target.projectId) return "no-project";
  const project = i.projects.find((p) => p.id === i.target.projectId);
  const main = project ? mainOf(i.projects, project) : undefined;
  if (!project || !main) return "project-gone";
  const daily = cleanDaily(main.daily);
  const today = dateKey(i.now);
  const yesterday = dayBefore(today);
  // only the rule "ask" in the night, with no answer yet, depends on whether yesterday's session exists
  const asking = inNight(i.now, daily) && daily.night === "ask" && !i.answer;
  const yExists = asking ? sessionExists(i, project, main, dailyName(daily.pattern, yesterday)) : undefined;
  const dd = dailyDate(i.now, daily, i.answer, yExists === true);
  const name = dailyName(daily.pattern, dd.date);
  return {
    project,
    main,
    daily,
    date: dd.date,
    name,
    ask: dd.ask,
    pending: asking && yExists === undefined,
    today,
    yesterday,
    exists: sessionExists(i, project, main, name),
  };
}

/**
 * The stored answer to the question of the night `now` is in. It is kept under the calendar day the night began at
 * 00:00 (`nightKey`), so it ends with the day: it is not found any more the next day, and outside the night nothing asks.
 */
export function readNightAnswer(now: Date, get: (key: string) => string | null | undefined): NightAnswer | undefined {
  const v = get(nightKey(now));
  return v === "keep" || v === "new" ? v : undefined;
}
