// Journal buttons of the webapp session list (spec 2.8): 📓 opens – 📞 opens plus calls – the day session of the
// journal project(s), shown only while at least one project has `daily` (journalPlan.ts). Tap: the night question
// as a sheet if due (the answer lives in localStorage per device, key nightKey), then the day session is found
// with the same pure function as the desktop (src/shared/daily.ts findDailySession over the host's list_sessions
// data and the session metadata) or created like newSession.ts (project folder, subproject, name); the chat opens.
// The existing "read only / take over" lock applies when the desktop has the session open. 📞 arms the call: the
// chat starts it once open, and iOS-blocked starts get the big "Start call" button (chat.ts).
import { api, type DailyCfg, type Project, type SessionInfo } from "@shared/api";
import { h, openModal } from "@shared/dom";
import { cleanDaily, dailyDate, dailyName, findDailySession, ymd } from "@shared/daily";
import { t } from "@shared/i18n";
import { mainOf } from "@shared/subprojects";
import { invoke } from "../bridge";
import { openChat, state, type ChatTarget } from "../state";
import { button } from "../ui";
import { setStartOptions } from "./chatSession";
import { cleanNightAnswer, journalProjects, nightStoreKey } from "./journalPlan";
import { projects, splitKey, type MetaView } from "./sessionsData";
import { hostName } from "./sessionsRows";
import { actionSheet, run } from "./sessionsUi";

/** The chat target a 📞 tap armed; the chat takes it once it is open (takeArmedCall) */
let armed: ChatTarget | null = null;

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
  const icon = (label: string, text: string, call: boolean) =>
    h(
      "button",
      { type: "button", class: "icon-btn sl-head-btn", title: label, "aria-label": label, onclick: () => pickJournal(list, call) },
      text,
    );
  return [icon(t("Journal"), "📓", false), icon(t("Call in the day session"), "📞", true)];
}

/** One journal project goes straight in, several get a small choice */
function pickJournal(list: Project[], call: boolean) {
  if (list.length === 1 && list[0]) return void run(() => openDay(list[0]!, call));
  actionSheet(
    t("Journal"),
    list.map((p) => ({ label: p.name, desc: hostName(p.hostId), onSelect: () => openDay(p, call) })),
  );
}

/**
 * Open (and maybe call) the day session of a project: night rule and name (spec 2.2), find the session with
 * findDailySession or start a new one like newSession.ts, then openChat. run() turns a failure into a toast.
 */
async function openDay(p: Project, call: boolean) {
  const meta = await invoke<MetaView>("meta_get");
  const list = meta.projects;
  const main = mainOf(list, p) ?? p;
  const sessions = state.sessions.get(main.hostId) ?? (await api.listSessions(main.hostId));
  const plan = await dayPlan(p, sessions, meta.sessionMeta, list);
  if (!plan) return; // the night sheet was cancelled
  const found = findDailySession(sessions, meta.sessionMeta, p, list, plan.name);
  const info = found ? sessions.find((s) => splitKey(found.key).path === s.path) : undefined;
  let target: ChatTarget;
  if (found && info) {
    target = { hostId: main.hostId, hostName: hostName(main.hostId), path: info.path, cwd: info.cwd, title: plan.name };
  } else {
    // missing: like newSession.ts – the folder of the project, the subproject it belongs to, the day name
    target = { hostId: main.hostId, hostName: hostName(main.hostId), path: null, cwd: main.dir, title: plan.name };
    setStartOptions(target, { meta: p.parentId ? { name: plan.name, subproject: p.id } : { name: plan.name } });
  }
  if (call) armed = target;
  openChat(target);
}

/**
 * The journal day and name to use now (spec 2.2): the stored night answer of this device if there is one, the
 * night question only when yesterday's day session really exists, otherwise silently today.
 */
async function dayPlan(
  p: Project,
  sessions: SessionInfo[],
  metas: MetaView["sessionMeta"],
  list: Project[],
): Promise<{ date: string; name: string } | null> {
  const cfg = cleanDaily(p.daily);
  const now = new Date();
  let stored: "keep" | "new" | null = null;
  try {
    stored = cleanNightAnswer(localStorage.getItem(nightStoreKey(ymd(now))));
  } catch {
    /* private mode: asked again after the reload */
  }
  let r = dailyDate(now, cfg, stored);
  // "ask" only makes sense when yesterday's day session exists (src/shared/daily.ts dailyDate)
  if (r.ask && !findDailySession(sessions, metas, p, list, dailyName(cfg.pattern, r.date))) r = { date: ymd(now), ask: false };
  if (r.ask) {
    const answer = await nightSheet(cfg, r.date);
    if (!answer) return null;
    try {
      localStorage.setItem(nightStoreKey(ymd(now)), answer);
    } catch {
      /* until the reload */
    }
    r = dailyDate(now, cfg, answer);
  }
  return { date: r.date, name: dailyName(cfg.pattern, r.date) };
}

/** The night question as a sheet: continue yesterday's day session or start a new one; null = cancelled */
function nightSheet(cfg: DailyCfg, yesterday: string): Promise<"keep" | "new" | null> {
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
        h("p", { class: "hint" }, t("Yesterday is {name}.", { name: dailyName(cfg.pattern, yesterday) })),
      ),
      [
        button(t("Cancel"), () => close()),
        button(t("New day session ({name})", { name: dailyName(cfg.pattern, ymd(new Date())) }), () => pick("new")),
        button(t("Continue {name}", { name: dailyName(cfg.pattern, yesterday) }), () => pick("keep"), "primary"),
      ],
      () => {
        if (!done) resolve(null);
      },
    );
  });
}