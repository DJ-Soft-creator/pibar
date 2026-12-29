//! App settings: hosts, extra folders per session, reminders, UI options.
//! Stored as JSON in the app's config folder. New fields always get `#[serde(default)]`
//! so older config files keep loading.

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager};

use crate::i18n::tr;

#[derive(Clone, Serialize, Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct HostCfg {
    pub id: String,
    pub name: String,
    /// "local" or "ssh"
    pub kind: String,
    /// SSH target: alias from ~/.ssh/config or host name
    #[serde(default)]
    pub ssh_target: String,
    #[serde(default)]
    pub ssh_user: String,
    #[serde(default)]
    pub ssh_port: Option<u16>,
    /// Command that starts Pi (default: "pi")
    #[serde(default)]
    pub pi_command: String,
    /// Preselected folder for new sessions
    #[serde(default)]
    pub default_dir: String,
    /// Reserved: start Pi through herdr
    #[serde(default)]
    pub use_herdr: bool,
    /// Colour profile of the chat on this host (id from AppConfig.colorProfiles); empty = the default profile
    #[serde(default)]
    pub color_profile: String,
    /// Model preset new sessions on this host start with (id from AppConfig.presets); empty = the default of the settings
    #[serde(default)]
    pub default_preset: String,
}

/// A reminder on a saved session (managed by the UI, src/main/reminders.ts)
#[derive(Clone, Serialize, Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Reminder {
    /// Session key "<hostId>|<sessionPath>"
    pub key: String,
    pub host_id: String,
    pub path: String,
    #[serde(default)]
    pub cwd: String,
    #[serde(default)]
    pub title: String,
    /// Due time in milliseconds since the epoch
    pub at: i64,
    #[serde(default)]
    pub note: String,
    #[serde(default)]
    pub fired: bool,
}

/// Saved combination of model and thinking level for quick selection (managed by the UI,
/// src/main/settings.ts). Empty fields keep the session's current value.
#[derive(Clone, Serialize, Deserialize, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct ModelPreset {
    pub id: String,
    pub name: String,
    /// "<provider>/<model id>"
    #[serde(default)]
    pub model: String,
    /// Pi thinking level, e.g. "high"
    #[serde(default)]
    pub thinking: String,
}

/// Quick start preset of the new-session dialog: name and fixed working folder
#[derive(Clone, Serialize, Deserialize, Debug, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct SessionPreset {
    pub name: String,
    pub dir: String,
}

fn default_off() -> String {
    "off".into()
}

fn default_bar_mode() -> String {
    "last".into()
}

/// Where one target of the quick bar sends (cleaned in src/shared/barTarget.ts): the day session of a project,
/// the session the bar used last, a new session every time, or the one chosen in the bar
#[derive(Clone, Serialize, Deserialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct BarTargetCfg {
    /// "day", "last", "new" or "pick"; the default is the behaviour of 2.0.0
    #[serde(default = "default_bar_mode")]
    pub mode: String,
    /// Project (also a subproject) the target uses; empty = the default folder of the first host
    #[serde(default)]
    pub project_id: String,
    /// Model preset for the new sessions of this target; empty = the project's, then the settings
    #[serde(default)]
    pub preset: String,
}

impl Default for BarTargetCfg {
    fn default() -> Self {
        BarTargetCfg { mode: default_bar_mode(), project_id: String::new(), preset: String::new() }
    }
}

/// Collector of the quick bar: notes pile up and go as one message after `minutes` of quiet
#[derive(Clone, Serialize, Deserialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct CollectCfg {
    /// Off until the user turns it on (off = the behaviour of 2.0.0)
    #[serde(default)]
    pub enabled: bool,
    /// Minutes to wait after the last note of a target, 1 … 120
    #[serde(default = "default_collect_minutes")]
    pub minutes: u32,
}

fn default_collect_minutes() -> u32 {
    10
}

impl Default for CollectCfg {
    fn default() -> Self {
        CollectCfg { enabled: false, minutes: default_collect_minutes() }
    }
}

/// The quick bar (src/quick/): where it sends, the collector, pinning and the double tap that starts a call
#[derive(Clone, Serialize, Deserialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct BarCfg {
    /// Where a message goes; the default keeps the behaviour of 2.0.0
    #[serde(default)]
    pub standard: BarTargetCfg,
    /// Second target with its own switch; None or absent = off (no switch in the bar)
    #[serde(default)]
    pub alternative: Option<BarTargetCfg>,
    #[serde(default)]
    pub collect: CollectCfg,
    /// A normal send shows the main window (on = as before; calls and collected sends never do)
    #[serde(default = "yes")]
    pub show_main: bool,
    /// The bar stays open when it loses the focus
    #[serde(default)]
    pub pinned: bool,
    /// Double tap that starts a call: a TapKey name of doubletap.rs, "off" = none
    #[serde(default = "default_off")]
    pub call_tap: String,
    /// Fields a newer version of the UI writes that this struct does not know yet: kept as they are, so a save
    /// here does not drop them (UiPrefs itself has no `extra`)
    #[serde(flatten)]
    pub extra: serde_json::Map<String, serde_json::Value>,
}

impl Default for BarCfg {
    fn default() -> Self {
        BarCfg {
            standard: BarTargetCfg::default(),
            alternative: None,
            collect: CollectCfg::default(),
            show_main: true,
            pinned: false,
            call_tap: default_off(),
            extra: serde_json::Map::new(),
        }
    }
}

#[derive(Clone, Serialize, Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct UiPrefs {
    #[serde(default = "yes")]
    pub show_tools: bool,
    #[serde(default = "yes")]
    pub show_thinking: bool,
    /// UI language: "auto", "de" or "en"
    #[serde(default = "auto")]
    pub language: String,
    /// Selected host at the top left: "all" or a host id
    #[serde(default = "all")]
    pub selected_host: String,
    /// Hosts collapsed in the "All" view
    #[serde(default)]
    pub collapsed_hosts: Vec<String>,
    /// The host switcher above the list shows only the chosen row
    #[serde(default)]
    pub host_tabs_collapsed: bool,
    /// Collapsed date or folder sections of the session list: "<hostId>|<date|folder>|<section>"
    #[serde(default)]
    pub collapsed_sections: Vec<String>,
    /// Groups closed in a block of the session list (a host or a project): "<block>|<group id>" → true
    #[serde(default)]
    pub group_collapsed: HashMap<String, bool>,
    #[serde(default)]
    pub left_collapsed: bool,
    #[serde(default)]
    pub right_collapsed: bool,
    /// Shortcut for the quick launcher, e.g. "Alt+Shift+Space"
    #[serde(default = "default_hotkey")]
    pub quick_hotkey: String,
    /// Double-tap key: off, option, rightOption, command, rightCommand, control, shift
    #[serde(default = "default_double_tap")]
    pub double_tap: String,
    /// Remembered position of the quick bar (physical pixels), None = default spot
    #[serde(default)]
    pub quick_pos: Option<[i32; 2]>,
    /// Colour scheme: "auto" (follow the system), "light" or "dark"
    #[serde(default = "auto")]
    pub theme: String,
    /// Chat view: "natural" (text only), "semi" (text plus a closed tool list), "technical" (collapsed thinking/tool cards) or "debug" (cards open live)
    #[serde(default = "default_chat_mode")]
    pub chat_mode: String,
    /// Answer style hint sent with each message: "short", "normal" or "technical"
    #[serde(default = "default_answer_mode")]
    pub answer_mode: String,
    /// Width of the left and right panel in pixels, None = default
    #[serde(default)]
    pub left_width: Option<u32>,
    #[serde(default)]
    pub right_width: Option<u32>,
    /// Height of the file tree above the editor, in percent of the right panel; None = default
    #[serde(default)]
    pub files_split: Option<f64>,
    /// Height of the terminal below the chat in pixels; None = default
    #[serde(default)]
    pub term_height: Option<u32>,
    /// The terminal shows the shell of the session you switch to (off: it keeps the shell it is showing)
    #[serde(default = "yes")]
    pub term_follow_session: bool,
    /// Every session gets a terminal tab of its own (off: only when the "+" button opens one)
    #[serde(default)]
    pub term_auto_open: bool,
    /// Show the Git status (branch, unpushed commits, changed files) in the file tree
    #[serde(default)]
    pub show_git: bool,
    /// Show the time of each chat message
    #[serde(default)]
    pub show_times: bool,
    /// System notification when a session finishes while PiBar is in the background
    #[serde(default = "yes")]
    pub notify_done: bool,
    /// Sound when a session finishes while PiBar is in the background: "off", "soft" or "custom"
    #[serde(default)]
    pub notify_sound: String,
    /// Own sound as a data URL and its file name
    #[serde(default)]
    pub notify_sound_file: String,
    #[serde(default)]
    pub notify_sound_name: String,
    /// Volume of the sound, 0 … 1
    #[serde(default = "half")]
    pub notify_sound_volume: f64,
    /// Default for new sessions: a preset id, or a model "<provider>/<id>" with a thinking level; empty = Pi's default
    #[serde(default)]
    pub default_preset: String,
    #[serde(default)]
    pub default_model: String,
    #[serde(default)]
    pub default_thinking: String,
    /// Default context mode of new sessions (Pi extension mode-guard): "private", "public"; empty = the extension's
    /// default. A project (Project::context_mode) and a session's own mode win over this
    #[serde(default)]
    pub default_mode: String,
    /// Auto scroll of the chat: "auto" (pauses when scrolling up), "always" (forced) or "off"
    #[serde(default = "default_auto_scroll")]
    pub auto_scroll: String,
    /// File tree: only Markdown, HTML and images instead of all files
    #[serde(default)]
    pub files_docs_only: bool,
    /// Send messages as detached runs on the host by default ("in the background")
    #[serde(default)]
    pub background: bool,
    /// How PiBar's subagent sessions run: "sequential" (one after another) or "parallel" (at the same time)
    #[serde(default = "default_subagent_mode")]
    pub subagent_mode: String,
    /// Order of the session list: "activity" (last change), "created", "name" or "folder"
    #[serde(default = "default_session_sort")]
    pub session_sort: String,
    /// Sections of the session list: "none", "date" or "folder"
    #[serde(default = "default_session_group")]
    pub session_group: String,
    /// View of the session list: "all" or "active" (Pi is running, an answer is unread, or the session is open), see
    /// src/shared/listFilter.ts
    #[serde(default = "default_session_filter")]
    pub session_filter: String,
    /// Colour filter of the session list: colour names (COLORS in src/shared/sessionColors.ts) or "none"; empty = every colour
    #[serde(default)]
    pub session_colors: Vec<String>,
    /// Own short descriptions of the session colours (colour name → label, e.g. "red" → "Urgent"); empty = colour name
    #[serde(default)]
    pub session_color_labels: HashMap<String, String>,
    /// Last session shown per host (host id → session file), so switching hosts brings it back
    #[serde(default)]
    pub session_by_host: HashMap<String, String>,
    /// Colour profile for hosts without their own (id from AppConfig.colorProfiles); empty = theme colours
    #[serde(default)]
    pub color_profile: String,
    /// Quick start presets at the top of the new-session dialog: up to 4, each with its own folder
    #[serde(default)]
    pub session_presets: Vec<SessionPreset>,
    /// How the new-session dialog names a session: "manual" (own name, default) or "timestamp" (date and time)
    #[serde(default)]
    pub session_naming: String,
    /// Text size of the whole window as a factor (1 = 100 %, see `FONT_SCALES` in src/main/layout.ts)
    #[serde(default = "one")]
    pub font_scale: f64,
    /// Font of both windows (id in `FONTS`, src/shared/fonts.ts); empty = the system font
    #[serde(default)]
    pub font: String,
    /// The quick bar: its target, the collector, pinning and the double tap for a call. Missing in older config
    /// files; every field of it has a default too (`UiPrefs` has no `extra`, so a field left out here would be
    /// lost by the next save)
    #[serde(default)]
    pub bar: BarCfg,
}

pub fn default_auto_scroll() -> String {
    "auto".into()
}

pub fn default_subagent_mode() -> String {
    "sequential".into()
}

pub fn default_session_filter() -> String {
    "all".into()
}

pub fn default_session_sort() -> String {
    "activity".into()
}

pub fn default_session_group() -> String {
    "date".into()
}

pub fn default_chat_mode() -> String {
    "technical".into()
}

pub fn default_answer_mode() -> String {
    "normal".into()
}

pub fn default_double_tap() -> String {
    "option".into()
}

pub fn default_hotkey() -> String {
    "Alt+Shift+Space".into()
}

fn all() -> String {
    "all".into()
}

fn auto() -> String {
    "auto".into()
}

fn yes() -> bool {
    true
}

fn one() -> f64 {
    1.0
}

fn half() -> f64 {
    0.5
}

impl Default for UiPrefs {
    fn default() -> Self {
        UiPrefs {
            show_tools: true,
            show_thinking: true,
            language: auto(),
            selected_host: all(),
            collapsed_hosts: vec![],
            host_tabs_collapsed: false,
            collapsed_sections: vec![],
            group_collapsed: HashMap::new(),
            left_collapsed: false,
            right_collapsed: false,
            quick_hotkey: default_hotkey(),
            double_tap: default_double_tap(),
            quick_pos: None,
            theme: auto(),
            chat_mode: default_chat_mode(),
            answer_mode: default_answer_mode(),
            left_width: None,
            right_width: None,
            files_split: None,
            term_height: None,
            term_follow_session: true,
            term_auto_open: false,
            show_git: false,
            show_times: false,
            notify_done: true,
            notify_sound: String::new(),
            notify_sound_file: String::new(),
            notify_sound_name: String::new(),
            notify_sound_volume: 0.5,
            default_preset: String::new(),
            default_model: String::new(),
            default_thinking: String::new(),
            default_mode: String::new(),
            auto_scroll: default_auto_scroll(),
            files_docs_only: false,
            background: false,
            subagent_mode: default_subagent_mode(),
            session_sort: default_session_sort(),
            session_group: default_session_group(),
            session_filter: default_session_filter(),
            session_colors: vec![],
            session_color_labels: HashMap::new(),
            session_by_host: HashMap::new(),
            color_profile: String::new(),
            session_presets: vec![],
            session_naming: String::new(),
            font_scale: 1.0,
            font: String::new(),
            bar: BarCfg::default(),
        }
    }
}

/// Quick action button under the input, on the right (src/main/quickActions.ts): a command/message goes to Pi,
/// a shell script runs in a new terminal tab in the session's folder
#[derive(Clone, Serialize, Deserialize, Debug, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct QuickActionCfg {
    pub id: String,
    /// Label of the button
    pub name: String,
    /// "command" (message to Pi) or "shell" (script in the terminal)
    pub kind: String,
    /// The slash command/message or the script text
    pub text: String,
    /// Optional icon instead of the label (keys of QA_ICONS in src/shared/quickActions.ts)
    #[serde(skip_serializing_if = "String::is_empty")]
    pub icon: String,
}

/// Name, pin, colour and group of a session (managed by the UI, src/main/sessionGroups.ts)
#[derive(Clone, Serialize, Deserialize, Debug, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct SessionMeta {
    /// Own name; empty = Pi's name or first message
    pub name: String,
    pub pinned: bool,
    /// Colour name such as "blue", empty = none
    pub color: String,
    /// Id of a SessionGroup, empty = none
    pub group: String,
    /// Pi tools for this session (allowlist); None = Pi's default, empty = no tools
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tools: Option<Vec<String>>,
    /// Model chosen for this session, "<provider>/<model id>"; empty = Pi's model from the session file
    pub model: String,
    /// Thinking level chosen for this session; empty = as in the session file
    pub thinking: String,
    /// Model preset chosen for this session (id from AppConfig.presets); empty = own model and thinking level
    pub preset: String,
    /// "on": every message of this session runs in the background, "off": never, empty: as in the settings
    pub background: String,
    /// Start time of the newest run in the background (ms since epoch), 0 = none
    pub background_at: u64,
    /// Chat view of this session: "natural", "semi", "technical" or "debug"; empty = as in the settings or in its project
    pub chat_mode: String,
    /// Context mode (Pi extension mode-guard): "private", "public"; empty = Pi's default for new sessions
    pub context_mode: String,
    /// Sections the extension leaves out in public mode; applied again when the session is opened
    pub context_stripped: Vec<String>,
    /// Explicit empty strip set. A legacy empty Vec means use mode-guard's defaults.
    pub context_keep_all: bool,
    /// Manual position in the list ("Own order"): higher = further down, 0 = not arranged yet
    pub order: f64,
    /// Unread: set in the session menu or by a run that settled unseen. The row and the ✓ counters of the list keep
    /// the mark over a restart, until the session is opened
    pub unread: bool,
    /// Plan mode of this session (src/shared/planMode.ts): read-only tools and a plan hint with each message
    pub plan_mode: bool,
    /// Journal mode of this session (src/main/journalMode.ts): large editor, Enter = new line, ⌘Enter sends
    pub journal: bool,
    /// Sampling temperature of this session (0–2, Pi extension pibar-temperature); None = the model's default
    #[serde(skip_serializing_if = "Option::is_none")]
    pub temperature: Option<f64>,
    /// Key of the parent session ("<hostId>|<sessionPath>") when this is a subagent session started by PiBar
    pub parent_key: String,
    /// Agent definition this subagent session runs as (src-tauri/src/agents.rs), empty = none
    pub agent_name: String,
    /// Path of the agent's system prompt file on the host, applied again when the session is opened
    pub agent_prompt: String,
    /// The subagent rows under this session are folded away (src/main/subagents.ts)
    pub kids_collapsed: bool,
    /// Subproject (project id) the session lies in, below its main project; empty = the main project itself
    pub subproject: String,
    /// Last change (ms) for the webapp sync (src/shared/metaSync.ts), 0 = not stamped yet
    pub updated_at: u64,
    /// Fields the UI or the webapp add that this struct does not know (e.g. reminders set on the phone): kept as
    /// they are, so a save here does not drop them
    #[serde(flatten)]
    pub extra: serde_json::Map<String, serde_json::Value>,
}

/// User-defined group of sessions with a colour
#[derive(Clone, Serialize, Deserialize, Debug, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct SessionGroup {
    pub id: String,
    pub name: String,
    pub color: String,
    /// Closed when a block of the list shows it for the first time; then each block keeps its own state
    /// (`UiPrefs::group_collapsed`)
    pub collapsed: bool,
    /// Last change (ms) for the webapp sync (src/shared/metaSync.ts)
    pub updated_at: u64,
    /// Unknown fields (newer UI, webapp) are kept
    #[serde(flatten)]
    pub extra: serde_json::Map<String, serde_json::Value>,
}

/// Named project folder in the left column (managed by the UI, src/main/projects.ts): sessions whose working folder
/// lies in this folder appear under the project, and a new session started from the project runs in this folder.
#[derive(Clone, Serialize, Deserialize, Debug, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Project {
    pub id: String,
    pub name: String,
    /// Host the folder lives on
    pub host_id: String,
    /// Folder of the project, "~/…" or absolute
    pub dir: String,
    pub collapsed: bool,
    /// Fixed model preset for the sessions started here (id from AppConfig.presets); empty = the default of the
    /// settings
    pub preset: String,
    /// Chat view its sessions start with: "natural", "semi", "technical" or "debug"; empty = as in the settings. A session
    /// switched to another view in the header keeps its own (SessionMeta::chat_mode)
    pub view: String,
    /// Context mode its sessions start with (Pi extension mode-guard): "private", "public"; empty = the default of
    /// the settings (UiPrefs::default_mode). A session switched in the header keeps its own (SessionMeta::context_mode)
    pub context_mode: String,
    /// Project specification: part of Pi's system prompt of every session in the project (src/shared/projectPrompt.ts)
    pub spec: String,
    /// Pi's own system prompt in the project's sessions: empty = Pi's default (the specification is appended),
    /// "custom" = `custom_prompt` replaces it, "none" = only the specification (src/shared/projectPrompt.ts)
    pub system_prompt: String,
    /// Own system prompt of the project, used with `system_prompt` "custom"
    pub custom_prompt: String,
    /// Parent of a subproject (src/shared/subprojects.ts), empty = main project; a subproject has the host and
    /// folder of its main project and takes sessions through SessionMeta::subproject
    pub parent_id: String,
    /// Settings a subproject keeps for itself ("preset", "view", "contextMode", "systemPrompt", "spec") instead of
    /// inheriting them
    pub own: Vec<String>,
    /// Own names of the session colours in this project (colour → description); a colour without one keeps the
    /// name of the settings (UiPrefs::session_color_labels)
    pub color_labels: HashMap<String, String>,
    /// Last change (ms) for the webapp sync (src/shared/metaSync.ts)
    pub updated_at: u64,
    /// Unknown fields (newer UI, webapp) are kept
    #[serde(flatten)]
    pub extra: serde_json::Map<String, serde_json::Value>,
}

/// Colour and open/closed state of a project folder or host folder (src/shared/listFolders.ts)
#[derive(Clone, Serialize, Deserialize, Debug, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct ListFolder {
    /// "p:<name>" = project folder, "h:<name>" = host folder
    pub id: String,
    /// Colour name such as "blue", empty = none
    #[serde(skip_serializing_if = "String::is_empty")]
    pub color: String,
    /// None = never opened or closed by hand
    #[serde(skip_serializing_if = "Option::is_none")]
    pub collapsed: Option<bool>,
    /// Last change (ms) for the webapp sync (src/shared/metaSync.ts)
    pub updated_at: u64,
    /// Unknown fields (newer UI, webapp) are kept
    #[serde(flatten)]
    pub extra: serde_json::Map<String, serde_json::Value>,
}

/// Place of a host in the list (src/shared/listFolders.ts)
#[derive(Clone, Serialize, Deserialize, Debug, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct HostPlace {
    /// Host id
    pub id: String,
    /// Host folder, empty = loose
    #[serde(skip_serializing_if = "String::is_empty")]
    pub folder: String,
    /// Position in the list, None = after the arranged ones
    #[serde(skip_serializing_if = "Option::is_none")]
    pub order: Option<f64>,
    /// Last change (ms) for the webapp sync (src/shared/metaSync.ts)
    pub updated_at: u64,
    /// Unknown fields (newer UI, webapp) are kept
    #[serde(flatten)]
    pub extra: serde_json::Map<String, serde_json::Value>,
}

/// Deleted entries of the synced sections with the time of the deletion (ms), so the webapp sync can tell
/// "deleted here" from "never seen" (src/shared/metaSync.ts)
#[derive(Clone, Serialize, Deserialize, Debug, Default)]
#[serde(default)]
pub struct SyncTombstones {
    pub sessions: HashMap<String, u64>,
    pub groups: HashMap<String, u64>,
    pub projects: HashMap<String, u64>,
    pub folders: HashMap<String, u64>,
    pub places: HashMap<String, u64>,
}

/// Speech to text (dictation). Used by src-tauri/src/voice.rs.
#[derive(Clone, Serialize, Deserialize, Debug)]
#[serde(rename_all = "camelCase", default)]
pub struct SttCfg {
    /// "off", "api" (OpenAI-compatible /audio/transcriptions) or "command" (local program)
    pub provider: String,
    /// API base URL, e.g. "https://api.openai.com/v1"; empty = OpenAI
    pub base_url: String,
    pub api_key: String,
    /// e.g. "whisper-1", "gpt-4o-transcribe", "whisper-large-v3"
    pub model: String,
    /// Language hint such as "de"; empty = detect
    pub language: String,
    /// Local command; {file} is replaced by the recording, stdout is the text
    pub command: String,
}

impl Default for SttCfg {
    fn default() -> Self {
        SttCfg {
            provider: "off".into(),
            base_url: String::new(),
            api_key: String::new(),
            model: "whisper-1".into(),
            language: String::new(),
            command: String::new(),
        }
    }
}

/// Text to speech (read answers aloud)
#[derive(Clone, Serialize, Deserialize, Debug)]
#[serde(rename_all = "camelCase", default)]
pub struct TtsCfg {
    /// "system" (voice of the operating system) or "api" (OpenAI-compatible /audio/speech)
    pub provider: String,
    pub base_url: String,
    pub api_key: String,
    /// e.g. "gpt-4o-mini-tts", "tts-1"
    pub model: String,
    /// e.g. "alloy"; for "system" the name of a system voice (empty = default)
    pub voice: String,
    /// Volume of the voice: 1 = normal loudness, up to 2 (src/shared/loudness.ts)
    pub volume: f64,
    /// Read answers aloud automatically: "off", "quick" (answers to quick bar messages) or "all"
    pub auto_read: String,
}

impl Default for TtsCfg {
    fn default() -> Self {
        TtsCfg {
            provider: "system".into(),
            base_url: String::new(),
            api_key: String::new(),
            model: "gpt-4o-mini-tts".into(),
            voice: String::new(),
            volume: 1.0,
            auto_read: "off".into(),
        }
    }
}

/// Second pass over a text by another LLM (OpenAI-compatible /chat/completions) with its own prompt
#[derive(Clone, Serialize, Deserialize, Debug)]
#[serde(rename_all = "camelCase", default)]
pub struct ImproveCfg {
    pub enabled: bool,
    /// Improve dictated text automatically before it lands in the input
    pub after_dictation: bool,
    pub base_url: String,
    pub api_key: String,
    pub model: String,
    /// System prompt; empty = built-in default (see src/shared/voice.ts)
    pub prompt: String,
}

impl Default for ImproveCfg {
    fn default() -> Self {
        ImproveCfg {
            enabled: false,
            after_dictation: false,
            base_url: String::new(),
            api_key: String::new(),
            model: "gpt-4o-mini".into(),
            prompt: String::new(),
        }
    }
}

/// Call mode: spoken conversation with the open session (src/shared/call.ts)
#[derive(Clone, Serialize, Deserialize, Debug)]
#[serde(rename_all = "camelCase", default)]
pub struct CallCfg {
    /// "auto" (a pause ends what was said) or "ptt" (push-to-talk)
    pub listen: String,
    /// Speaking while an answer is read aloud interrupts it
    pub barge_in: bool,
    /// Pause in ms that ends what was said
    pub silence_ms: u32,
}

impl Default for CallCfg {
    fn default() -> Self {
        CallCfg { listen: "auto".into(), barge_in: false, silence_ms: 1200 }
    }
}

#[derive(Clone, Serialize, Deserialize, Debug, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct VoiceCfg {
    pub stt: SttCfg,
    pub tts: TtsCfg,
    pub improve: ImproveCfg,
    pub call: CallCfg,
}

/// Background and text colour of one part of the chat (empty = theme default)
#[derive(Clone, Serialize, Deserialize, Debug, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct RoleColor {
    pub background: String,
    pub text: String,
}

/// The four parts of the chat that can be coloured
#[derive(Clone, Serialize, Deserialize, Debug, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct ChatColors {
    pub thinking: RoleColor,
    pub tools: RoleColor,
    pub answer: RoleColor,
    /// Own messages
    pub own: RoleColor,
}

/// Colour profile of the chat: one set for the dark and one for the light theme, chosen per host
#[derive(Clone, Serialize, Deserialize, Debug, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct ColorProfile {
    pub id: String,
    pub name: String,
    pub dark: ChatColors,
    pub light: ChatColors,
}

/// Settings of the app
#[derive(Clone, Serialize, Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct AppConfig {
    pub hosts: Vec<HostCfg>,
    /// Extra folders per session. Key: "<hostId>|<sessionPath>"
    #[serde(default)]
    pub session_folders: HashMap<String, Vec<String>>,
    #[serde(default)]
    pub reminders: Vec<Reminder>,
    /// Presets for model and thinking level
    #[serde(default)]
    pub presets: Vec<ModelPreset>,
    #[serde(default)]
    pub ui: UiPrefs,
    /// Dictation, read aloud and text improvement
    #[serde(default)]
    pub voice: VoiceCfg,
    /// Name, pin, colour and group per session. Key: "<hostId>|<sessionPath>"
    #[serde(default)]
    pub session_meta: HashMap<String, SessionMeta>,
    #[serde(default)]
    pub groups: Vec<SessionGroup>,
    /// Named project folders in the left column, below the hosts
    #[serde(default)]
    pub projects: Vec<Project>,
    /// Colour and open/closed state of the project folders and host folders
    #[serde(default)]
    pub folders: Vec<ListFolder>,
    /// Order and folders of the hosts in the list
    #[serde(default)]
    pub places: Vec<HostPlace>,
    /// Colour profiles for the chat (thinking, tool calls, answers, own messages)
    #[serde(default)]
    pub color_profiles: Vec<ColorProfile>,
    /// Quick action buttons under the input, on the right (managed in the settings)
    #[serde(default)]
    pub quick_actions: Vec<QuickActionCfg>,
    /// Deletions the webapp sync must not undo
    #[serde(default)]
    pub sync_deleted: SyncTombstones,
}

impl Default for AppConfig {
    fn default() -> Self {
        AppConfig {
            hosts: vec![HostCfg {
                id: "local".into(),
                name: tr("Local", "Lokal"),
                kind: "local".into(),
                ssh_target: String::new(),
                ssh_user: String::new(),
                ssh_port: None,
                pi_command: "pi".into(),
                default_dir: "~".into(),
                use_herdr: false,
                color_profile: String::new(),
                default_preset: String::new(),
            }],
            session_folders: HashMap::new(),
            reminders: vec![],
            presets: vec![],
            ui: UiPrefs::default(),
            voice: VoiceCfg::default(),
            session_meta: HashMap::new(),
            groups: vec![],
            projects: vec![],
            folders: vec![],
            places: vec![],
            color_profiles: vec![],
            quick_actions: vec![],
            sync_deleted: SyncTombstones::default(),
        }
    }
}

fn config_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("config.json"))
}

/// Settings in memory (read from disk once), so commands do not parse the file again on every call
static CACHE: Mutex<Option<AppConfig>> = Mutex::new(None);
/// Why the settings file could not be read at start (shown once by the UI), None = all fine
static LOAD_ERROR: Mutex<Option<String>> = Mutex::new(None);

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

/// Read the settings file. A missing file gives the defaults. A broken file is first copied to
/// `config.json.broken-<unix seconds>`, so the next save cannot destroy the user's hosts and sessions;
/// the second value then says what happened.
pub fn read_from(path: &Path) -> (AppConfig, Option<String>) {
    let text = match std::fs::read_to_string(path) {
        Ok(s) => s,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return (AppConfig::default(), None),
        Err(e) => {
            let msg = tr(format!("Settings could not be read: {e}"), format!("Einstellungen nicht lesbar: {e}"));
            return (AppConfig::default(), Some(msg));
        }
    };
    match serde_json::from_str(&text) {
        Ok(cfg) => (cfg, None),
        Err(e) => {
            let ts = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
            let backup = path.with_extension(format!("json.broken-{ts}"));
            let msg = match std::fs::copy(path, &backup) {
                Ok(_) => tr(
                    format!("Settings were damaged ({e}) and have been reset. Backup: {}", backup.display()),
                    format!(
                        "Einstellungen waren beschädigt ({e}) und wurden zurückgesetzt. Sicherung: {}",
                        backup.display()
                    ),
                ),
                Err(ce) => tr(
                    format!("Settings were damaged ({e}) and have been reset. Backup failed: {ce}"),
                    format!(
                        "Einstellungen waren beschädigt ({e}) und wurden zurückgesetzt. Sicherung fehlgeschlagen: {ce}"
                    ),
                ),
            };
            (AppConfig::default(), Some(msg))
        }
    }
}

/// Write a file so that it is either complete or untouched: temp file next to it, flush to disk, rename
pub fn write_atomic(path: &Path, content: &str) -> Result<(), String> {
    let tmp = path.with_extension("json.tmp");
    let res = (|| {
        let mut f = std::fs::File::create(&tmp)?;
        f.write_all(content.as_bytes())?;
        f.sync_all()?;
        std::fs::rename(&tmp, path)
    })();
    if res.is_err() {
        let _ = std::fs::remove_file(&tmp);
    }
    res.map_err(|e| e.to_string())
}

pub fn load(app: &AppHandle) -> AppConfig {
    let mut cache = lock(&CACHE);
    if let Some(cfg) = cache.as_ref() {
        return cfg.clone();
    }
    let (cfg, err) = match config_path(app) {
        Ok(path) => read_from(&path),
        Err(e) => (AppConfig::default(), Some(e)),
    };
    if let Some(e) = &err {
        eprintln!("{e}");
    }
    *lock(&LOAD_ERROR) = err;
    *cache = Some(cfg.clone());
    cfg
}

pub fn save(app: &AppHandle, cfg: &AppConfig) -> Result<(), String> {
    let path = config_path(app)?;
    let s = serde_json::to_string_pretty(cfg).map_err(|e| e.to_string())?;
    write_atomic(&path, &s)?;
    *lock(&CACHE) = Some(cfg.clone());
    Ok(())
}

/// Problem with the settings file at start (taken once: the UI shows it a single time)
pub fn take_load_error() -> Option<String> {
    lock(&LOAD_ERROR).take()
}

pub fn find_host(app: &AppHandle, host_id: &str) -> Result<HostCfg, String> {
    load(app)
        .hosts
        .into_iter()
        .find(|h| h.id == host_id)
        .ok_or_else(|| tr(format!("Host '{host_id}' not found"), format!("Host '{host_id}' nicht gefunden")))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn old_config_without_new_fields_still_loads() {
        let json = r#"{"hosts":[{"id":"local","name":"Lokal","kind":"local"}],"ui":{"showTools":false}}"#;
        let cfg: AppConfig = serde_json::from_str(json).unwrap();
        assert_eq!(cfg.hosts.len(), 1);
        assert!(!cfg.ui.show_tools);
        assert_eq!(cfg.ui.language, "auto");
        assert!(cfg.reminders.is_empty());
        assert!(cfg.presets.is_empty());
        assert_eq!(cfg.ui.theme, "auto");
        assert_eq!(cfg.ui.chat_mode, "technical");
        assert_eq!(cfg.ui.answer_mode, "normal");
        assert!(cfg.ui.left_width.is_none());
        assert_eq!(cfg.voice.stt.provider, "off");
        assert_eq!(cfg.voice.tts.provider, "system");
        assert!(!cfg.voice.improve.enabled);
        assert!(cfg.session_meta.is_empty() && cfg.groups.is_empty());
    }

    #[test]
    fn session_meta_loads_partially() {
        let json =
            r#"{"hosts":[],"sessionMeta":{"local|/s.jsonl":{"pinned":true}},"groups":[{"id":"g1","name":"Work"}]}"#;
        let cfg: AppConfig = serde_json::from_str(json).unwrap();
        let m = &cfg.session_meta["local|/s.jsonl"];
        assert!(m.pinned && m.name.is_empty() && m.group.is_empty());
        assert!(m.chat_mode.is_empty()); // no own view: the setting decides
        assert!(m.context_mode.is_empty() && m.context_stripped.is_empty());
        assert_eq!(cfg.groups[0].color, "");
    }

    #[test]
    fn sync_fields_and_unknown_fields_survive_a_save() {
        let json = r#"{"hosts":[],"sessionMeta":{"h|/s.jsonl":{"color":"red","order":3,"updatedAt":1700000000000,
            "remindAt":1800000000000,"remindNote":"call","versionsCollapsed":true}},
            "groups":[{"id":"g","name":"W","updatedAt":5,"future":{"a":1}}],
            "projects":[{"id":"p","name":"P","hostId":"h","dir":"~","updatedAt":6}],
            "folders":[{"id":"p:F","color":"red","updatedAt":9},{"id":"h:F","collapsed":false}],
            "places":[{"id":"h","folder":"F","order":10,"updatedAt":4},{"id":"i"}],
            "syncDeleted":{"sessions":{"h|/old.jsonl":7},"groups":{},"projects":{"q":8},"folders":{"p:G":3}}}"#;
        let cfg: AppConfig = serde_json::from_str(json).unwrap();
        let m = &cfg.session_meta["h|/s.jsonl"];
        assert_eq!((m.updated_at, m.order, m.color.as_str()), (1700000000000, 3.0, "red"));
        assert_eq!(cfg.sync_deleted.projects["q"], 8);
        let back: serde_json::Value = serde_json::to_value(&cfg).unwrap();
        let s = &back["sessionMeta"]["h|/s.jsonl"];
        assert_eq!(s["remindAt"], 1800000000000u64);
        assert_eq!(s["remindNote"], "call");
        assert_eq!(s["versionsCollapsed"], true);
        assert_eq!(s["updatedAt"], 1700000000000u64);
        assert_eq!(back["groups"][0]["future"]["a"], 1);
        assert_eq!(back["projects"][0]["updatedAt"], 6);
        assert_eq!(back["syncDeleted"]["sessions"]["h|/old.jsonl"], 7);
        assert_eq!(back["syncDeleted"]["folders"]["p:G"], 3);
        // an unset state or order stays unset: "never touched" is not "open"
        assert_eq!(back["folders"][0], serde_json::json!({"id":"p:F","color":"red","updatedAt":9}));
        assert_eq!(back["folders"][1]["collapsed"], false);
        assert_eq!(back["places"][0], serde_json::json!({"id":"h","folder":"F","order":10.0,"updatedAt":4}));
        assert_eq!(back["places"][1], serde_json::json!({"id":"i","updatedAt":0}));
        // older files without the sync fields still load
        let old: AppConfig = serde_json::from_str(r#"{"hosts":[]}"#).unwrap();
        assert!(old.sync_deleted.sessions.is_empty());
        assert!(old.folders.is_empty() && old.places.is_empty() && old.sync_deleted.places.is_empty());
    }

    /// An older config file has no `ui.bar`: it loads with the defaults of spec 2.1 and nothing else changes
    #[test]
    fn old_config_without_bar_gets_the_defaults() {
        let json = r#"{"hosts":[{"id":"local","name":"Lokal","kind":"local"}],"ui":{"showTools":false}}"#;
        let cfg: AppConfig = serde_json::from_str(json).unwrap();
        assert!(!cfg.ui.show_tools);
        assert_eq!(cfg.ui.bar, BarCfg::default());
        assert_eq!(cfg.ui.bar.standard.mode, "last");
        assert!(cfg.ui.bar.standard.project_id.is_empty());
        assert!(cfg.ui.bar.alternative.is_none());
        assert!(!cfg.ui.bar.collect.enabled);
        assert_eq!(cfg.ui.bar.collect.minutes, 10);
        assert!(cfg.ui.bar.show_main);
        assert!(!cfg.ui.bar.pinned);
        assert_eq!(cfg.ui.bar.call_tap, "off");
    }

    /// Every field of `ui.bar` has a default of its own: a part of it is enough, the rest stays usable
    #[test]
    fn partial_bar_config_loads() {
        let json = r#"{"hosts":[],"ui":{"bar":{"standard":{"mode":"day","projectId":"p1"},"collect":{"minutes":30}}}}"#;
        let cfg: AppConfig = serde_json::from_str(json).unwrap();
        assert_eq!(cfg.ui.bar.standard.mode, "day");
        assert_eq!(cfg.ui.bar.standard.project_id, "p1");
        assert!(cfg.ui.bar.standard.preset.is_empty());
        assert!(cfg.ui.bar.alternative.is_none());
        assert!(!cfg.ui.bar.collect.enabled);
        assert_eq!(cfg.ui.bar.collect.minutes, 30);
        assert!(cfg.ui.bar.show_main && !cfg.ui.bar.pinned);
        assert_eq!(cfg.ui.bar.call_tap, "off");
        // a field of a newer UI is kept inside `bar` and does not break the load
        let newer: AppConfig =
            serde_json::from_str(r#"{"hosts":[],"ui":{"bar":{"standard":{"mode":"last"},"later":{"a":1}}}}"#).unwrap();
        assert_eq!(newer.ui.bar.standard.mode, "last");
        assert_eq!(newer.ui.bar.extra["later"]["a"], 1);
    }

    /// What the bar settings say has to come back out of `save()`: the fields survive a round trip
    #[test]
    fn bar_fields_survive_a_save() {
        let json = r#"{"hosts":[],"ui":{"bar":{"standard":{"mode":"day","projectId":"p1","preset":"fast"},
            "alternative":{"mode":"new"},"collect":{"enabled":true,"minutes":45},
            "showMain":false,"pinned":true,"callTap":"rightOption"}}}"#;
        let cfg: AppConfig = serde_json::from_str(json).unwrap();
        let written = serde_json::to_value(&cfg).unwrap(); // what save() writes
        let bar = &written["ui"]["bar"];
        assert_eq!(bar["standard"]["mode"], "day");
        assert_eq!(bar["standard"]["projectId"], "p1");
        assert_eq!(bar["standard"]["preset"], "fast");
        assert_eq!(bar["alternative"]["mode"], "new");
        assert_eq!(bar["collect"]["enabled"], true);
        assert_eq!(bar["collect"]["minutes"], 45);
        assert_eq!(bar["showMain"], false);
        assert_eq!(bar["pinned"], true);
        assert_eq!(bar["callTap"], "rightOption");
        let again: AppConfig = serde_json::from_value(written).unwrap();
        assert_eq!(again.ui.bar, cfg.ui.bar);
        // an off alternative is written as null and reads back as off
        let off: AppConfig = serde_json::from_str(r#"{"hosts":[],"ui":{"bar":{"alternative":null}}}"#).unwrap();
        assert!(off.ui.bar.alternative.is_none());
        assert_eq!(serde_json::to_value(&off.ui.bar).unwrap()["alternative"], serde_json::Value::Null);
    }

    /// `Project.daily`/`notify`/`journalDefault` and `SessionMeta.notify` are unknown here: they travel through
    /// `extra` unchanged
    #[test]
    fn journal_fields_survive_a_save() {
        let json = r#"{"hosts":[],
            "projects":[{"id":"p","name":"P","hostId":"h","dir":"~","updatedAt":6,
              "daily":{"pattern":"YYYY-MM-DD_Journal","switchAt":"05:30","night":"keep"},"notify":"on",
              "journalDefault":true}],
            "sessionMeta":{"h|/s.jsonl":{"name":"2026-12-11_Journal","notify":"off","updatedAt":7}}}"#;
        let cfg: AppConfig = serde_json::from_str(json).unwrap();
        let written = serde_json::to_value(&cfg).unwrap();
        let p = &written["projects"][0];
        assert_eq!(p["daily"]["pattern"], "YYYY-MM-DD_Journal");
        assert_eq!(p["daily"]["switchAt"], "05:30");
        assert_eq!(p["daily"]["night"], "keep");
        assert_eq!(p["notify"], "on");
        assert_eq!(p["journalDefault"], true);
        assert_eq!(written["sessionMeta"]["h|/s.jsonl"]["notify"], "off");
        assert_eq!(written["sessionMeta"]["h|/s.jsonl"]["name"], "2026-12-11_Journal");
        let again: AppConfig = serde_json::from_value(written.clone()).unwrap();
        assert_eq!(serde_json::to_value(&again).unwrap(), written);
    }

    /// The exact save_config arguments asserted by frontPin.test.ts, through the full-save owner filter and disk.
    #[test]
    fn journal_front_pin_survives_reload() {
        let args: serde_json::Value = serde_json::from_str(include_str!("../../src/main/frontPin.save.json")).unwrap();
        let mut cfg: AppConfig = serde_json::from_value(args["cfg"].clone()).unwrap();
        let mut stored = AppConfig::default();
        stored.ui.bar.pinned = true;
        crate::barcfg::keep_owned(&stored, &mut cfg);
        let path = temp_dir("front-pin").join("config.json");
        write_atomic(&path, &serde_json::to_string_pretty(&cfg).unwrap()).unwrap();
        let (loaded, err) = read_from(&path);
        assert!(err.is_none());
        assert!(loaded.ui.bar.pinned);
        let meta = serde_json::to_value(loaded.session_meta).unwrap();
        assert_eq!(meta["h|day"]["tabPin"], true);
        assert_eq!(meta["h|day"]["tabPos"], 1);
        assert_eq!(meta["h|other"]["tabPos"], 2);
        assert_eq!(meta["h|other"]["tabName"], "Keep");
    }

    #[test]
    fn partial_voice_config_loads() {
        let json = r#"{"hosts":[],"voice":{"stt":{"provider":"api","model":"gpt-4o-transcribe"}}}"#;
        let cfg: AppConfig = serde_json::from_str(json).unwrap();
        assert_eq!(cfg.voice.stt.provider, "api");
        assert_eq!(cfg.voice.stt.language, "");
        assert_eq!(cfg.voice.tts.auto_read, "off");
        assert_eq!(cfg.voice.tts.volume, 1.0); // settings from before the volume existed
    }

    #[test]
    fn preset_without_thinking_loads() {
        let json = r#"{"id":"p1","name":"Fast","model":"openai/gpt-5-mini"}"#;
        let p: ModelPreset = serde_json::from_str(json).unwrap();
        assert_eq!(p.model, "openai/gpt-5-mini");
        assert_eq!(p.thinking, "");
    }

    #[test]
    fn reminder_roundtrip() {
        let json = r#"{"key":"local|/s.jsonl","hostId":"local","path":"/s.jsonl","at":1793440000000}"#;
        let r: Reminder = serde_json::from_str(json).unwrap();
        assert_eq!(r.at, 1_793_440_000_000);
        assert!(!r.fired);
    }

    fn temp_dir(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("pibar-test-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn missing_file_gives_defaults_without_error() {
        let d = temp_dir("missing");
        let (cfg, err) = read_from(&d.join("config.json"));
        assert!(err.is_none());
        assert_eq!(cfg.hosts.len(), 1);
    }

    #[test]
    fn broken_file_is_backed_up_before_reset() {
        let d = temp_dir("broken");
        let path = d.join("config.json");
        std::fs::write(&path, "{ \"hosts\": [ broken").unwrap();
        let (cfg, err) = read_from(&path);
        assert!(err.is_some());
        assert_eq!(cfg.hosts.len(), 1);
        let backups: Vec<_> = std::fs::read_dir(&d)
            .unwrap()
            .filter_map(Result::ok)
            .filter(|e| e.file_name().to_string_lossy().starts_with("config.json.broken-"))
            .collect();
        assert_eq!(backups.len(), 1);
        assert_eq!(std::fs::read_to_string(backups[0].path()).unwrap(), "{ \"hosts\": [ broken");
    }

    #[test]
    fn atomic_write_leaves_no_temp_file() {
        let d = temp_dir("atomic");
        let path = d.join("config.json");
        write_atomic(&path, "{\"hosts\":[]}").unwrap();
        write_atomic(&path, "{\"hosts\":[],\"x\":1}").unwrap();
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "{\"hosts\":[],\"x\":1}");
        assert!(!d.join("config.json.tmp").exists());
    }
}
