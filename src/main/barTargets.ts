// Bar targets in the main window: turns a QuickTarget of kind "bar" (standard or alternative target of ui.bar) or "tab"
// into an open session. The decision is made by the pure planBarTarget (src/shared/barResolve.ts); this file collects
// the facts (open tabs, placeholders, the host's session list), carries the plan out (open or create the session) and
// tells why a target does not work. Resolutions run one after another, so two messages in a row cannot create two
// day sessions.
import { api, type QuickTarget } from "../shared/api";
import { type BarError, type BarPlan, type PlanInput, planBarTarget } from "../shared/barResolve";
import { cleanBar } from "../shared/barTarget";
import { errMsg, toast } from "../shared/dom";
import { t } from "../shared/i18n";
import type { SessionTab } from "./sessionTab";
import { activate, nameNewSession, openSession } from "./sessions";
import { state } from "./state";

/** The reason a target does not work, as a message that says what to do */
export function barErrorText(reason: BarError): string {
  switch (reason) {
    case "no-host":
      return t("No host configured");
    case "host-gone":
      return t("The host of the bar target no longer exists. Choose another project in Settings → PiBar.");
    case "project-gone":
      return t("The project of the bar target no longer exists. Choose another one in Settings → PiBar.");
    case "day-no-project":
      return t("The bar target needs a project for the day session. Choose one in Settings → PiBar.");
    case "pick":
      return t("Choose a session in the bar first.");
    case "no-alternative":
      return t("The alternative target is switched off in Settings → PiBar.");
    default:
      return t("The bar sent a target that cannot be used.");
  }
}

/** Facts for the plan from the state of the main window */
function planInput(target: QuickTarget, sessions?: PlanInput["sessions"]): PlanInput {
  const ui = state.config.ui;
  return {
    target,
    bar: cleanBar(ui.bar),
    projects: state.config.projects ?? [],
    hosts: state.config.hosts,
    presetIds: (state.config.presets ?? []).map((p) => p.id),
    tabs: [...state.tabs.values()].map((x) => ({
      key: x.key,
      hostId: x.hostId,
      cwd: x.cwd,
      sessionPath: x.sessionPath,
      newId: x.newId,
      title: x.title,
      pendingName: x.pendingName,
    })),
    metas: state.config.sessionMeta ?? {},
    sessions,
    now: new Date(),
    naming: ui.sessionNaming === "timestamp" ? "timestamp" : "manual",
  };
}

/** Carry out a plan that is final (not "need-sessions") */
async function carryOut(plan: Exclude<BarPlan, { act: "need-sessions" }>): Promise<SessionTab> {
  switch (plan.act) {
    case "error":
      throw new Error(barErrorText(plan.reason));
    case "use-tab": {
      const tab = [...state.tabs.values()].find((x) => x.key === plan.key);
      if (!tab) throw new Error(t("The session of the bar target is not open any more."));
      activate(tab);
      return tab;
    }
    case "open-file":
      return openSession(plan.hostId, plan.path, plan.cwd, plan.title);
    case "open-placeholder":
      return openSession(
        plan.hostId,
        null,
        plan.cwd,
        plan.title || t("New session"),
        undefined,
        undefined,
        plan.pendingId,
      );
    case "create": {
      if (plan.notice === "tab-gone") toast(t("The last session of the bar was not found – started a new one."));
      const tab = await openSession(
        plan.hostId,
        null,
        plan.cwd,
        plan.name || t("New session"),
        plan.preset,
        plan.subproject,
      );
      // named like in the "New session" dialog: Pi keeps the name, PiBar keeps it as its own name right away
      if (plan.name) await nameNewSession(tab, plan.name);
      return tab;
    }
  }
}

/** Resolutions wait for each other (see the head of this file) */
let queue: Promise<unknown> = Promise.resolve();

/**
 * The open session a bar or tab target stands for; finds it, or creates it when this is the first message to it.
 * Throws an Error with a message for the user when the target cannot be used (deleted project, no host, …).
 */
export function resolveBarTarget(target: QuickTarget): Promise<SessionTab> {
  const run = async () => {
    let plan = planBarTarget(planInput(target));
    if (plan.act === "need-sessions") {
      // the day session may exist as a file that PiBar has not opened (created on the phone, or in an earlier run)
      const hostId = plan.hostId;
      const sessions = await api.listSessions(hostId).catch((e) => {
        const host = state.config.hosts.find((x) => x.id === hostId)?.name ?? hostId;
        throw new Error(t("Could not load the sessions of {host}: {error}", { host, error: errMsg(e) }));
      });
      plan = planBarTarget(planInput(target, sessions));
    }
    // a second "need-sessions" cannot happen: the list is given now
    return plan.act === "need-sessions" ? carryOut({ act: "error", reason: "bad-target" }) : carryOut(plan);
  };
  const result = queue.then(run);
  queue = result.catch(() => {});
  return result;
}
