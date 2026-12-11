// Data the chat reads besides Pi: the session organisation (meta_get / meta_set_session – SessionMeta fields model,
// thinking, preset, planMode, chatMode, contextMode, temperature, name …), the shared settings of the admin
// (app_config_get: presets, quick actions) and the chat settings of the user (default view, answer style, auto
// scroll, background), saved with the user's own settings on the server.
import type { SessionNaming } from "@shared/sessionNames";
import type { ChatMode, ModelPreset, Project, QuickAction, SessionGroup, SessionMeta } from "@shared/api";
import { cleanQuickActions } from "@shared/quickActions";
import { invoke } from "../bridge";
import { loadSharedConfig, sharedConfig as loadedConfig } from "../sharedConfig";
import { saveSettings, settings } from "../state";

export interface MetaView {
  sessionMeta: Record<string, SessionMeta>;
  projects: Project[];
  groups: SessionGroup[];
}

export async function loadMeta(): Promise<MetaView> {
  const v = await invoke<Partial<MetaView>>("meta_get");
  return { sessionMeta: v.sessionMeta ?? {}, projects: v.projects ?? [], groups: v.groups ?? [] };
}

/**
 * Change some fields of a session's metadata and keep all others (name, colour, group … belong to other views):
 * read the entry fresh, apply the patch (undefined deletes a field), write the whole entry back.
 */
export async function patchSessionMeta(key: string, patch: Partial<Record<keyof SessionMeta, unknown>>): Promise<SessionMeta> {
  const cur = { ...((await loadMeta()).sessionMeta[key] ?? {}) } as Record<string, unknown>;
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined || v === null || v === "") delete cur[k];
    else cur[k] = v;
  }
  await invoke("meta_set_session", { key, meta: Object.keys(cur).length ? cur : null });
  return cur as SessionMeta;
}

// ------------------------------------------------------------------ shared settings (admin)

export interface SharedConfig {
  presets: ModelPreset[];
  quickActions: QuickAction[];
}

/** Presets (only those with a name and something to set) and the quick actions of kind "command" (from the cached
 * shared settings of ../sharedConfig.ts, which reloads them when an admin saves) */
export async function sharedConfig(): Promise<SharedConfig> {
  const c = loadedConfig() ?? (await loadSharedConfig());
  return {
    presets: (c?.presets ?? []).filter((p) => p && p.id && p.name && (p.model || p.thinking)),
    // shell scripts need a terminal: the webapp has none
    quickActions: cleanQuickActions(c?.quickActions).filter((a) => a.kind === "command"),
  };
}

// ------------------------------------------------------------------ the user's chat settings

export type AnswerMode = "short" | "normal" | "technical";
export type AutoScroll = "auto" | "always" | "off";

export interface ChatSettings {
  /** View of sessions without their own (desktop ui.chatMode) */
  chatMode?: ChatMode;
  /** Answer style hint appended to each message (desktop ui.answerMode) */
  answerMode?: AnswerMode;
  autoScroll?: AutoScroll;
  /** Send messages as runs in the background by default (desktop ui.background) */
  background?: boolean;
  /** Preset new sessions start with (id of a shared preset), "" = Pi's default */
  defaultPreset?: string;
  /** How new sessions are named: own name (default) or date and time (src/shared/sessionNames.ts) */
  sessionNaming?: SessionNaming;
}

export function chatSettings(): ChatSettings {
  return settings() as ChatSettings;
}

export function saveChatSettings(patch: ChatSettings): Promise<void> {
  return saveSettings(patch as Parameters<typeof saveSettings>[0]);
}
