// Link to the quick launcher window (src/quick/index.ts) via Tauri events.
import { emit } from "@tauri-apps/api/event";
import { api, QuickSubmit, QuickTarget } from "../shared/api";
import { cleanBar } from "../shared/barTarget";
import { errMsg, toast } from "../shared/dom";
import { withFiles, withScreenText } from "../shared/format";
import { t } from "../shared/i18n";
import { resolveBarTarget } from "./barTargets";
import type { SessionTab } from "./sessionTab";
import { activate, openSession } from "./sessions";
import { state } from "./state";

/** Tell the quick bar which session is active (for the target "Current session") */
export function broadcastActive() {
  const tab = state.active;
  emit("main-active", tab ? { hostId: tab.hostId, path: tab.sessionPath, title: tab.title } : null).catch(() => {});
}

/**
 * The open session a target of the bar stands for: opens it, or creates a new one. "bar" and "tab" targets are
 * resolved by barTargets.ts (day session, new session, last session); the older kinds work as before.
 */
export async function resolveQuickTarget(target: QuickTarget): Promise<SessionTab> {
  if (target.kind === "bar" || target.kind === "tab") return resolveBarTarget(target);
  if (target.kind === "active" && state.active) {
    activate(state.active);
    return state.active;
  }
  if (target.kind === "session" && target.hostId && target.path) {
    const open = state.tabs.get(`${target.hostId}|${target.path}`);
    if (open) {
      activate(open);
      return open;
    }
    return openSession(target.hostId, target.path, target.cwd || "~", target.title || "");
  }
  const hostId = target.hostId ?? state.config.hosts[0]?.id;
  if (!hostId) throw new Error(t("No host configured"));
  const cwd = target.cwd || state.config.hosts.find((x) => x.id === hostId)?.defaultDir || "~";
  return openSession(hostId, null, cwd, t("New session"));
}

/** The target a session is reachable by from now on: tells the bar where its message really went (mode "last") */
function sentTarget(tab: SessionTab): QuickTarget {
  const base = { hostId: tab.hostId, cwd: tab.cwd, title: tab.title };
  return tab.sessionPath ? { kind: "session", path: tab.sessionPath, ...base } : { kind: "tab", key: tab.key, ...base };
}

/** How a message from the bar is carried out (see `handleQuick`) */
export interface QuickOpts {
  /** Show the main window first; default `ui.bar.showMain` */
  showMain?: boolean;
  /** A failure shows the main window although it was not shown first (default true; calls stay in the background) */
  raiseOnFail?: boolean;
  /** Send to this session instead of resolving the target (a call keeps the session its first message found) */
  tab?: SessionTab;
  /** Called with the session before the message goes to it (a call hooks into it so it hears the answer) */
  onTab?: (tab: SessionTab) => void;
  /** Read the answer aloud here, as "Answers to quick bar messages" says (default true; a call reads it in the bar) */
  readAloud?: boolean;
}

/**
 * Message from the quick bar: open the target session, set model/thinking, send, show the main window. The window is
 * shown first unless "Show the main window after sending" is off (ui.bar.showMain) or the caller says otherwise
 * (`opts.showMain`, for sends that must stay in the background); a failure shows it anyway, so the message about
 * it is seen (`opts.raiseOnFail: false` for a call, which reports the failure to the bar instead). Afterwards the
 * event "quick-sent" carries the target the message really went to.
 * (A failure is reported by `reportQuickFailure`, which gives the text back to the bar.)
 */
export async function handleQuick(q: QuickSubmit, opts: QuickOpts = {}) {
  const show = opts.showMain ?? cleanBar(state.config.ui.bar).showMain;
  if (show) await api.showMain();
  try {
    await deliver(q, opts);
  } catch (e) {
    if (!show && opts.raiseOnFail !== false) await api.showMain().catch(() => {});
    throw e;
  }
}

/**
 * A message from the bar could not be carried out: say why, and tell the bar (`quick-failed` with the id of the send)
 * so it puts the text and attachments back instead of losing them.
 */
export function reportQuickFailure(q: QuickSubmit, err: unknown) {
  toast(errMsg(err), "err");
  if (q.id) emit("quick-failed", { id: q.id }).catch(() => {});
}

async function deliver(q: QuickSubmit, opts: QuickOpts) {
  const tab = opts.tab ?? (await resolveQuickTarget(q.target));
  opts.onTab?.(tab);
  // a session whose Pi has ended cannot take the message; say so instead of dropping it silently
  if (!tab.alive) throw new Error(t("This session is not running."));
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
  tab.readNext = opts.readAloud !== false; // auto read (Settings → Voice: "answers to quick bar messages")
  await tab.send(withFiles(withScreenText(q.text, q.ocr), q.files ?? []), q.images);
  // the bar's mode "last" goes to the session this message really went to (also a new one, maybe without a file yet)
  if (!tab.readOnly) emit("quick-sent", sentTarget(tab)).catch(() => {});
}
