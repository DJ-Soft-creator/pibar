// Shared state of the main window. All modules read and write through `state`.
import { api, AppConfig, SearchHit, SessionInfo } from "../shared/api";
import { errMsg, toast } from "../shared/dom";
import { t } from "../shared/i18n";
import type { SessionTab } from "./sessionTab";
import { notifyConfigSaved, prepareConfigSave } from "./configSync";

export interface HostStatus {
  state: "ok" | "err" | "busy";
  error?: string;
}

export const state = {
  /** Settings (loaded in index.ts, saved with saveConfig) */
  config: undefined as unknown as AppConfig,
  /** Session list per host (from Pi's session folder) */
  sessionsByHost: new Map<string, SessionInfo[]>(),
  hostStatus: new Map<string, HostStatus>(),
  /** Open sessions, key: SessionTab.key ("<hostId>|<sessionPath>") */
  tabs: new Map<string, SessionTab>(),
  /** Same sessions by Pi process handle (for events from the Rust core) */
  tabsByHandle: new Map<number, SessionTab>(),
  /** Session shown in the chat area */
  active: null as SessionTab | null,
  /**
   * Search in the left column (src/main/search.ts): the query filters the list, the hits are sessions whose messages
   * contain it. `pending` counts the hosts still answering.
   */
  search: {
    query: "",
    hits: new Map<string, SearchHit[]>(),
    pending: 0,
    /** The shown hosts have answered for this query (no answer pending) */
    done: true,
    error: "",
  },
};

// Queue operations, not snapshots: a save requested during a staged write must see its final outcome.
let saves: Promise<void> = Promise.resolve();

function enqueueSave<T>(write: () => Promise<T>): Promise<T> {
  const result = saves.then(write);
  // Only the queue recovers here. The caller still receives its own error.
  saves = result.then(
    () => {},
    () => {},
  );
  return result;
}

async function writeLiveConfig() {
  prepareConfigSave();
  await api.saveConfig(state.config);
  notifyConfigSaved();
}

export function saveConfigStrict() {
  return enqueueSave(writeLiveConfig);
}

/** Stage a private write at the head of the queue. A null commit skips the save entirely. */
export function saveConfigChange(stage: (draft: AppConfig) => (() => boolean) | null): Promise<boolean> {
  return enqueueSave(async () => {
    const draft = structuredClone(state.config);
    const commit = stage(draft);
    if (!commit) return false;
    const staged = { draft, at: Date.now() };
    prepareConfigSave(staged);
    await api.saveConfig(draft);
    if (!commit()) {
      // IPC cannot be cancelled. Restore current settings on disk before releasing the queue, never in memory.
      await writeLiveConfig();
      return false;
    }
    notifyConfigSaved(staged);
    return true;
  });
}

export async function saveConfig() {
  try {
    await saveConfigStrict();
  } catch (e) {
    toast(`${t("Settings not saved")}: ${errMsg(e)}`, "err");
  }
}
