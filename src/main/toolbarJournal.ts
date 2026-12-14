// The 📓 button next to the π brand in the toolbar (index.html): opens the day session (journal) of the default
// journal project, like the webapp's journal button (webapp/client/src/views/journal.ts) and the
// quick bar's "day" target – the find-or-create itself is barTargets.ts ensureDailySession, shared with both.
//
// Night rule (decision): the toolbar does NOT ask. It reads the night answer of this device from localStorage
// under the same key the quick bar uses (barPick.nightStoreKey over daily.nightKey – both windows share the
// origin, so an answer given in the quick bar applies here too). Without a stored answer and with the rule "ask",
// the silent daily default applies: dailyDate suggests yesterday, and that suggestion is used – no dialog, nothing
// stored (journalDay is pure and tested in toolbarJournal.test.ts).
//
// The project that carries the default flag (Project.journalDefault, ticked in the project dialog;
// src/shared/journalDefault.ts) always comes first – also while a session of another project is active. Without a
// default: the active session's project when it has day sessions, else the only day project, else a small
// choice dialog (like the webapp's pickJournal). Every failure lands as a toast; nothing is overwritten.
// The DOM-free pure part stays importable without a live window (toolbarJournal.test.ts): the session actions
// (openSession, nameNewSession, activate in sessions.ts) are loaded on demand.
import type { Project, SessionMeta } from "../shared/api";
import { $, errMsg, h, openModal, toast } from "../shared/dom";
import { cleanNightAnswer, nightStoreKey } from "../shared/barPick";
import { cleanDaily, dailyDate, dailyName, nightKey } from "../shared/daily";
import { defaultJournalProject } from "../shared/journalDefault";
import { t } from "../shared/i18n";
import { isPendingKey } from "../shared/pendingSessions";
import { mainOf } from "../shared/subprojects";
import { ensureDailySession } from "./barTargets";
import { state } from "./state";

/**
 * The journal day of the toolbar button (pure, tested): the day dailyDate works out for the project's settings –
 * the stored night answer of this device counts, and when the rule wants to ask and nothing is stored, the silent
 * default (dailyDate suggests the previous day) is used without a question and without storing anything.
 */
export function journalDay(now: Date, cfg: Parameters<typeof dailyDate>[1], hasYesterday = true): Date {
  let answer: string | null = null;
  try {
    answer = cleanNightAnswer(localStorage.getItem(nightStoreKey(nightKey(now, cfg.switchAt))));
  } catch {
    /* a storage that cannot be read counts as no answer */
  }
  return dailyDate(now, cfg, answer ?? undefined, hasYesterday).date;
}

/** Projects that have day sessions on (Project.daily); a session of any of them uses its own project */
function journalProjects(): Project[] {
  return (state.config.projects ?? []).filter((p) => !!p.daily);
}

/** Wire the 📓 button of the toolbar (id btn-today-journal, index.html – btn-journal is the composer's journal-mode toggle, journalMode.ts); call once at startup */
export function wireToolbarJournal(): void {
  $("btn-today-journal").addEventListener("click", () => openTodaySession());
}

/** The 📓 button click: find the project, work out the day, open the session (errors as toast) */
export function openTodaySession(): void {
  void (async () => {
    try {
      const project = await pickProject();
      if (!project) return;
      await openDay(project);
    } catch (e) {
      toast(errMsg(e), "err");
    }
  })();
}

/**
 * The project of the 📓 button: the default journal project (Project.journalDefault) always wins – the button means
 * "today's journal", whatever session is open. Without a default: the active session's project if it has day
 * sessions, else the only day project, else a choice.
 */
async function pickProject(): Promise<Project | null> {
  const def = defaultJournalProject(state.config.projects);
  if (def) return def;
  const at = state.active;
  if (at) {
    // loaded on demand: subprojects.ts reaches the session list and the chat view (module head)
    const { projectForSession } = await import("./subprojects");
    const p = projectForSession(at.hostId, at.cwd, at.key);
    const projects = state.config.projects ?? [];
    if (p && (mainOf(projects, p) ?? p).daily) return p;
  }
  const list = journalProjects();
  if (list.length === 1) return list[0];
  if (!list.length) {
    toast(t("No project with day sessions – set one in the project dialog."));
    return null;
  }
  // several day projects and no active session: a small choice, like the webapp's pickJournal
  return new Promise<Project | null>((resolve) => {
    let done = false;
    const pick = (p: Project) => {
      done = true;
      close();
      resolve(p);
    };
    const body = h(
      "div",
      { class: "form" },
      ...list.map((p) => h("button", { class: "btn", onclick: () => pick(p) }, p.name)),
    );
    const close = openModal(
      t("Journal"),
      body,
      [h("button", { class: "btn", onclick: () => close() }, t("Cancel"))],
      () => {
        if (!done) resolve(null);
      },
    );
  });
}

/** Find the day session of the project (shared find-or-create) and open it as a tab */
async function openDay(p: Project): Promise<void> {
  const { openSession, nameNewSession } = await import("./sessions");
  const { metaOf } = await import("./sessionGroups");
  const projects = state.config.projects ?? [];
  const main = mainOf(projects, p) ?? p;
  const hostId = main.hostId ?? state.config.hosts[0]?.id;
  if (!hostId) throw new Error(t("No host configured"));
  const dir = (main.dir ?? "").trim();
  if (!dir) throw new Error(t("The project has no folder. Set one in the project dialog."));
  const cfg = cleanDaily(p.daily ?? main.daily); // a subproject's day sessions live in its main project
  const name = dailyName(cfg.pattern, journalDay(new Date(), cfg));
  if (!name.trim()) throw new Error(t("The day session has no name. Check the pattern in the project dialog."));
  const found = await ensureDailySession(
    { hostId, cwd: dir, name, subproject: p.id === main.id ? undefined : p.id },
    {
      // freshly queried, no catch on purpose: a list that cannot be read must not look like "no day session yet"
      list: (hid) => apiList(hid),
      metas: () => state.config.sessionMeta ?? {},
      project: p,
      projects,
      tabs: (hid) => {
        const prefix = `${hid}|`;
        return [...state.tabs.values()]
          .filter((tab) => tab.key.startsWith(prefix))
          .map((tab) => ({ key: tab.key, meta: metaOf(tab.key) }));
      },
      create: async (req) => {
        const tab = await openSession(req.hostId, null, req.cwd, req.name, undefined, req.subproject);
        if (!tab.alive) throw new Error(t("Pi could not be started in {dir}", { dir: req.cwd || "~" }));
        await nameNewSession(tab, req.name);
        return { key: tab.key, path: tab.sessionPath ?? "", name: req.name, pending: !tab.sessionPath };
      },
    },
  );
  openFound(found, hostId, dir);
}

/** Pi's session list of a host, fetched fresh (the same call quickBridge.daySession makes) */
async function apiList(hostId: string) {
  const { api } = await import("../shared/api");
  return api.listSessions(hostId);
}

/** The found or created day session: an open tab is activated, otherwise it is opened like a placeholder row */
async function openFound(
  found: { key: string; path: string; name: string; pending: boolean },
  hostId: string,
  dir: string,
) {
  const { openSession, activate } = await import("./sessions");
  const { metaOf } = await import("./sessionGroups");
  const open = state.tabs.get(found.key);
  if (open) {
    activate(open);
    return;
  }
  const meta: SessionMeta = metaOf(found.key);
  await openSession(
    hostId,
    found.pending || isPendingKey(found.key) ? null : found.path,
    meta.cwd || dir,
    found.name,
    undefined,
    meta.subproject,
    found.pending ? found.key : undefined,
  );
}
