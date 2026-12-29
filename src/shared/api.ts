// Interface to the Rust core: types and all invoke() calls (counterpart: src-tauri/src/lib.rs)
import type { UploadChunk } from "./upload";
import type { SessionWatch } from "./sessionSync";
import type { CallCfg } from "./callVad";
import { invoke } from "@tauri-apps/api/core";
import type { PiResult } from "./piProtocol";
import type { SessionOutline } from "./branches";
import type { SessionGroupBy, SessionSort } from "./sessionOrder";
import type { AppInfo, AppRequest, AppView } from "./appControl";
import type { ScreenGrant } from "./screenGrant";
import type { ScreenAction, ScreenMode, ScreenShot, ScreenStatus } from "./screenMode";

/** Answer of read_file_head, see src-tauri/src/files.rs */
export interface HeadVersion {
  /** The file lies in a Git repository */
  inGit: boolean;
  /** Content in HEAD; null if the file is not committed yet */
  text: string | null;
}

/** A session file with a message that contains the search text, see src-tauri/src/sessions.rs */
export interface SearchHit {
  path: string;
  /** Working folder of the session (from the file's header), so a hit opens without the session list */
  cwd: string;
  /** Name from Pi or the first own message; empty if the file has neither */
  title: string;
  /** Role of that message: "user", "assistant" or a tool result */
  role: string;
  /** Text around the match, JSON escapes removed */
  snippet: string;
}

/** File state recorded before a message, see src-tauri/src/snapshot.rs */
export interface SnapshotTaken {
  /** Root of the repository the session folder is in */
  repo: string;
  commit: string;
  /** Entry id of the own message this state belongs to (the state after its answer) */
  tag: string;
}

/** Files Pi changed after one own message, see src-tauri/src/sessions.rs */
export interface MessageTouches {
  /** Entry id of the message (stable across branches and compaction) */
  id: string;
  paths: string[];
}

/** One file that going back changes: "M" changed, "A" created (goes away), "D" deleted (comes back) */
export interface RewindChange {
  /** Relative to the repository root */
  path: string;
  status: "M" | "A" | "D";
}

/** What going back would restore, see src-tauri/src/snapshot.rs */
export interface RewindPreview {
  /** Repository root, null if the session folder is not in a Git repository */
  repo: string | null;
  /** Recorded state of that point, null if there is none */
  commit: string | null;
  changes: RewindChange[];
  /** Paths Pi changed that lie outside the repository */
  skipped: string[];
}

/** What going back restored, see src-tauri/src/snapshot.rs */
export interface RewindRestored {
  /** State before restoring (for the undo), "" when undoing itself */
  backup: string;
  restored: string[];
  deleted: string[];
  failed: string[];
}

/** Answer of list_dirs, see src-tauri/src/files.rs */
export interface DirListing {
  /** Resolved absolute path */
  path: string;
  /** Home folder of the host */
  home: string;
  dirs: string[];
}

export interface HostCfg {
  id: string;
  name: string;
  kind: "local" | "ssh";
  sshTarget: string;
  sshUser: string;
  sshPort: number | null;
  piCommand: string;
  defaultDir: string;
  useHerdr: boolean;
  /** Colour profile of the chat on this host, "" = the default from the settings */
  colorProfile: string;
  /** Model preset new sessions on this host start with (id from AppConfig.presets); empty = the default of the settings */
  defaultPreset?: string;
}

/** A reminder on a saved session */
export interface Reminder {
  /** Session key "<hostId>|<sessionPath>" */
  key: string;
  hostId: string;
  path: string;
  cwd: string;
  title: string;
  /** Due time (ms since epoch) */
  at: number;
  note: string;
  /** Notification already shown */
  fired: boolean;
}

/** Colours of one part of the chat; "" = keep what the theme does (see src/shared/colors.ts) */
export interface RoleColor {
  background?: string;
  text?: string;
}

/** Colours of thinking, tool calls, answers and own messages */
export interface ChatColors {
  thinking?: RoleColor;
  tools?: RoleColor;
  answer?: RoleColor;
  own?: RoleColor;
}

/** Colour profile of the chat: one set for the dark and one for the light theme, chosen per host */
export interface ColorProfile {
  id: string;
  name: string;
  dark?: ChatColors;
  light?: ChatColors;
}

/** Saved combination of model and thinking level; empty fields keep the session's value */
export interface ModelPreset {
  id: string;
  name: string;
  /** "<provider>/<model id>" */
  model: string;
  /** Pi thinking level, e.g. "high" */
  thinking: string;
}

/**
 * Limit of simultaneous prompts for one provider (the part before the "/" of "provider/model id"): "macmini" = 1,
 * "pc" = 2, a cloud provider = 4. `perUser` caps what one user may run at once at that provider. Managed by the
 * webapp's admin (app-config.json) and enforced by its queue, see src/shared/llmLimits.ts.
 */
export interface LlmLimit {
  provider: string;
  /** Prompts at the same time, all users together (1–99) */
  max: number;
  /** Prompts at the same time per user, below `max`; absent = only the total counts */
  perUser?: number;
}

/** Quick action button under the input, on the right (Rust: QuickActionCfg in config.rs) */
export interface QuickAction {
  id: string;
  /** Label of the button */
  name: string;
  /** "command": message/slash command to Pi · "shell": script in a new terminal tab */
  kind: "command" | "shell";
  text: string;
  /** Optional icon instead of the label (keys of QA_ICONS in shared/quickActions.ts); the name becomes the tooltip */
  icon?: string;
}

export type Theme = "auto" | "light" | "dark";
/** natural: text only · technical: collapsed thinking/tool cards · debug: cards open, live */
export type ChatMode = "natural" | "semi" | "technical" | "debug";
/** short: brief answers · normal: no hint · technical: as short as possible but with technical details */
export type AnswerMode = "short" | "normal" | "technical";

/** Dictation, read aloud and text improvement (Rust: VoiceCfg in config.rs) */
export interface VoiceCfg {
  stt: {
    /** "off", "api" (OpenAI-compatible) or "command" (local program, {file} = recording) */
    provider: "off" | "api" | "command";
    baseUrl: string;
    apiKey: string;
    model: string;
    language: string;
    command: string;
  };
  tts: {
    /** "system" (OS voice) or "api" (OpenAI-compatible) */
    provider: "system" | "api";
    baseUrl: string;
    apiKey: string;
    model: string;
    voice: string;
    /** Volume of the voice: 1 = normal loudness, up to 2 (loudness.ts); missing = 1 */
    volume?: number;
    /** "off", "quick" (answers to quick bar messages) or "all" */
    autoRead: "off" | "quick" | "all";
  };
  improve: {
    enabled: boolean;
    afterDictation: boolean;
    baseUrl: string;
    apiKey: string;
    model: string;
    /** empty = default prompt */
    prompt: string;
  };
  /** Call mode (src/shared/call.ts); missing in older settings */
  call?: CallCfg;
}

/** Where the bar sends: "day" the day session of a project, "last" the session the bar used last, "new" a new
 * session every time, "pick" choose in the bar (Rust: BarTargetCfg in config.rs) */
export interface BarTarget {
  mode: "day" | "last" | "new" | "pick";
  /** Project (also a subproject) the target uses; "day" needs one, "new" falls back to the first host's folder */
  projectId?: string;
  /** Preset for the new sessions of this target; empty = the project's, then the settings (presetForNewSession) */
  preset?: string;
}

/** Settings of the quick bar, `ui.bar` (Rust: BarCfg in config.rs, every field `#[serde(default)]`) */
export interface BarCfg {
  /** Where a message goes; the default { mode: "last" } is the behaviour of 2.0.0 */
  standard: BarTarget;
  /** Second target with its own ⇄ switch; null or absent = off (no switch in the bar) */
  alternative?: BarTarget | null;
  /** Collect notes and send them as one message after `minutes` of quiet */
  collect: { enabled: boolean; minutes: number };
  /** A normal send shows the main window (default on, as before); calls and collected sends never do */
  showMain: boolean;
  /** The bar stays open when it loses the focus (Esc and its shortcut still hide it) */
  pinned: boolean;
  /** Double tap that starts a call: a TapKey name of doubletap.rs, "off" = none */
  callTap: string;
}

/** Notification of a session or a project: "on" = notify even unseen, "off" = never; empty = as before */
export type NotifySetting = "on" | "off";

/** Name, pin, colour and group of a session */
export interface SessionMeta {
  name?: string;
  /**
   * Temporary name shown in the session tab bar only (double-click a tab to set it, sessionTabs.ts): it never
   * renames the session (no set_session_name, `name` stays); empty = the tab shows the normal name again.
   */
  tabName?: string;
  /**
   * Pinned as a tab in the session tab bar (the tack in the session list or the session menu, sessionTabs.ts); only
   * pinned sessions are in the bar, opening a session adds none. Survives a restart (a frozen tab until clicked).
   */
  tabPin?: boolean;
  /** Place of the tab in the session tab bar after a drag & drop (1 = first, sessionTabs.ts); unset = meta order */
  tabPos?: number;
  /** Context mode chosen for this session (see shared/contextMode.ts): "private", "public" or empty = Pi's default */
  contextMode?: "private" | "public";
  /** Sections the mode-guard extension leaves out in public mode, saved with the session */
  contextStripped?: string[];
  /** Distinguish an intentional /keep of every section from an older config's default empty Vec. */
  contextKeepAll?: boolean;
  pinned?: boolean;
  /** Colour name, see COLORS in src/shared/sessionColors.ts */
  color?: string;
  /** SessionGroup id */
  group?: string;
  /** Pi tools of this session: undefined = Pi's default, [] = none */
  tools?: string[];
  /** Model chosen for this session ("provider/model-id"); empty = Pi's model from the session file */
  model?: string;
  /** Thinking level chosen for this session; empty = as in the session file */
  thinking?: string;
  /** Model preset chosen for this session (id from AppConfig.presets); empty = own model and thinking level */
  preset?: string;
  /** "on"/"off": every message of this session runs in the background; empty = as in the settings */
  background?: string;
  /** Start time (ms since epoch) of the newest run in the background, 0 = none */
  backgroundAt?: number;
  /** Chat view of this session (see ChatMode); empty = as in the settings */
  chatMode?: ChatMode;
  /** Sampling temperature of this session (0–2, see shared/temperature.ts); absent = the model's default */
  temperature?: number;
  /**
   * Unread: set in the session menu or by a run that settled while nobody looked; it survives a restart and goes
   * away when the session is opened
   */
  unread?: boolean;
  /** Manual position in the list ("Own order", see sortRows in shared/sessionOrder.ts): higher = further down, 0 = not arranged yet */
  order?: number;
  /** Plan mode of this session (see shared/planMode.ts): read-only tools and a plan hint with each message */
  planMode?: boolean;
  /** Journal mode of this session (src/main/journalMode.ts): large editor, Enter = new line, ⌘Enter sends */
  journal?: boolean;
  /**
   * How many subagents of this session run at the same time: 1 = one after another, more = that many in parallel;
   * absent = the global setting (ui.subagentMode). See subagentLimit in src/shared/llmLimits.ts.
   */
  parallel?: number;
  /** Key of the parent session ("<hostId>|<sessionPath>") when this is a subagent session started by PiBar */
  parentKey?: string;
  /** Agent definition this subagent session runs as (src-tauri/src/agents.rs) */
  agentName?: string;
  /** Path of the agent's system prompt file on the host, applied again when the session is opened */
  agentPrompt?: string;
  /** Subproject (Project id) the session lies in, below its main project; empty = the main project itself */
  subproject?: string;
  /** The subagent rows under this session are folded away (src/main/subagents.ts) */
  kidsCollapsed?: boolean;
  /** The older versions under this session are folded away; saved on the family root (src/main/sessionVersions.ts) */
  versionsCollapsed?: boolean;
  /**
   * Working folder of a session without a file yet (key "<hostId>|new-…", src/shared/pendingSessions.ts): makes the
   * entry a persistent placeholder row. Removed when Pi saves the session (rekey in sessions.ts).
   */
  cwd?: string;
  /** Creation time (ms) of a session without a file yet: its placeholder row sorts and shows this */
  createdAt?: number;
  /** Last change of this entry (ms), for the webapp sync (src/shared/metaSync.ts); 0/absent = not stamped yet */
  updatedAt?: number;
  /**
   * Notify when this session is done: "on" = also while it was never open on the phone, "off" = no notification and
   * no sound; empty = the project's (subprojects inherit it, see PROJECT_SETTINGS), then ui.notifyDone
   */
  notify?: NotifySetting;
}

export interface SessionGroup {
  id: string;
  name: string;
  color: string;
  /** Closed when a block of the list shows it for the first time; then each block keeps its own state */
  collapsed: boolean;
  /** Last change (ms), for the webapp sync (src/shared/metaSync.ts) */
  updatedAt?: number;
}

/**
 * Prompt files for Pi's start (src/main/sessionTab.ts): `append` adds to Pi's own system prompt, `system` replaces it
 * (src/shared/projectPrompt.ts)
 */
export interface PromptFiles {
  append?: string | null;
  system?: string | null;
}

/**
 * Named project folder in the left column (src/main/projects.ts): sessions whose working folder lies in this folder
 * appear under the project, and a new session started from the project runs in this folder.
 */
export interface Project {
  id: string;
  name: string;
  /** Host the folder lives on */
  hostId: string;
  /** Folder of the project, "~/…" or absolute */
  dir: string;
  collapsed: boolean;
  /** Model preset new sessions here start with (id from AppConfig.presets; changeable in the dialog); empty = host, then settings */
  preset?: string;
  /**
   * Chat view its sessions start with: "natural", "semi", "technical" or "debug"; empty = as in the settings. A session that
   * was switched to another view in the header keeps its own.
   */
  view?: string;
  /**
   * Context mode its sessions start with (see shared/contextMode.ts): "private" or "public"; empty = as in the
   * settings. A session switched in the header keeps its own.
   */
  contextMode?: "private" | "public";
  /**
   * Project specification: part of Pi's system prompt in every session of the project (at each start of Pi,
   * src/shared/projectPrompt.ts); empty = none
   */
  spec?: string;
  /**
   * Pi's own system prompt in the project's sessions: unset = Pi's default (the specification is appended), "custom" =
   * `customPrompt` replaces it, "none" = only the specification (src/shared/projectPrompt.ts)
   */
  systemPrompt?: "custom" | "none";
  /** Own system prompt of the project, used with `systemPrompt` "custom" */
  customPrompt?: string;
  /**
   * Parent of a subproject (src/shared/subprojects.ts); unset = main project. A subproject has the host and folder of
   * its main project and takes sessions through SessionMeta.subproject
   */
  parentId?: string;
  /** Settings a subproject keeps for itself instead of inheriting them (ProjectSetting); unset = inherits all */
  own?: string[];
  /**
   * Own names of the session colours in this project (colour → 1–3 words, src/shared/sessionColors.ts); a colour
   * without one keeps the name of the settings (ui.sessionColorLabels)
   */
  colorLabels?: Record<string, string>;
  /** Colour of the project in the session list (a name of COLORS in src/shared/sessionColors.ts); unset = none */
  color?: string;
  /** Project folder a main project is filed in (src/shared/projects.ts projectUnits); unset = loose. Subprojects follow their main project */
  folder?: string;
  /** Position in the list (synced with the webapp; src/shared/projects.ts sortProjects); unset = after the arranged ones */
  order?: number;
  /** Last change (ms), for the webapp sync (src/shared/metaSync.ts) */
  updatedAt?: number;
  /** Day sessions of this project (src/shared/daily.ts); absent = no journal here. Not inherited by subprojects */
  daily?: DailyCfg;
  /**
   * This project is the default journal project: the 📓 button opens its day session (src/main/toolbarJournal.ts,
   * webapp/client/src/views/journal.ts, the decision is src/shared/journalDefault.ts). Only one project keeps the
   * flag; it is ticked in the project dialog while day sessions are on. Synced with the webapp like `daily`
   */
  journalDefault?: boolean;
  /** Notify when a session of this project is done; subprojects inherit it (PROJECT_SETTINGS), unset = the settings */
  notify?: NotifySetting;
}

/**
 * Colour and open/closed state of a project folder or host folder (src/shared/listFolders.ts), synced with the webapp.
 * Which projects or hosts lie in it stands at them (`Project.folder`, `HostPlace.folder`)
 */
export interface ListFolder {
  /** "p:<name>" = project folder, "h:<name>" = host folder */
  id: string;
  /** A name of COLORS in src/shared/sessionColors.ts; unset = none */
  color?: string;
  /** Unset = never opened or closed by hand (shown open) */
  collapsed?: boolean;
  /** Last change (ms), for the webapp sync (src/shared/metaSync.ts) */
  updatedAt?: number;
}

/**
 * Place of a host in the list (src/shared/listFolders.ts). Not part of HostCfg: the webapp's hosts belong to all of
 * its users, the arrangement to one user
 */
export interface HostPlace {
  /** Host id */
  id: string;
  /** Host folder; unset = loose */
  folder?: string;
  /** Position in the list; unset = after the arranged ones */
  order?: number;
  /** Last change (ms), for the webapp sync (src/shared/metaSync.ts) */
  updatedAt?: number;
}

/**
 * Deleted entries with the time of the deletion (ms), so the webapp sync can tell "deleted here" from "never seen"
 * (src/shared/metaSync.ts). Keys: session key, group id, project id, folder id, host id.
 */
export interface SyncTombstones {
  sessions: Record<string, number>;
  groups: Record<string, number>;
  projects: Record<string, number>;
  folders?: Record<string, number>;
  places?: Record<string, number>;
}

/** Quick start preset of the new-session dialog: name and fixed working folder */
export interface SessionPreset {
  name: string;
  dir: string;
}

/** How a project names its day sessions (Project.daily, src/shared/daily.ts); defaults: see DEFAULT_DAILY_* there */
export interface DailyCfg {
  /** Name of a day session; tokens YYYY, MM, DD, e.g. "YYYY-MM-DD_Journal" */
  pattern: string;
  /** Local time the journal day changes, "HH:MM" (00:00 … switchAt still belongs to the previous day) */
  switchAt: string;
  /** 00:00 … switchAt: "ask" once per night, "keep" yesterday's day session, "new" a session of today */
  night: "ask" | "keep" | "new";
}

export interface AppConfig {
  hosts: HostCfg[];
  sessionFolders: Record<string, string[]>;
  reminders: Reminder[];
  presets: ModelPreset[];
  voice: VoiceCfg;
  /** Key "<hostId>|<sessionPath>" */
  sessionMeta: Record<string, SessionMeta>;
  groups: SessionGroup[];
  /** Named project folders in the left column, below the hosts */
  projects?: Project[];
  /** Colour and open/closed state of the project folders and host folders */
  folders?: ListFolder[];
  /** Order and folders of the hosts in the list */
  places?: HostPlace[];
  /** Colour profiles of the chat (thinking, tool calls, answers, own messages) */
  colorProfiles?: ColorProfile[];
  /** Quick action buttons under the input, on the right (src/main/quickActions.ts) */
  quickActions?: QuickAction[];
  /** Deletions not to be undone by the webapp sync (src/shared/metaSync.ts) */
  syncDeleted?: SyncTombstones;
  ui: {
    /** "auto", "de" or "en" */
    language?: string;
    showTools: boolean;
    showThinking: boolean;
    selectedHost?: string;
    collapsedHosts?: string[];
    /** The host switcher above the list shows only the chosen row */
    hostTabsCollapsed?: boolean;
    /** Collapsed date or folder sections of the session list: "<hostId>|<date|folder>|<section>" */
    collapsedSections?: string[];
    /** Groups closed in a block of the list (host or project): "<block>|<group id>"; see sessionGroups.ts */
    groupCollapsed?: Record<string, boolean>;
    leftCollapsed?: boolean;
    rightCollapsed?: boolean;
    quickHotkey?: string;
    doubleTap?: string;
    /** "auto", "light" or "dark" */
    theme?: Theme;
    /** How much of Pi's work the chat shows */
    chatMode?: ChatMode;
    /** Answer style hint appended to each message */
    answerMode?: AnswerMode;
    /** Panel widths in pixels */
    leftWidth?: number | null;
    rightWidth?: number | null;
    /** Height of the file tree above the editor (percent of the right panel) */
    filesSplit?: number | null;
    /** Height of the terminal below the chat in pixels */
    termHeight?: number | null;
    /** The terminal shows the shell of the session you switch to (default on) */
    termFollowSession?: boolean;
    /** Every session gets a terminal tab of its own (default off: only the "+" button opens one) */
    termAutoOpen?: boolean;
    /** Git status in the file tree */
    showGit?: boolean;
    /** Time of each chat message */
    showTimes?: boolean;
    /** Notification when a session finishes while PiBar is in the background (default on) */
    notifyDone?: boolean;
    /** Sound when Pi is done (while PiBar is in the background), separate from the notification: see src/shared/notifySound.ts */
    notifySound?: "off" | "soft" | "custom";
    /** Own sound as a data URL (at most 1 MB) and its file name */
    notifySoundFile?: string;
    notifySoundName?: string;
    /** Volume of the sound, 0 … 1 (default 0.5) */
    notifySoundVolume?: number;
    /** Default for new sessions: preset id, or model "<provider>/<id>" plus thinking level ("" = Pi's default) */
    defaultPreset?: string;
    defaultModel?: string;
    defaultThinking?: string;
    /**
     * Default context mode of new sessions (Pi extension mode-guard): "private" or "public"; empty = the extension's
     * default. A project's mode and a session's own mode in its SessionMeta win over this.
     */
    defaultMode?: "private" | "public" | "";
    /** Auto scroll: "auto" (default, pauses when scrolling up), "always" (forced) or "off"; "on" = auto (older) */
    autoScroll?: "auto" | "always" | "off" | "on";
    /** File tree: only Markdown, HTML and images (default: all files) */
    filesDocsOnly?: boolean;
    /** Send messages as detached runs on the host by default ("in the background") */
    background?: boolean;
    /** How PiBar's subagent sessions run: "sequential" (one after another, default) or "parallel" (at the same time) */
    subagentMode?: "sequential" | "parallel";
    /** How many subagents of a session run at once (1 = one after another, MAX_PARALLEL = no limit); see subagentLimit */
    subagentLimit?: number;
    /** Last session shown per host (host id → session file or pending id "new-…"), so switching hosts brings it back */
    sessionByHost?: Record<string, string>;
    /** Colour profile for hosts without their own, "" = the theme's colours */
    colorProfile?: string;
    /** Session list: order and sections (src/shared/sessionOrder.ts) */
    sessionSort?: SessionSort;
    sessionGroup?: SessionGroupBy;
    /** View of the session list: everything, or only what I am working on (see listFilter.ts) */
    sessionFilter?: "all" | "active";
    /** Colour filter: colour names (COLORS in src/shared/sessionColors.ts) or "none"; empty = every colour */
    sessionColors?: string[];
    /** Own short descriptions of the session colours (colour name → label); empty = built-in colour name */
    sessionColorLabels?: Record<string, string>;
    /** Quick start presets at the top of the new-session dialog: up to 4, each with its own folder */
    sessionPresets?: SessionPreset[];
    /** How the "New session" dialog names a session: own name (default) or date and time (src/shared/sessionNames.ts) */
    sessionNaming?: "manual" | "timestamp";
    /** Text size of the whole window as a factor (1 = 100 %), see src/main/layout.ts */
    fontScale?: number;
    /** Font of both windows (id in FONTS, src/shared/fonts.ts); absent = the system font */
    font?: string;
    /** The quick bar: its target, the collector, pinning and the call double tap; absent = the defaults (cleanBar) */
    bar?: BarCfg;
  };
}

/** A commit of the Git history (src-tauri/src/gitlog.rs) */
export interface GitCommit {
  hash: string;
  short: string;
  author: string;
  /** Seconds since the epoch */
  time: number;
  refs: string;
  subject: string;
  unpushed: boolean;
}

export interface SessionInfo {
  path: string;
  id: string;
  cwd: string;
  timestamp: string;
  title: string;
  name: string | null;
  /** Session this one was branched from (Pi's fork), null = none */
  parent?: string | null;
  /** Session that started this one as a subsession (header `pibarParent` of the subsession extension), null = none */
  subParent?: string | null;
  /** Agent of a subsession, null = a general one */
  agent?: string | null;
  /** Last change of the file (last activity), seconds since the epoch; 0 = unknown */
  modified?: number;
}

/** A session copied into a new one (copy_session, src-tauri/src/sessions.rs copy) */
export interface CopiedSession {
  /** The new session file, in the folder of the original */
  path: string;
  /** Its new session id */
  id: string;
  /** Working folder, the same as the original's */
  cwd: string;
}

export interface FolderListing {
  folder: string;
  root: string;
  /** Markdown files relative to root; folders end with "/" */
  files: string[];
  /** The folder does not exist on the host */
  missing: boolean;
  error: string | null;
  /** Git status (only with ui.showGit): the repository of the folder ("" dir) and repositories in subfolders */
  git?: GitInfo[];
}

/** Branch, sync state with the upstream (as of the last fetch) and changed files */
export interface GitInfo {
  /** Repository folder relative to the listed folder, "" = the listed folder itself */
  dir: string;
  branch: string;
  upstream: string | null;
  /** Commits not pushed yet */
  ahead: number;
  /** Commits on the upstream not pulled yet */
  behind: number;
  /** Paths relative to the listed folder (folders end with "/"); code = porcelain "XY", e.g. " M", "??" */
  changes: { path: string; code: string }[];
}

export interface PiModel {
  id: string;
  name: string;
  provider: string;
  reasoning?: boolean;
  /** Context window in tokens */
  contextWindow?: number;
  /** What the model takes ("text", "image") as far as Pi knows, see shared/screenGrant.ts imageProblem */
  input?: string[];
}

/** An agent definition for subagent sessions (Rust: AgentInfo in agents.rs) */
export interface AgentInfo {
  name: string;
  description: string;
  /** Tool allowlist, null = Pi's default */
  tools: string[] | null;
  /** "provider/id" or a bare model id, "" = the parent session's model (resolveAgentModel in shared/subagents.ts) */
  model: string;
  /** Thinking level ("off" … "max") from the frontmatter, "" = none given */
  thinking: string;
  /** "user" (~/.pi/agent/agents) or "project" (.pi/agents) */
  source: string;
  /** Path of the definition on the host */
  path: string;
}

/** Slash command from Pi's get_commands: skill, prompt template or extension command */
export interface PiCommand {
  name: string;
  description?: string;
  /** "skill", "prompt" or "extension" */
  source?: string;
  location?: string;
  path?: string;
}

export interface PiResponse {
  type: "response";
  command: string;
  success: boolean;
  /** Typed per command by `api.pi` */
  data?: unknown;
  error?: string;
}

export interface QuickTarget {
  /** "bar": resolve the target from ui.bar (src/main/quickBridge.ts) · "tab": the session of a key in sessionMeta,
   * also one without a file yet · "active": the session in the foreground · "new": a new session · "session": a file */
  kind: "active" | "new" | "session" | "bar" | "tab";
  hostId?: string;
  path?: string;
  cwd?: string;
  title?: string;
  /** "bar": which of the two targets of ui.bar sends */
  slot?: "standard" | "alternative";
  /** "bar" with the mode "day": the journal day the message belongs to ("YYYY-MM-DD", local) */
  date?: string;
  /** "bar" with the mode "day": the night answer in effect that night ("keep"/"new"); absent = none stored */
  night?: "keep" | "new";
  /** "new": the project the new session starts in (chosen in the bar's dropdown) */
  projectId?: string;
  /** "tab": key of the session in AppConfig.sessionMeta ("<hostId>|<path>" or a pending "<hostId>|new-…") */
  key?: string;
}

export interface ModelInfo {
  provider: string;
  id: string;
  thinking: boolean;
  images: boolean;
}

export interface QuickSubmit {
  target: QuickTarget;
  /** null = keep the session's model */
  model: { provider: string; id: string } | null;
  /** null = keep the session's thinking level */
  thinking: string | null;
  /** Id of the chosen preset, null = model/thinking chosen individually */
  preset: string | null;
  text: string;
  images: { data: string; mimeType: string }[];
  /** Attached text files (go into the message as tagged blocks, format.ts withFiles) */
  files: { name: string; text: string }[];
  ocr: string | null;
  /**
   * Ids of collected notes that went with this message (collect.ts withCollected). The main window removes them
   * from the collector only after the send succeeded – `emit` is fire-and-forget, so the bar must never remove
   * them itself (rules 2a/2c).
   */
  taken?: string[];
  /** Screen access the user granted in the bar, applied before the message goes out (src/main/screenControl.ts) */
  screen?: ScreenGrant;
}

/** Status of the double-tap listener (src-tauri/src/doubletap.rs) */
export type DoubleTapStatus = "off" | "active" | "permission" | "error" | "unsupported";

/** An app that can open links or PDFs, see src-tauri/src/opener.rs */
export interface OpenApp {
  name: string;
  /** Absolute path of the .app bundle */
  path: string;
}

export const api = {
  showMain: () => invoke<void>("show_main"),
  setHotkey: (accel: string) => invoke<void>("set_hotkey", { accel }),
  /** Shortcut of the quick bar and why it could not be registered (null = registered) */
  hotkeyStatus: () => invoke<{ accel: string; error: string | null }>("hotkey_status"),
  /** Double tap of the bar (`ui.doubleTap`); returns the status code, see DoubleTapStatus */
  setDoubleTap: (key: string) => invoke<DoubleTapStatus>("set_double_tap", { key }),
  doubleTapStatus: () => invoke<DoubleTapStatus>("double_tap_status"),
  /**
   * Double tap that starts a call (`ui.bar.callTap`): validated and saved by Rust, which refuses a key the bar
   * already uses. Returns the stored key; a rejection reaches the caller instead of a default.
   */
  setCallTap: (key: string) => invoke<string>("set_call_tap", { key }),
  /** 📌 of the bar (`ui.bar.pinned`); returns the stored value */
  setBarPinned: (pinned: boolean) => invoke<boolean>("set_bar_pinned", { pinned }),
  /** Tell the Rust core the UI language (for its messages and the tray menu) */
  setLanguage: (lang: string) => invoke<void>("set_language", { lang }),
  quickResetPos: () => invoke<void>("quick_reset_pos"),
  listModels: (hostId: string) => invoke<ModelInfo[]>("list_models", { hostId }),
  /** Agent definitions of a host: ~/.pi/agent/agents plus the nearest .pi/agents above cwd (src-tauri/src/agents.rs) */
  listAgents: (hostId: string, cwd: string) => invoke<AgentInfo[]>("list_agents", { hostId, cwd }),
  /** Write an agent's system prompt to ~/.pibar/agent-prompts on the host; returns the absolute path */
  agentPromptFile: (hostId: string, path: string) => invoke<string>("agent_prompt_file", { hostId, path }),
  getConfig: () => invoke<AppConfig>("get_config"),
  saveConfig: (cfg: AppConfig) => invoke<void>("save_config", { cfg }),
  /** Problem with the settings file at start (damaged file reset, backup path), null = all fine */
  configLoadError: () => invoke<string | null>("config_load_error"),
  testHost: (hostId: string) => invoke<string>("test_host", { hostId }),
  listSessions: (hostId: string) => invoke<SessionInfo[]>("list_sessions", { hostId }),
  /** Delete session files (only paths inside Pi's sessions folder) */
  deleteSessions: (hostId: string, paths: string[]) => invoke<number>("delete_sessions", { hostId, paths }),
  /**
   * Copy a session into a new session of its own (whole history, new id, `name` as Pi's session name); the original
   * stays as it is
   */
  copySession: (hostId: string, path: string, name: string) =>
    invoke<CopiedSession>("copy_session", { hostId, path, name }),
  /**
   * tools: null = Pi's default, [] = no tools, otherwise an allowlist. A session another Pi holds (the webapp, lock
   * file on the host) fails with "session-locked:…" (src/shared/sessionLock.ts) unless `force` takes it over.
   */
  piOpen: (
    hostId: string,
    cwd: string,
    sessionPath?: string,
    tools?: string[] | null,
    prompts: PromptFiles = {},
    force = false,
    /** Screen mode of the session (src/main/screenControl.ts): the extension pibar-screen offers its tools only then */
    screen: ScreenMode = "off",
    /** Apps in the background (src/main/appControl.ts): the same for the extension pibar-apps */
    apps = false,
  ) =>
    invoke<number>("pi_open", {
      hostId,
      cwd,
      sessionPath: sessionPath ?? null,
      tools: tools ?? null,
      appendPrompt: prompts.append ?? null,
      systemPrompt: prompts.system ?? null,
      force,
      screen: screen === "off" ? null : screen,
      apps,
    }),
  /**
   * The project's prompt file on the host (src-tauri/src/agents.rs spec_file): own system prompt `lead`, agent prompt
   * file `base` of a subagent session, project specification `content`, in this order. Returns its path.
   */
  projectPromptFile: (hostId: string, key: string, lead: string, content: string, base?: string | null) =>
    invoke<string>("project_prompt_file", { hostId, key, lead, content, base: base ?? null }),
  piClose: (handle: number) => invoke<void>("pi_close", { handle }),
  /** Screen sharing (src-tauri/src/screen.rs): macOS permissions of PiBar; supported = false off macOS */
  screenStatus: () => invoke<ScreenStatus>("screen_status"),
  /** Ask macOS for Screen Recording ("capture") or Accessibility ("control") */
  screenRequestAccess: (kind: "capture" | "control") => invoke<void>("screen_request_access", { kind }),
  /** Install the extension pibar-screen on a host (Pi loads it on the next start of a session) */
  screenInstall: (hostId: string) => invoke<void>("screen_install", { hostId }),
  /** Carry out an approved request: hide PiBar, act, return the new screenshot (`showAfter`: PiBar comes back) */
  screenAct: (action: ScreenAction, hide: boolean, showAfter: boolean) =>
    invoke<ScreenShot>("screen_act", { action, hide, showAfter }),
  /** Bring PiBar back after it hid itself for screen actions */
  screenShow: () => invoke<void>("screen_show"),
  /** Red frame around the main display while Pi uses the screen (src-tauri/src/glow.rs) */
  screenGlow: (on: boolean) => invoke<void>("screen_glow", { on }),
  /** The run is over: PiBar comes back the way it stood before it hid itself for Pi */
  screenRestore: () => invoke<void>("screen_restore"),
  /** Apps in the background (src-tauri/src/apps.rs): macOS permissions of PiBar; supported = false off macOS */
  appsStatus: () => invoke<ScreenStatus>("apps_status"),
  /** Ask macOS for Accessibility */
  appsRequestAccess: () => invoke<void>("apps_request_access"),
  /** Install the extension pibar-apps on a host (Pi loads it on the next start of a session) */
  appsInstall: (hostId: string) => invoke<void>("apps_install", { hostId }),
  /** Running apps of this Mac */
  appsList: () => invoke<AppInfo[]>("apps_list"),
  /** The app Pi named (name or bundle id), running or installed */
  appsResolve: (name: string) => invoke<AppInfo>("apps_resolve", { name }),
  /** Look at or operate an app the user allowed; it stays in the background */
  appsAct: (action: AppRequest & { bundle: string }) => invoke<AppView>("apps_act", { action }),
  /** Mark in the menu bar: "screen" = "● Screen" while a session may see the screen, "apps" = "● Apps" while one may
   * operate apps, "call" = "● Call" while a call runs */
  indicator: (kind: "screen" | "apps" | "call", active: boolean) => invoke<void>("indicator_set", { kind, active }),
  /** What a Pi process wrote to stderr (tail) */
  piStderr: (handle: number) => invoke<string>("pi_stderr", { handle }),
  /** Diagnosis report for a host (Pi, environment, model config, reachability), see src-tauri/src/diag.rs */
  diagnose: (hostId: string, provider: string, model: string) =>
    invoke<string>("diagnose", { hostId, provider, model }),
  piCloseAll: () => invoke<void>("pi_close_all"),
  /** Send one message as a detached run on the host; returns the handle of the log stream (see SessionTab.bg) */
  bgStart: (
    hostId: string,
    cwd: string,
    session: string,
    prompt: string,
    provider?: string,
    modelId?: string,
    thinking?: string,
    tools?: string[] | null,
    publicMode = false,
    temperature?: number | null,
    prompts: PromptFiles = {},
    subsessionContext = "",
  ) =>
    invoke<number>("bg_start", {
      hostId,
      cwd,
      session,
      prompt,
      provider: provider ?? null,
      modelId: modelId ?? null,
      thinking: thinking ?? null,
      tools: tools ?? null,
      publicMode,
      subsessionContext,
      temperature: temperature ?? null,
      appendPrompt: prompts.append ?? null,
      systemPrompt: prompts.system ?? null,
    }),
  /** Install the temperature extension on a host (src-tauri/src/temp.rs); Pi loads it on the next session start */
  tempInstall: (hostId: string) => invoke<void>("temp_install", { hostId }),
  subsessionInstall: (hostId: string) => invoke<void>("subsession_install", { hostId }),
  /** Follow a run in the background that was started earlier (e.g. before PiBar was restarted) */
  bgFollow: (hostId: string, session: string) => invoke<number>("bg_follow", { hostId, session }),
  /** Is the session's run in the background still going? */
  bgRunning: (hostId: string, session: string) => invoke<boolean>("bg_running", { hostId, session }),
  /** What happened to an open session on the host since the last look (src/shared/sessionSync.ts) */
  sessionWatch: (hostId: string, path: string) => invoke<SessionWatch>("session_watch", { hostId, path }),
  /** Desktop: the session's Pi works on this file now (saved, fork, other branch) – its lock on the host follows */
  piSession: (hostId: string, handle: number, path: string) => invoke<void>("pi_session", { hostId, handle, path }),
  /** Stop the session's run in the background */
  bgStop: (hostId: string, session: string) => invoke<void>("bg_stop", { hostId, session }),
  /** Interactive shell in a pty (src-tauri/src/terminal.rs); returns the terminal id */
  termOpen: (hostId: string, cwd: string, cols: number, rows: number) =>
    invoke<number>("term_open", { hostId, cwd, cols, rows }),
  /** Keys and pasted text */
  termWrite: (id: number, data: string) => invoke<void>("term_write", { id, data }),
  termResize: (id: number, cols: number, rows: number) => invoke<void>("term_resize", { id, cols, rows }),
  termClose: (id: number) => invoke<void>("term_close", { id }),
  termCloseAll: () => invoke<void>("term_close_all"),
  /** `docsOnly`: only Markdown, HTML and images instead of all files */
  listFiles: (hostId: string, folders: string[], git = false, docsOnly = false) =>
    invoke<FolderListing[]>("list_files", { hostId, folders, git, docsOnly }),
  readFile: (hostId: string, path: string) => invoke<string>("read_file", { hostId, path }),
  /** Git history: commits of the repository of `dir`, or of `file` (name relative to `dir`) */
  gitLog: (hostId: string, dir: string, file?: string, limit = 200) =>
    invoke<GitCommit[]>("git_log", { hostId, dir, file: file ?? null, limit }),
  gitCommit: (hostId: string, dir: string, hash: string) =>
    invoke<{ message: string; files: { status: string; path: string }[] }>("git_commit", { hostId, dir, hash }),
  /** Diff of a file in a commit; `top`: path relative to the repository root, otherwise to `dir` */
  gitDiff: (hostId: string, dir: string, hash: string, path: string, top: boolean) =>
    invoke<string>("git_diff", { hostId, dir, hash, path, top }),
  /** Remember the files of the session folder as the state before a message; null if the folder is not in a Git
   * repository (src-tauri/src/snapshot.rs) */
  snapshotTake: (hostId: string, dir: string, sessionId: string, tag: string) =>
    invoke<SnapshotTaken | null>("snapshot_take", { hostId, dir, sessionId, tag }),
  /** Files Pi changed since that point of the session (`paths` as Pi named them), see src/main/rewindFiles.ts */
  rewindPreview: (hostId: string, dir: string, sessionIds: string[], tag: string, paths: string[]) =>
    invoke<RewindPreview>("rewind_preview", { hostId, dir, sessionIds, tag, paths }),
  /** Put those files back to the recorded state of that point; null if there is none */
  rewindRestore: (hostId: string, dir: string, sessionIds: string[], tag: string, paths: string[]) =>
    invoke<RewindRestored | null>("rewind_restore", { hostId, dir, sessionIds, tag, paths }),
  /** Undo a restore: the same files back to the state before it (`backup`) */
  rewindUndo: (hostId: string, dir: string, commit: string, paths: string[]) =>
    invoke<RewindRestored>("rewind_undo", { hostId, dir, commit, paths }),
  /** Files Pi changed, per own message of a session file (see src-tauri/src/sessions.rs) */
  sessionTouches: (hostId: string, path: string) => invoke<MessageTouches[]>("session_touches", { hostId, path }),
  /** Image of the file panel (png, jpeg, gif, webp) as base64; read only */
  readImage: (hostId: string, path: string) =>
    invoke<{ mimeType: string; data: string }>("read_image", { hostId, path }),
  /** File content in Git HEAD, for the diff view */
  readFileHead: (hostId: string, path: string) => invoke<HeadVersion>("read_file_head", { hostId, path }),
  writeFile: (hostId: string, path: string, content: string) => invoke<void>("write_file", { hostId, path, content }),
  /** Upload a file of any type (e.g. PDF) into a folder on the host; data is base64. Use uploadToHost
   * (src/shared/upload.ts): it sends big files in pieces (`chunk`).
   * false = the file exists and was kept; ask the user, then call again with overwrite. */
  uploadFile: (hostId: string, path: string, data: string, overwrite = false, chunk?: UploadChunk) =>
    invoke<boolean>("upload_file", { hostId, path, data, overwrite, chunk }),
  /** Download a file of any type from the host to this computer: Rust reads it and shows a native save dialog.
   * false = the user cancelled the dialog (src-tauri/src/lib.rs, files::download). */
  downloadFile: (hostId: string, path: string) => invoke<boolean>("download_file", { hostId, path }),
  createFile: (hostId: string, path: string) => invoke<void>("create_file", { hostId, path }),
  createDir: (hostId: string, path: string) => invoke<void>("create_dir", { hostId, path }),
  /** Delete a file or folder (with content) strictly inside the session folders `roots`; the UI asks twice */
  deletePath: (hostId: string, path: string, roots: string[]) => invoke<void>("delete_path", { hostId, path, roots }),
  /** Subfolders of a folder on the host, for the folder picker (src/main/folderPicker.ts) */
  /** User messages (entry ids) of session files, to find where branches part (src/shared/branches.ts) */
  sessionOutlines: (hostId: string, paths: string[]) => invoke<SessionOutline[]>("session_outlines", { hostId, paths }),
  /** Sessions of a host whose messages contain `query` (src/main/search.ts) */
  searchSessions: (hostId: string, query: string) => invoke<SearchHit[]>("search_sessions", { hostId, query }),
  /** Whole session file as JSONL text, for the export (src/main/sessionExport.ts, sessions::export) */
  readSessionFile: (hostId: string, path: string) => invoke<string>("read_session_file", { hostId, path }),
  /** Save text to this computer through a native save dialog; false = cancelled (src-tauri/src/lib.rs) */
  saveTextFile: (name: string, text: string) => invoke<boolean>("save_text_file", { name, text }),
  listDirs: (hostId: string, path: string, hidden = false) => invoke<DirListing>("list_dirs", { hostId, path, hidden }),
  /** Installed browsers ("web") or browsers + PDF viewers ("pdf") for the link picker (src-tauri/src/opener.rs) */
  openListApps: (kind: "web" | "pdf") => invoke<OpenApp[]>("open_list_apps", { kind }),
  /** Open a URL or file outside the WebView; null = system default app (src-tauri/src/opener.rs) */
  openExternal: (target: string, appPath: string | null) => invoke<void>("open_external", { target, appPath }),
  /** Screenshot: "region" (drag an area) or "screen"; null if cancelled */
  captureScreen: (mode: "region" | "screen") =>
    invoke<{ path: string; data: string; mimeType: string } | null>("capture_screen", { mode }),
  /** Recording (base64) → text with the dictation settings */
  transcribe: (data: string, mime: string) => invoke<string>("transcribe_audio", { data, mime }),
  /** Text → improved text by the second LLM */
  improveText: (text: string, prompt: string) => invoke<string>("improve_text", { text, prompt }),
  /** Text → speech (WAV or what the server sends, base64) through the API */
  speakText: (text: string) => invoke<{ data: string; mimeType: string }>("speak_text", { text }),
  /** POST to a desktop endpoint of the PiBar webapp through the Rust core (src-tauri/src/webapp.rs): status + body */
  webappRequest: (base: string, path: string, token: string, body?: string) =>
    invoke<{ status: number; body: string }>("webapp_request", { base, path, token, body: body ?? null }),

  /** Answer a dialog Pi asked for (extension_ui_request); Pi sends no response to it */
  piReply: (handle: number, msg: { id: string; value?: string; confirmed?: boolean; cancelled?: boolean }) =>
    invoke<void>("pi_reply", { handle, msg: { type: "extension_ui_response", ...msg } }),
  /** Send an RPC command to Pi; throws if success=false. The result type follows the command (piProtocol.ts). */
  async pi<K extends string>(handle: number, cmd: { type: K; [key: string]: unknown }): Promise<PiResult<K>> {
    const res = await invoke<PiResponse>("pi_send", { handle, cmd });
    if (!res.success) throw new Error(res.error || `Pi command ${res.command} failed`);
    return res.data as PiResult<K>;
  },
};
