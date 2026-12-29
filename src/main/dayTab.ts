// Open a journal day for the toolbar or the Quick Bar. Share the actual tab, including startup failures,
// but leave pinning to the toolbar and the requirement for a writable session to the sender.
import { api, type Project } from "../shared/api";
import { t } from "../shared/i18n";
import { pendingIdOf } from "../shared/pendingSessions";
import { ensureDailySession, runExclusive, type DailyRequest, type DailySession } from "./barTargets";
import type { SessionTab } from "./sessionTab";
import { state } from "./state";

/** A successful lock fallback shows history without Pi. Background followers are alive even without an RPC handle. */
export function currentDayTab(key: string, tab: SessionTab): boolean {
  return tab.key === key && state.tabs.get(key) === tab && (tab.alive || !!tab.readOnly);
}

export function requireDayTab(key: string, tab: SessionTab): SessionTab {
  if (currentDayTab(key, tab)) return tab;
  if (tab.key !== key || state.tabs.get(key) !== tab) throw new Error(t("This session is gone."));
  throw new Error(t("Pi could not be started in {dir}", { dir: tab.cwd || "~" }));
}

interface OpenDay extends DailySession {
  tab: SessionTab;
}

export async function openDayTab(req: DailyRequest, project: Project): Promise<OpenDay> {
  const config = state.config;
  const { activate, nameNewSession, openSession } = await import("./sessions");
  const checkProject = () => {
    if (state.config !== config || !config.projects?.includes(project))
      throw new Error(t("The chosen project no longer exists"));
  };
  checkProject();
  const result = await ensureDailySession<OpenDay>(req, {
    project,
    projects: config.projects ?? [],
    list: (hostId) => api.listSessions(hostId),
    metas: () => config.sessionMeta ?? {},
    tabs: (hostId) =>
      [...state.tabs.keys()]
        .filter((key) => key.startsWith(`${hostId}|`))
        .map((key) => ({ key, meta: config.sessionMeta?.[key] ?? {} })),
    // Different project folders or names can resolve to the same file. Only share opens for day targets.
    open: (found) =>
      runExclusive(`day-tab|${found.key}`, async () => {
        checkProject();
        const { key, path, pending, name } = found;
        const existing = state.tabs.get(key);
        if (existing) {
          activate(requireDayTab(key, existing));
          return { ...found, tab: existing };
        }
        const meta = config.sessionMeta?.[key];
        const tab = await openSession(
          req.hostId,
          pending ? null : path,
          meta?.cwd || req.cwd,
          name,
          undefined,
          meta?.subproject,
          pendingIdOf(key),
          "day",
        );
        return { ...found, tab: requireDayTab(key, tab) };
      }),
    create: async ({ hostId, cwd, name, preset, subproject }) => {
      checkProject();
      const tab = await openSession(hostId, null, cwd, name, preset, subproject, undefined, "day");
      const key = tab.key;
      checkProject();
      requireDayTab(key, tab);
      await nameNewSession(tab, name);
      return { key, path: tab.sessionPath ?? "", name, pending: !tab.sessionPath, tab };
    },
  });
  checkProject();
  requireDayTab(result.key, result.tab);
  return result;
}
