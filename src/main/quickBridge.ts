// Link to the quick launcher window (src/quick/index.ts) via Tauri events: a send arrives as quick-submit and is
// resolved here to a session – the bar's targets (kind "bar", spec 2.3, planning in barTargets.ts), a session
// without a file yet (kind "tab") or a plain target (active, session, new) – then model, thinking and the message
// go to it. ui.bar.showMain decides whether the main window comes forward; after the send, quick-sent tells the
// bar which session the send actually went to (its "last" target). A call from the bar uses the same resolution
// (openQuickTarget) without showing this window, see quickCall.ts.
import { emit } from "@tauri-apps/api/event";
import { api, BarCfg, QuickSubmit, QuickTarget } from "../shared/api";
import { cleanBar } from "../shared/barTarget";
import { errMsg, toast } from "../shared/dom";
import { withFiles, withScreenText } from "../shared/format";
import { t } from "../shared/i18n";
import { PENDING_PREFIX } from "../shared/pendingSessions";
import type { SessionTab } from "./sessionTab";
import { activate, nameNewSession, openSession } from "./sessions";
import { state } from "./state";
import { barDayPlan, barNewPlan, barTabPlan, type BarFail, type BarPlan } from "./barTargets";

/** The target a quick send went to, for the bar's "last" mode (spec 2.3); the key may already be the file key */
export interface QuickSent {
  /** Settings key "<hostId>|<path>" or "<hostId>|new-…" (session without a file yet) */
  key: string;
  hostId: string;
  path?: string;
  cwd: string;
  /** Session name shown in the bar */
  title: string;
  /** true = this send created the session */
  created: boolean;
}

/** Tell the quick bar which session is active (for the target "Current session") */
export function broadcastActive() {
  const tab = state.active;
  emit("main-active", tab ? { hostId: tab.hostId, path: tab.sessionPath, title: tab.title } : null).catch(() => {});
}

/** Readable text of a resolution failure (spec 2.3: a toast instead of a crash) */
function failText(fail: BarFail): string {
  switch (fail) {
    case "noProject":
      return t("The day target needs a project – pick one in the settings (Quick launcher).");
    case "projectMissing":
      return t("The project of the bar target is gone – pick another one in the settings (Quick launcher).");
    case "noHost":
      return t("No host configured");
    case "tabUnknown":
      return t("That session is gone – pick a target in the bar again.");
    case "pickTarget":
      return t("Choose a session in the bar first.");
  }
}

/** Open a planned target: an existing session by its key (open tab, placeholder or file), else create it */
async function openPlanned(plan: BarPlan): Promise<{ tab: SessionTab; created: boolean }> {
  if (plan.key) {
    const open = state.tabs.get(plan.key);
    if (open) {
      activate(open);
      return { tab: open, created: false };
    }
    const rest = plan.key.slice(plan.hostId.length + 1);
    const tab = rest.startsWith(PENDING_PREFIX)
      ? await openSession(plan.hostId, null, plan.cwd, plan.name || t("Session"), undefined, plan.subproject, rest)
      : await openSession(plan.hostId, rest, plan.cwd, plan.name || t("Session"));
    return { tab, created: false };
  }
  const tab = await openSession(
    plan.hostId,
    null,
    plan.cwd,
    plan.name || t("New session"),
    plan.preset,
    plan.subproject,
  );
  if (plan.name) await nameNewSession(tab, plan.name);
  return { tab, created: true };
}

/** Resolve the bar's target (standard or alternative, spec 2.3) and open its session */
async function openBarTarget(q: QuickTarget, bar: BarCfg): Promise<{ tab: SessionTab; created: boolean }> {
  const target = (q.slot === "alternative" ? bar.alternative : bar.standard) ?? bar.standard;
  const base = {
    target,
    projects: state.config.projects ?? [],
    hosts: state.config.hosts,
    presets: state.config.presets ?? [],
    uiPreset: state.config.ui.defaultPreset,
  };
  if (target.mode === "day") {
    const r = await barDayPlan({
      ...base,
      metas: state.config.sessionMeta ?? {},
      loadSessions: (hostId) => api.listSessions(hostId).catch(() => []),
      now: new Date(),
      date: q.date,
      night: q.night,
    });
    if (!r.ok) throw new Error(failText(r.fail));
    return openPlanned(r.plan);
  }
  if (target.mode === "new") {
    const r = barNewPlan({ ...base, naming: state.config.ui.sessionNaming });
    if (!r.ok) throw new Error(failText(r.fail));
    return openPlanned(r.plan);
  }
  if (target.mode === "pick") throw new Error(failText("pickTarget"));
  // "last": the bar resolves the session it last used itself (kind "session"/"tab"); arriving here falls back
  return openPlain({ kind: "new" });
}

/** The plain targets: the active session, a session file, or a new session in the given folder */
async function openPlain(q: QuickTarget): Promise<{ tab: SessionTab; created: boolean }> {
  if (q.kind === "active" && state.active) {
    const tab = state.active;
    activate(tab);
    return { tab, created: false };
  }
  if (q.kind === "session" && q.hostId && q.path) {
    const open = state.tabs.get(`${q.hostId}|${q.path}`);
    if (open) {
      activate(open);
      return { tab: open, created: false };
    }
    return {
      tab: await openSession(q.hostId, q.path, q.cwd || "~", q.title || ""),
      created: false,
    };
  }
  const hostId = q.hostId ?? state.config.hosts[0]?.id;
  if (!hostId) throw new Error(t("No host configured"));
  const cwd = q.cwd || state.config.hosts.find((x) => x.id === hostId)?.defaultDir || "~";
  return { tab: await openSession(hostId, null, cwd, t("New session")), created: true };
}

/**
 * Open the session a message from the quick bar goes to (spec 2.3): the bar's standard or alternative target, a
 * session without a file yet (kind "tab") or a plain target. No model or preset is changed here, and this window
 * is not shown – a call from the bar sends through it as well (quickCall.ts).
 */
export async function openQuickTarget(q: QuickTarget): Promise<{ tab: SessionTab; created: boolean }> {
  if (q.kind === "bar") return openBarTarget(q, cleanBar(state.config.ui.bar));
  if (q.kind === "tab") {
    const r = barTabPlan(q.key ?? "", state.config.sessionMeta ?? {});
    if (!r.ok) throw new Error(failText(r.fail));
    return openPlanned(r.plan);
  }
  return openPlain(q);
}

/** Message from the quick bar: open the target session, set model/thinking, send, show the main window */
export async function handleQuick(q: QuickSubmit) {
  // a normal send shows the main window (ui.bar.showMain, default on); calls and collections never do (P7/P8)
  if (cleanBar(state.config.ui.bar).showMain) await api.showMain();
  const { tab, created } = await openQuickTarget(q.target);
  if (!tab.alive) return;
  if (tab.detached) {
    // no live process to ask: model and thinking level go with the run in the background (and stay for the session)
    if (q.model) tab.model = { provider: q.model.provider, id: q.model.id, name: q.model.id };
    if (q.thinking) tab.thinkingLevel = q.thinking;
    if (q.preset || q.model || q.thinking) {
      tab.presetId = q.preset ?? "";
      tab.saveChoice();
    }
  } else if (q.preset) {
    // a preset brings its own model and thinking level; the session keeps them (see SessionTab.saveChoice)
    await tab.setPreset(q.preset).catch((e) => toast(`${t("Preset")}: ${errMsg(e)}`, "err"));
  } else {
    if (q.model)
      await tab.setModel(q.model.provider, q.model.id).catch((e) => toast(`${t("Model")}: ${errMsg(e)}`, "err"));
    if (q.thinking) await tab.setThinking(q.thinking).catch((e) => toast(`${t("Thinking")}: ${errMsg(e)}`, "err"));
  }
  tab.readNext = true; // auto read (Settings → Voice: "answers to quick bar messages")
  await tab.send(withFiles(withScreenText(q.text, q.ocr), q.files ?? []), q.images);
  // the bar remembers this target as "last" (spec 2.3); after the send the key may have moved to the file key
  const sent: QuickSent = {
    key: tab.key,
    hostId: tab.hostId,
    path: tab.sessionPath ?? undefined,
    cwd: tab.cwd,
    title: tab.title,
    created,
  };
  emit("quick-sent", sent).catch(() => {});
}
