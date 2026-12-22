// Link between the quick launcher window (src/quick/index.ts) and the main window. The bar only picks "standard
// or alternative" plus the journal day; this file knows the open tabs, the placeholder sessions and the settings,
// so it resolves a `kind: "bar"` message into one concrete session here (spec 2.3, section 1) and then sends.
// The planning and the find-or-create of a day session live in barTargets.ts. The resolution is exported
// (openBarTarget) so the call bridge (quickCall.ts, P7) sends a call into the same session a normal send would.
import { emit } from "@tauri-apps/api/event";
import { api, QuickSubmit } from "../shared/api";
import { cleanBar, defaultBar } from "../shared/barTarget";
import { errMsg, toast } from "../shared/dom";
import { withFiles, withScreenText } from "../shared/format";
import { t } from "../shared/i18n";
import { resolveChoice } from "../shared/presets";
import { grantScreen } from "./screenControl";
import { metaOf } from "./sessionGroups";
import type { SessionTab } from "./sessionTab";
import { activate, nameNewSession, openSession } from "./sessions";
import { state } from "./state";
import {
  ensureDailySession,
  planBar,
  planErrorText,
  splitKey,
  type BarPlan,
  type BarRequest,
  type BarSlot,
  type DailySession,
} from "./barTargets";

/** Tell the quick bar which session is active (for the target "Current session") */
export function broadcastActive() {
  const tab = state.active;
  emit("main-active", tab ? { hostId: tab.hostId, path: tab.sessionPath, title: tab.title } : null).catch(() => {});
}

/** Where a message really went, told to the bar after the send (the "last" mode and its name come from here) */
export interface QuickSent {
  slot: BarSlot;
  /** The mode of the target that sent ("day", "last", "new", "pick" or the kind of the old bar) */
  mode: string;
  hostId: string;
  /** Session file; "" while the session has no file yet */
  path: string;
  /** Key in AppConfig.sessionMeta, also of a session without a file */
  key: string;
  name: string;
  projectId?: string;
  /** This send created the session */
  created: boolean;
}

/** What the settings and the main window know about a `kind: "bar"` message */
function barRequest(q: QuickSubmit): BarRequest {
  const first = state.config.hosts[0];
  return {
    bar: state.config.ui.bar,
    slot: q.target.slot,
    from: {
      hostId: q.target.hostId,
      path: q.target.path,
      cwd: q.target.cwd,
      key: q.target.key,
      title: q.target.title,
    },
    date: q.target.date,
    night: q.target.night,
    projects: state.config.projects ?? [],
    fallback: { hostId: first?.id, dir: first?.defaultDir },
    naming: state.config.ui.sessionNaming === "timestamp" ? "timestamp" : "manual",
  };
}

/** Open tabs of a host with their meta: a tab holds the day session before the session list does */
function openTabs(hostId: string): { key: string; meta: ReturnType<typeof metaOf> }[] {
  const prefix = `${hostId}|`;
  return [...state.tabs.values()]
    .filter((tab) => tab.key.startsWith(prefix))
    .map((tab) => ({ key: tab.key, meta: metaOf(tab.key) }));
}

/** The session that failed to start: an error, not an empty send (rule 2b) */
function notAlive(tab: SessionTab): Error {
  return new Error(t("Pi could not be started in {dir}", { dir: tab.cwd || "~" }));
}

/** The day session of a "day" target: open tabs and placeholders first, then the session list, then a new session */
async function daySession(plan: Extract<BarPlan, { action: "day" }>): Promise<DailySession> {
  return await ensureDailySession(
    { hostId: plan.hostId, cwd: plan.cwd, name: plan.name, subproject: plan.subproject, preset: plan.preset },
    {
      // no catch on purpose: a list that cannot be read must not look like "no day session yet"
      list: (hostId: string) => api.listSessions(hostId),
      metas: () => state.config.sessionMeta ?? {},
      project: plan.project,
      projects: state.config.projects ?? [],
      tabs: openTabs,
      create: async (req) => {
        const tab = await openSession(req.hostId, null, req.cwd, req.name, req.preset, req.subproject);
        if (!tab.alive) throw notAlive(tab);
        await nameNewSession(tab, req.name);
        return { key: tab.key, path: tab.sessionPath ?? "", name: req.name, pending: !tab.sessionPath };
      },
    },
  );
}

/** Open the tab of a session key, or start it: a placeholder row keeps its key, folder and name */
async function tabSession(key: string): Promise<SessionTab> {
  const open = state.tabs.get(key);
  if (open) {
    activate(open);
    return open;
  }
  const { hostId, path, pending } = splitKey(key);
  if (!hostId) throw new Error(t("No host configured"));
  const meta = metaOf(key);
  const cwd = meta.cwd || state.config.hosts.find((x) => x.id === hostId)?.defaultDir || "~";
  if (pending && !meta.cwd) throw new Error(t("This session is gone."));
  return await openSession(
    hostId,
    pending ? null : path,
    cwd,
    meta.name || "",
    undefined,
    meta.subproject,
    pending ? key : undefined,
  );
}

/** Open the session of a "last"/"pick" target that already has a file */
async function chosenSession(plan: Extract<BarPlan, { action: "session" }>): Promise<SessionTab> {
  const open = state.tabs.get(`${plan.hostId}|${plan.path}`);
  if (open) {
    activate(open);
    return open;
  }
  return await openSession(plan.hostId, plan.path, plan.cwd, plan.title);
}

/** The day session that was found or created, as a tab (a session without a file keeps its placeholder key) */
async function dayTab(found: DailySession): Promise<SessionTab> {
  const open = state.tabs.get(found.key);
  if (open) {
    activate(open);
    return open;
  }
  const { hostId, pending } = splitKey(found.key);
  const meta = metaOf(found.key);
  const cwd = meta.cwd || state.config.hosts.find((x) => x.id === hostId)?.defaultDir || "~";
  return await openSession(
    hostId,
    pending ? null : found.path,
    cwd,
    found.name,
    undefined,
    meta.subproject,
    pending ? found.key : undefined,
  );
}

/** Message from the quick bar: resolve the target, open the session, set model/thinking, send, tell the bar */
export async function handleQuick(q: QuickSubmit) {
  // a normal send shows the main window (default on); the bar's setting can turn that off (spec 2.3). It happens
  // first, so the toast of a target that cannot send is visible where the user looks.
  const bar = cleanBar(state.config.ui.bar);
  if (q.target.kind !== "bar" || bar.showMain) await api.showMain();
  const { tab, sent } = await openTarget(q);
  // screen access granted in the bar; a problem is shown and the message still goes out
  const problem = await prepareTab(tab, q);
  if (problem) toast(problem, "err", 15000);
  tab.readNext = true; // auto read (Settings → Voice: "answers to quick bar messages")
  await tab.send(withFiles(withScreenText(q.text, q.ocr), q.files ?? []), q.images);
  // the bar learns the target that was really used, so its "last" target is the session that got the message
  // (a new session may have its file only now)
  const result: QuickSent = { ...sent, path: sent.path || (tab.sessionPath ?? ""), key: tab.key };
  emit("quick-sent", result).catch((e) => console.warn("quick-sent failed", e));
}

/** The model, thinking level and preset the bar shows go to the session, unless it has them already */
async function applyBarChoice(tab: SessionTab, q: Pick<QuickSubmit, "model" | "thinking" | "preset">) {
  const { model, thinking } = q.preset
    ? resolveChoice(state.config.presets ?? [], { preset: q.preset })
    : { model: q.model, thinking: q.thinking };
  const sameModel = !model || (tab.model?.provider === model.provider && tab.model?.id === model.id);
  if (sameModel && (!thinking || tab.thinkingLevel === thinking)) return; // the bar keeps its choice: mostly nothing to do
  if (tab.detached) {
    // no live process to ask: model and thinking level go with the run in the background (and stay for the session)
    if (model) tab.model = { provider: model.provider, id: model.id, name: model.id };
    if (thinking) tab.thinkingLevel = thinking;
    tab.presetId = q.preset ?? "";
    tab.saveChoice();
    return;
  }
  if (q.preset) {
    // a preset brings its own model and thinking level; the session keeps them (see SessionTab.saveChoice)
    await tab.setPreset(q.preset).catch((e) => toast(`${t("Preset")}: ${errMsg(e)}`, "err"));
    return;
  }
  if (model && !sameModel)
    await tab.setModel(model.provider, model.id).catch((e) => toast(`${t("Model")}: ${errMsg(e)}`, "err"));
  if (thinking && tab.thinkingLevel !== thinking)
    await tab.setThinking(thinking).catch((e) => toast(`${t("Thinking")}: ${errMsg(e)}`, "err"));
}

/**
 * Before a message or an utterance of the bar goes out: its model choice, then the screen access granted there.
 * Returns why the screen access did not work ("" = fine); the message goes out either way.
 */
export async function prepareTab(
  tab: SessionTab,
  q: Partial<Pick<QuickSubmit, "model" | "thinking" | "preset" | "screen">>,
): Promise<string> {
  await applyBarChoice(tab, { model: q.model ?? null, thinking: q.thinking ?? null, preset: q.preset ?? null });
  return q.screen ? await grantScreen(tab, q.screen) : "";
}

/**
 * Open the session a target points at, whatever its kind: the configured target (`bar`) or a session picked by hand
 * in the bar's dropdown. A send, a call and the collected notes all come through here, so a call goes to the session
 * the bar shows and not to the configured one.
 */
export async function openTarget(q: QuickSubmit): Promise<BarTargetOpen> {
  if (q.target.kind === "bar") return await openBarTarget(q);
  const tab = await openPicked(q);
  if (!tab.alive) throw notAlive(tab);
  const sent: QuickSent = {
    slot: "standard",
    mode: q.target.kind,
    hostId: tab.hostId,
    path: tab.sessionPath ?? "",
    key: tab.key,
    name: tab.title,
    created: q.target.kind === "new",
  };
  return { tab, sent };
}

/** The session picked by hand: a tab key, the current one, a session file, or a new one on a host or in a project */
async function openPicked(q: QuickSubmit): Promise<SessionTab> {
  const { kind, key, hostId, path, cwd, title, projectId } = q.target;
  if (kind === "tab" && key) return await tabSession(key);
  if (kind === "active" && state.active) {
    activate(state.active);
    return state.active;
  }
  if (kind === "session" && hostId && path)
    return await chosenSession({ action: "session", hostId, path, cwd: cwd || "~", title: title || "" });
  if (projectId) {
    // the same planning as a target "new session every time" of this project
    const plan = planBar({
      ...barRequest(q),
      slot: "standard",
      bar: { ...defaultBar(), standard: { mode: "new", projectId } },
    });
    if (plan.action === "error") throw new Error(planErrorText(plan.code));
    if (plan.action === "new")
      return await openSession(plan.hostId, null, plan.cwd, plan.title, plan.preset, plan.subproject);
  }
  const host = hostId ?? state.config.hosts[0]?.id;
  if (!host) throw new Error(t("No host configured"));
  const dir = cwd || state.config.hosts.find((x) => x.id === host)?.defaultDir || "~";
  return await openSession(host, null, dir, t("New session"));
}

/** The session a `kind: "bar"` target points at, and where a message sent there went */
export interface BarTargetOpen {
  tab: SessionTab;
  /** The target that was really used (the bar's "last" mode learns it from `quick-sent`) */
  sent: QuickSent;
}

/**
 * Open (or find) the session a `kind: "bar"` message points at (spec 2.3): the planning, the find-or-create of
 * the day session and the tab all live here, so the normal send (handleQuick) and the call bridge (quickCall.ts)
 * resolve the same target the same way. A step that fails throws – never a silent fallback to another session.
 */
export async function openBarTarget(q: QuickSubmit): Promise<BarTargetOpen> {
  const bar = cleanBar(state.config.ui.bar);
  const slot: BarSlot = q.target.slot === "alternative" ? "alternative" : "standard";
  const mode = (slot === "alternative" ? bar.alternative?.mode : bar.standard.mode) ?? "last";
  const plan = planBar(barRequest(q));
  if (plan.action === "error") throw new Error(planErrorText(plan.code));
  let tab: SessionTab;
  let sent: QuickSent;
  if (plan.action === "day") {
    const found = await daySession(plan);
    tab = await dayTab(found);
    sent = {
      slot,
      mode,
      hostId: splitKey(found.key).hostId,
      path: found.path,
      key: found.key,
      name: found.name,
      projectId: plan.project.id,
      created: !found.path,
    };
  } else if (plan.action === "new") {
    tab = await openSession(plan.hostId, null, plan.cwd, plan.title, plan.preset, plan.subproject);
    sent = {
      slot,
      mode,
      hostId: plan.hostId,
      path: tab.sessionPath ?? "",
      key: tab.key,
      name: tab.title,
      projectId: plan.projectId,
      created: true,
    };
  } else if (plan.action === "tab") {
    tab = await tabSession(plan.key);
    sent = {
      slot,
      mode,
      hostId: plan.hostId,
      path: splitKey(plan.key).path,
      key: plan.key,
      name: metaOf(plan.key).name ?? tab.title,
      projectId: plan.projectId,
      created: false,
    };
  } else {
    tab = await chosenSession(plan);
    sent = {
      slot,
      mode,
      hostId: plan.hostId,
      path: plan.path,
      key: tab.key,
      name: tab.title,
      projectId: plan.projectId,
      created: false,
    };
  }
  if (!tab.alive) throw notAlive(tab);
  return { tab, sent };
}
