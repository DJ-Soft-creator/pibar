// Journal buttons of the webapp session list (spec 2.8): 📓 opens – 📞 opens plus calls – the day session of the
// journal project(s), shown only while at least one project has `daily` (journalPlan.ts journalProjects). The
// project ticked as the default journal project (Project.journalDefault in the project dialog, the same flag the
// desktop 📓 uses) goes straight in; only several without one get the choice sheet. Tap:
// the night question as a sheet if due (the answer lives in localStorage per device, key nightStoreKey), then the
// day session is found with the same pure function as the desktop (src/shared/daily.ts findDailySession over the
// host's list_sessions data and the session metadata, placeholders included) or started like newSession.ts
// (project folder, subproject, name); the chat opens. Find-or-create is serialised per project (journalPlan.ts
// serialize, rule 2b): a second tap reuses the running operation, an open day session without a file is reused,
// and every failure lands as a toast (run) – nothing is replaced before the new state is valid (rule 2a).
// The existing "read only / take over" lock applies when the desktop has the session open. 📞 arms the call: the
// chat starts it once open, and iOS-blocked starts get the big "Start call" button (chat.ts).
import { api, type DailyCfg, type Project, type SessionInfo } from "@shared/api";
import { errMsg, h, openModal, toast } from "@shared/dom";
import { icon, type IconName } from "@shared/icons";
import { cleanDaily, dailyDate, dailyName, findDailySession, nightKey } from "@shared/daily";
import { t } from "@shared/i18n";
import { journalStart } from "@shared/journalDefault";
import { mainOf } from "@shared/subprojects";
import { invoke } from "../bridge";
import { openChat, state, type ChatTarget } from "../state";
import { button } from "../ui";
import { setStartOptions } from "./chatSession";
import { cleanNightAnswer, isDayChatOpen, journalProjects, nightStoreKey, serialize } from "./journalPlan";
import { projects, type MetaView } from "./sessionsData";
import { hostName } from "./sessionsRows";
import { actionSheet } from "./sessionsUi";

/** The chat target a 📞 tap armed; the chat takes it once it is open (takeArmedCall) */
let armed: ChatTarget | null = null;

/** Find-or-create operations running right now, per "hostId|projectId" (rule 2b: one per project) */
const inFlight = new Map<string, Promise<unknown>>();

/** Night answers of this device that localStorage could not take (private mode): kept until the reload */
const nightMemory = new Map<string, string>();

/** The chat asks whether a call was armed for it (only for the target the 📞 opened, only once) */
export function takeArmedCall(target: ChatTarget): boolean {
  if (armed !== target) return false;
  armed = null;
  return true;
}

/** 📓 and 📞 for the list head; nothing while no project has day sessions (spec 2.8) */
export function journalButtons(): HTMLElement[] {
  const list = journalProjects(projects());
  if (!list.length) return [];
  const head = (label: string, name: IconName, call: boolean) =>
    h(
      "button",
      { type: "button", class: "icon-btn sl-head-btn", title: label, "aria-label": label, onclick: () => pickJournal(list, call) },
      icon(name, 20),
    );
  return [head(t("Journal"), "book", false), head(t("Call in the day session"), "phone", true)];
}

/** The default journal project (or the only one) goes straight in, several get a small choice */
function pickJournal(list: Project[], call: boolean) {
  const start = journalStart(list);
  if (start) return startDay(start, call);
  actionSheet(
    t("Journal"),
    list.map((p) => ({ label: p.name, desc: hostName(p.hostId), onSelect: () => startDay(p, call) })),
  );
}

/**
 * Start the find-or-create for a project, serialised: while one runs, a second tap (same device, double tap)
 * reuses it instead of looking and creating again (rule 2b). A failure lands as a toast (like run() in
 * sessionsUi) and is never swallowed; the in-flight entry is gone afterwards so the next tap tries again.
 */
function startDay(p: Project, call: boolean) {
  void serialize(inFlight, `${p.hostId}|${p.id}`, async () => {
    try {
      await openDay(p, call);
    } catch (e) {
      toast(errMsg(e), "err");
    }
  });
}

/**
 * Open (and maybe call) the day session of a project: the night rule and the name (spec 2.2, shared daily.ts),
 * then the session is found (files and placeholders of the host) or reused/started like newSession.ts, then the
 * chat opens. Every await can fail; the error travels to startDay's toast and leaves the list and the open chat
 * untouched (rule 2a: nothing is replaced before the new state is known).
 */
async function openDay(p: Project, call: boolean) {
  const meta = await invoke<MetaView>("meta_get");
  const list = meta.projects;
  const main = mainOf(list, p) ?? p;
  // always freshly queried (rule 2b: a find-or-create never trusts a possibly stale cache – the desktop does the
  // same in quickBridge.daySession); a failure reaches the toast, never an empty list
  const sessions = await api.listSessions(main.hostId);
  const target = await dayTarget(main, p, sessions, meta.sessionMeta, list);
  if (!target) return; // the night sheet was cancelled
  if (call) armed = target;
  openChat(target);
}

/**
 * The chat target of today's day session (spec 2.2): the stored night answer of this device if there is one, the
 * night question only when yesterday's day session really exists (dailyDate hasYesterday), otherwise silently
 * today. The session itself: the newest match of findDailySession with a file, else the day session this device
 * already has open without a file, else a new one like newSession.ts (folder, subproject, name).
 */
async function dayTarget(
  main: Project,
  p: Project,
  sessions: SessionInfo[],
  metas: MetaView["sessionMeta"],
  list: Project[],
): Promise<ChatTarget | null> {
  const cfg = cleanDaily(p.daily);
  const now = new Date();
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  const yesterdayName = dailyName(cfg.pattern, yesterday);
  const hasYesterday = !!findDailySession(sessions, metas, p, list, yesterdayName);
  const key = nightStoreKey(nightKey(now, cfg.switchAt));
  let answer = cleanNightAnswer(readNight(key));
  let r = dailyDate(now, cfg, answer ?? undefined, hasYesterday);
  if (r.ask) {
    answer = await nightSheet(cfg, yesterdayName, dailyName(cfg.pattern, now));
    if (!answer) return null;
    writeNight(key, answer);
    r = dailyDate(now, cfg, answer, hasYesterday);
  }
  const name = dailyName(cfg.pattern, r.date);
  const found = findDailySession(sessions, metas, p, list, name);
  const host = { hostId: main.hostId, hostName: hostName(main.hostId) };
  if (found && !found.session.pending && found.session.path) {
    const file = sessions.find((s) => s.path === found!.session.path);
    return { ...host, path: found.session.path, cwd: file?.cwd ?? main.dir, title: name };
  }
  // no file yet: reuse the day session this device already has open (rule 2b), else start one like newSession.ts
  const open = state.chat;
  if (open && isDayChatOpen(open, main.hostId, main.dir, name)) return { ...open };
  const target: ChatTarget = { ...host, path: null, cwd: main.dir, title: name };
  setStartOptions(target, p.parentId ? { meta: { name, subproject: p.id } } : { meta: { name } });
  return target;
}

/** The stored night answer of this device; localStorage may be unavailable (private mode) → the memory holds it */
function readNight(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return nightMemory.get(key) ?? null;
  }
}

/** Remember the night answer of this device until the next switch time (nightStoreKey) */
function writeNight(key: string, answer: string) {
  try {
    localStorage.setItem(key, answer);
  } catch {
    nightMemory.set(key, answer);
  }
}

/** The night question as a sheet: continue yesterday's day session or start a new one; null = cancelled */
function nightSheet(cfg: DailyCfg, yesterday: string, today: string): Promise<"keep" | "new" | null> {
  return new Promise((resolve) => {
    let done = false;
    const pick = (answer: "keep" | "new") => {
      done = true;
      close();
      resolve(answer);
    };
    const close = openModal(
      t("Which journal day?"),
      h(
        "div",
        { class: "form" },
        h("p", { class: "hint" }, t("The day switches at {at}.", { at: cfg.switchAt })),
        h("p", { class: "hint" }, t("Yesterday is {name}.", { name: yesterday })),
      ),
      [
        button(t("Cancel"), () => close()),
        button(t("New day session ({name})", { name: today }), () => pick("new")),
        button(t("Continue {name}", { name: yesterday }), () => pick("keep"), "primary"),
      ],
      () => {
        if (!done) resolve(null);
      },
    );
  });
}
