// Journal button of the webapp's session list (spec 2.8): "📓 Journal" opens today's day session of a project that has
// day sessions (Project.daily, set in the project dialog), "📞" opens it and starts the call. The journal day, its name
// and finding the session are the pure functions of src/shared/daily.ts (the desktop uses the same ones, so both
// find the same session); a missing session is created like "New session" (newSession.ts): the chat opens with
// the name, the folder of the project and the subproject, Pi writes the file with the first message. The question of
// the night (00:00 up to the switch time) is a sheet; the answer is kept per device (localStorage, nightKey).
import { api, type Project } from "@shared/api";
import { cleanDaily, dailyDate, dailyName, dayBefore, dateKey, findDailySession, inNight, nightKey } from "@shared/daily";
import { errMsg, h, toast } from "@shared/dom";
import { t } from "@shared/i18n";
import { presetForNewSession } from "@shared/presets";
import { mainOf, resolveProject } from "@shared/subprojects";
import { openChat, state, type ChatTarget } from "../state";
import { chatSettings, loadMeta, sharedConfig } from "./chatStore";
import { setStartOptions } from "./chatSession";
import { journalProjects, journalStart, readNightAnswer, sameFreshChat, saveNightAnswer } from "./journalLogic";
import { projects } from "./sessionsData";
import { actionSheet } from "./sessionsUi";

/** The chat that was just opened by the phone button wants its call started (taken once by the chat) */
let callWanted = 0;

/** Does the chat that opens now have to start the call? (the request counts for a few seconds only) */
export function takeCallRequest(): boolean {
  const wanted = Date.now() - callWanted < 15_000;
  callWanted = 0;
  return wanted;
}

const store = (): Storage | null => {
  try {
    return localStorage;
  } catch {
    return null;
  }
};

/** Ask the night question as a sheet; resolves with the answer, null = dismissed */
function askNight(yesterday: string, today: string): Promise<"keep" | "new" | null> {
  return new Promise((resolve) => {
    let answer: "keep" | "new" | null = null;
    // the sheet closes before the chosen action runs: resolve one tick later
    actionSheet(
      t("It is after midnight – which journal?"),
      [
        { label: t("Continue {name}", { name: yesterday }), desc: t("Yesterday's journal, until the switch time"), onSelect: () => void (answer = "keep") },
        { label: t("Start {name}", { name: today }), desc: t("A new journal for today"), onSelect: () => void (answer = "new") },
      ],
      undefined,
      () => window.setTimeout(() => resolve(answer), 0),
    );
  });
}

/** Which project's journal: the only one, else a small choice */
function chooseProject(list: Project[]): Promise<Project | null> {
  if (list.length === 1) return Promise.resolve(list[0] ?? null);
  return new Promise((resolve) => {
    let picked: Project | null = null;
    actionSheet(
      t("Journal of …"),
      list.map((p) => ({ label: p.name, onSelect: () => void (picked = p) })),
      undefined,
      () => window.setTimeout(() => resolve(picked), 0),
    );
  });
}

/** Open (or create) the day session of a project; `call`: start the call in it */
async function openDay(project: Project, call: boolean) {
  const view = await loadMeta();
  const all = view.projects;
  const main = mainOf(all, project);
  if (!main) return toast(t("The parent project is gone."), "err");
  const host = state.hosts.find((x) => x.id === main.hostId);
  if (!host) return toast(t("This host is not available."), "err");
  const cfg = cleanDaily(project.daily);
  const sessions = await api.listSessions(main.hostId);
  const find = (date: string) => findDailySession(sessions, view.sessionMeta, project, all, dailyName(cfg.pattern, date));
  const now = new Date();
  const key = nightKey(dateKey(now));
  let answer = inNight(now, cfg) ? readNightAnswer(store(), key) : undefined;
  const today = dateKey(now);
  let day = dailyDate(now, cfg, answer, !!find(dayBefore(today)));
  if (day.ask) {
    const a = await askNight(dailyName(cfg.pattern, day.date), dailyName(cfg.pattern, today));
    if (!a) return;
    saveNightAnswer(store(), key, a);
    answer = a;
    day = dailyDate(now, cfg, answer);
  }
  const name = dailyName(cfg.pattern, day.date);
  const found = find(day.date);
  if (call) callWanted = Date.now();
  if (found) {
    return openChat({ hostId: main.hostId, hostName: host.name, path: found.path, cwd: found.cwd, title: name });
  }
  const start = journalStart(project, main, name);
  // opened before but nothing sent yet: the same chat again, not a second empty one
  if (state.chat && sameFreshChat(state.chat, start.hostId, start.cwd, name)) return openChat(state.chat);
  const target: ChatTarget = { hostId: start.hostId, hostName: host.name, path: null, cwd: start.cwd, title: name };
  const shared = await sharedConfig();
  const preset = presetForNewSession(shared.presets, resolveProject(all, project).preset, chatSettings().defaultPreset)?.id;
  setStartOptions(target, { preset: preset || undefined, meta: start.meta });
  openChat(target);
}

/** The journal button (`call` false) or the phone button (true); several journal projects → a choice first */
export async function openJournal(call: boolean) {
  try {
    const list = journalProjects(projects());
    if (!list.length) return;
    const project = await chooseProject(list);
    if (project) await openDay(project, call);
  } catch (e) {
    toast(errMsg(e), "err");
  }
}

/** The two buttons for the head of the session list; empty while no project has day sessions */
export function journalButtons(): HTMLElement[] {
  if (!journalProjects(projects()).length) return [];
  const btn = (label: string, text: string, call: boolean) =>
    h("button", { type: "button", class: "icon-btn journal-btn", title: label, "aria-label": label, onclick: () => void openJournal(call) }, text);
  return [btn(t("Journal"), "📓", false), btn(t("Journal call"), "📞", true)];
}
