# Codemap

Map of the code: where things live, how the parts work together and where to start for a change.
Written for humans and AI assistants alike.

All code references have the form `` [`Symbol`](path/file) ``, e.g. [`PiManager::open`](../src-tauri/src/pi.rs), and are
checked in CI by [`check-codemap.mjs`](../scripts/check-codemap.mjs) (file exists, symbol is defined, every source file
is mentioned). `npm run check:codemap -- --print` lists all references with line numbers.

## Overview

PiBar is a [Tauri 2](https://v2.tauri.app) app: a **Rust core** (processes, SSH, files, hotkeys, screenshots) and a
**web UI** in TypeScript without a framework. Pi itself runs unchanged in RPC mode (`pi --mode rpc`, JSON lines over
stdin/stdout), locally or over SSH on a server.

```mermaid
flowchart LR
  subgraph UI["UI (TypeScript)"]
    Main["Main window<br/>src/main/"]
    Quick["Quick bar<br/>src/quick/"]
  end
  subgraph Core["Rust core (src-tauri/src/)"]
    Cmds["Tauri commands<br/>lib.rs"]
    Pi["Pi processes<br/>pi.rs"]
    Exec["local / SSH<br/>hostexec.rs"]
    QK["Hotkey, window,<br/>screenshot, OCR<br/>quick.rs, doubletap.rs"]
  end
  Host["Host: pi --mode rpc<br/>+ session files<br/>+ Markdown folders"]

  Main -- "invoke()" --> Cmds
  Quick -- "invoke()" --> Cmds
  Quick -- "event quick-submit" --> Main
  Cmds --> Pi --> Exec --> Host
  Cmds --> QK
  Pi -- "event pi-event / pi-exit" --> Main
```

## Directories

| Path | Contents |
| --- | --- |
| `index.html`, `quick.html` | The two windows: main window and quick bar |
| `src/main/` | Main window: sessions left, chat middle, files right, settings, reminders |
| `src/quick/` | Quick bar (hotkey window) |
| `src/shared/` | Shared: Rust interface, DOM helpers, translations, pure formatters (with tests) |
| `src-tauri/src/` | Rust core, one module per responsibility |
| `src-tauri/capabilities/` | Tauri permissions of the windows |
| `src-tauri/extensions/` | Pi extensions PiBar installs on a host (`pibar-temperature.ts`, see [`temp.rs`](../src-tauri/src/temp.rs); `pibar-subsession.ts`; `pibar-screen.ts`, see [`screen.rs`](../src-tauri/src/screen.rs); `pibar-apps.ts`, see [`apps.rs`](../src-tauri/src/apps.rs)) |
| `dev/` | Development helpers, e.g. a fake Pi without an API key |
| `webapp/` | Mobile webapp (iPhone): config exchange server + client, Docker deployment (own `package.json`, not part of the Tauri build) |
| `scripts/` | Check scripts for CI |
| `docs/` | This codemap, architecture decisions ([`adr/`](adr/)) and the journal bar test protocol ([`JOURNAL_BAR_TESTPROTOKOLL.md`](JOURNAL_BAR_TESTPROTOKOLL.md)) |

## Modules

### Rust core (`src-tauri/src/`)

| File | Responsibility | Key symbols |
| --- | --- | --- |
| [`main.rs`](../src-tauri/src/main.rs) | Program start | [`main`](../src-tauri/src/main.rs) |
| [`gitlog.rs`](../src-tauri/src/gitlog.rs) | Git history, read only: commits of a repository or a file, files of a commit, diff of a file | [`gitlog::log`](../src-tauri/src/gitlog.rs), [`gitlog::commit`](../src-tauri/src/gitlog.rs), [`gitlog::diff`](../src-tauri/src/gitlog.rs), [`parse_log`](../src-tauri/src/gitlog.rs) |
| [`lib.rs`](../src-tauri/src/lib.rs) | All Tauri commands, tray, window events, startup | [`run`](../src-tauri/src/lib.rs), [`setup_tray`](../src-tauri/src/lib.rs), [`tray_menu`](../src-tauri/src/lib.rs), [`set_language`](../src-tauri/src/lib.rs), [`pi_close_all`](../src-tauri/src/lib.rs) |
| [`i18n.rs`](../src-tauri/src/i18n.rs) | Language of messages from Rust (errors, tray menu) | [`tr`](../src-tauri/src/i18n.rs), [`i18n::set`](../src-tauri/src/i18n.rs) |
| [`snapshot.rs`](../src-tauri/src/snapshot.rs) | File states for "go back": before each own message the working tree of the session folder becomes a Git commit below `refs/pibar/<session id>/<entry id>` (own objects and refs only, the index and history of the user stay untouched); going back puts the files Pi changed back to that state, with the state before as undo | [`snapshot::take`](../src-tauri/src/snapshot.rs), [`snapshot::preview`](../src-tauri/src/snapshot.rs), [`repo_path`](../src-tauri/src/snapshot.rs), [`parse_probe`](../src-tauri/src/snapshot.rs), [`snapshot::parse_preview`](../src-tauri/src/snapshot.rs), [`snapshot::restore`](../src-tauri/src/snapshot.rs), [`snapshot::restore_commit`](../src-tauri/src/snapshot.rs) |
| [`config.rs`](../src-tauri/src/config.rs) | Settings as JSON in the app config folder; kept in memory, saved atomically, a damaged file is backed up; session metadata, groups, projects, folders and host places carry `updatedAt` for the webapp sync and keep unknown fields (`extra`) ([`read_from`](../src-tauri/src/config.rs), [`write_atomic`](../src-tauri/src/config.rs), [`take_load_error`](../src-tauri/src/config.rs)) | [`AppConfig`](../src-tauri/src/config.rs), [`HostCfg`](../src-tauri/src/config.rs), [`UiPrefs`](../src-tauri/src/config.rs), [`VoiceCfg`](../src-tauri/src/config.rs), [`SessionMeta`](../src-tauri/src/config.rs), [`SessionGroup`](../src-tauri/src/config.rs), [`SyncTombstones`](../src-tauri/src/config.rs), [`Reminder`](../src-tauri/src/config.rs), [`ModelPreset`](../src-tauri/src/config.rs), [`QuickActionCfg`](../src-tauri/src/config.rs), [`load`](../src-tauri/src/config.rs), [`find_host`](../src-tauri/src/config.rs) |
| [`hostexec.rs`](../src-tauri/src/hostexec.rs) | Shell commands locally or over SSH; quoting; the Pi start script can get a prefix (the session lock) | [`run_shell`](../src-tauri/src/hostexec.rs), [`spawn_pi`](../src-tauri/src/hostexec.rs), [`pi_script`](../src-tauri/src/hostexec.rs), [`user_env`](../src-tauri/src/hostexec.rs), [`shell_command`](../src-tauri/src/hostexec.rs), [`ssh_args`](../src-tauri/src/hostexec.rs), [`sq`](../src-tauri/src/hostexec.rs), [`shell_path`](../src-tauri/src/hostexec.rs) |
| [`pi.rs`](../src-tauri/src/pi.rs) | One Pi process per open session, match RPC responses, forward events; also follows the log of a run in the background (same events); waiting calls fail at once when Pi ends, ended processes are reaped; the prompt files of a start become `--system-prompt` / `--append-system-prompt` ([`Prompts`](../src-tauri/src/pi.rs)) | [`PiManager`](../src-tauri/src/pi.rs), [`Prompts`](../src-tauri/src/pi.rs), [`pump`](../src-tauri/src/pi.rs), [`PiManager::open`](../src-tauri/src/pi.rs), [`PiManager::open_follow`](../src-tauri/src/pi.rs), [`PiManager::send`](../src-tauri/src/pi.rs), [`PiManager::close`](../src-tauri/src/pi.rs) |
| [`terminal.rs`](../src-tauri/src/terminal.rs) | Interactive terminal: one shell per tab in a pty (local login shell or `ssh -tt`), output as base64 `term-output` events, keys and size from the UI | [`TermManager`](../src-tauri/src/terminal.rs), [`TermManager::open`](../src-tauri/src/terminal.rs), [`TermManager::write`](../src-tauri/src/terminal.rs), [`TermManager::resize`](../src-tauri/src/terminal.rs), [`shell_command`](../src-tauri/src/terminal.rs), [`expand`](../src-tauri/src/terminal.rs) |
| [`bg.rs`](../src-tauri/src/bg.rs) | Runs in the background: Pi started detached (`setsid`/`nohup`) on the host with `pi --mode json`, its log and pid file below `~/.pibar`; ask whether it still runs and stop it | [`bg::start`](../src-tauri/src/bg.rs), [`bg::running`](../src-tauri/src/bg.rs), [`bg::stop`](../src-tauri/src/bg.rs), [`follow_script`](../src-tauri/src/bg.rs), [`paths`](../src-tauri/src/bg.rs), [`hash`](../src-tauri/src/bg.rs) |
| [`lock.rs`](../src-tauri/src/lock.rs) | Session lock against the webapp: the Pi start script writes `~/.pibar/<hash>.lock` ("<owner> <pid> <time>", hash of bg.rs) and execs Pi; `pi_open` checks it on the host first (live pid that is older than the lock = held – Pi renames its process, so the command line does not tell; a session without a file yet locks `new-<token>.lock`, [`move_script`](../src-tauri/src/lock.rs) moves the lock when Pi saves it, forks or switches; stale locks ignored, own locks free), refuses with `session-locked:<kind>:<since>` or takes over with `force` (stops the other Pi); same scripts as `webapp/src/server/host/lock.ts` | [`lock::claim`](../src-tauri/src/lock.rs), [`check_script`](../src-tauri/src/lock.rs), [`takeover_script`](../src-tauri/src/lock.rs), [`write_prefix`](../src-tauri/src/lock.rs), [`lock::owner`](../src-tauri/src/lock.rs), [`locked_error`](../src-tauri/src/lock.rs) |
| [`sessions.rs`](../src-tauri/src/sessions.rs) | Read the session list from `~/.pi/agent/sessions` (incl. `parent` of a branch); search the messages of all session files (one `grep` per host); user messages per file for the versions of a message; files Pi changed per own message (from the tool calls); delete session files (only there); whole session file as text for the export; copy a session into a new one of its own in the same folder ([`sessions::copy`](../src-tauri/src/sessions.rs): snapshot of the file, new id and start time in the header, Pi's fork link and PiBar's subsession link dropped, a name entry under the newest entry) | [`list`](../src-tauri/src/sessions.rs), [`SessionInfo`](../src-tauri/src/sessions.rs), [`outlines`](../src-tauri/src/sessions.rs), [`parse_outlines`](../src-tauri/src/sessions.rs), [`SessionOutline`](../src-tauri/src/sessions.rs), [`search`](../src-tauri/src/sessions.rs), [`parse_hits`](../src-tauri/src/sessions.rs), [`SearchHit`](../src-tauri/src/sessions.rs), [`snippet_for`](../src-tauri/src/sessions.rs), [`touches`](../src-tauri/src/sessions.rs), [`touched_by_message`](../src-tauri/src/sessions.rs), [`first_text`](../src-tauri/src/sessions.rs), [`sessions::delete`](../src-tauri/src/sessions.rs), [`sessions::export`](../src-tauri/src/sessions.rs), [`is_session_file`](../src-tauri/src/sessions.rs), [`sessions::copy`](../src-tauri/src/sessions.rs), [`copy_header`](../src-tauri/src/sessions.rs), [`copy_info_line`](../src-tauri/src/sessions.rs), [`CopiedSession`](../src-tauri/src/sessions.rs) |
| [`models.rs`](../src-tauri/src/models.rs) | Model list via `pi --list-models` (no session needed) | [`models::list`](../src-tauri/src/models.rs), [`models::parse`](../src-tauri/src/models.rs) |
| [`opener.rs`](../src-tauri/src/opener.rs) | Open chat links and PDFs outside the WebView (macOS `open`, no shell): scan `/Applications`, `/System/Applications` and `~/Applications` for browsers ("web") or browsers + PDF viewers ("pdf"), deduped and sorted; targets must be http(s) with a host or an existing absolute file path, an app path an existing `.app` directory; non-macOS: empty list / error | [`open_list_apps`](../src-tauri/src/opener.rs), [`open_external`](../src-tauri/src/opener.rs), [`scan_apps`](../src-tauri/src/opener.rs), [`validate_target`](../src-tauri/src/opener.rs), [`validate_app_path`](../src-tauri/src/opener.rs), [`OpenApp`](../src-tauri/src/opener.rs) |
| [`agents.rs`](../src-tauri/src/agents.rs) | Agent definitions for subagent sessions: reads `~/.pi/agent/agents/*.md` and the nearest `.pi/agents/*.md` above the working folder on the host (project agents override user agents), parses the frontmatter (name, description, tools, model); writes an agent's body as a system prompt file below `~/.pibar/agent-prompts` for `--append-system-prompt`; writes the project's prompt file (own system prompt, agent prompt, project specification) below `~/.pibar/project-prompts` | [`agents::list`](../src-tauri/src/agents.rs), [`parse_listing`](../src-tauri/src/agents.rs), [`parse_agent`](../src-tauri/src/agents.rs), [`split_frontmatter`](../src-tauri/src/agents.rs), [`prompt_file`](../src-tauri/src/agents.rs), [`spec_file`](../src-tauri/src/agents.rs), [`join_prompt`](../src-tauri/src/agents.rs), [`AgentInfo`](../src-tauri/src/agents.rs) |
| [`screen.rs`](../src-tauri/src/screen.rs) | Screen sharing and control for Pi (macOS): bundled extension `pibar-screen.ts` and its installation, `PIBAR_SCREEN` for a Pi start ([`env_prefix`](../src-tauri/src/screen.rs)), macOS permissions (Screen Recording, Accessibility), an approved request: hide PiBar, click/type/key/scroll via CGEvent, screenshot of the main display (`screencapture` + `sips`, at most 1280 px, JPEG); key combos, coordinate mapping and request checks are pure and tested | [`screen::act`](../src-tauri/src/screen.rs), [`screen::status`](../src-tauri/src/screen.rs), [`screen::install`](../src-tauri/src/screen.rs), [`parse_keys`](../src-tauri/src/screen.rs), [`map_point`](../src-tauri/src/screen.rs), [`validate`](../src-tauri/src/screen.rs), [`Action`](../src-tauri/src/screen.rs), [`Shot`](../src-tauri/src/screen.rs) |
| [`apps.rs`](../src-tauri/src/apps.rs) | Operate single apps in the background for Pi (macOS): bundled extension `pibar-apps.ts` and its installation, `PIBAR_APPS` for a Pi start ([`env_prefix`](../src-tauri/src/apps.rs)), apps Pi never gets ([`blocked`](../src-tauri/src/apps.rs): password stores, terminals, system settings, PiBar), request checks and texts, all pure and tested; [`act`](../src-tauri/src/apps.rs) starts an app in the background if needed and carries out a request |
| [`apps/mac.rs`](../src-tauri/src/apps/mac.rs) | Its macOS part: running and installed apps, the window's screenshot (`screencapture -l`, also when covered), its elements as a numbered list ([`walk`](../src-tauri/src/apps/mac.rs)), one action at a time |
| [`apps/ax.rs`](../src-tauri/src/apps/ax.rs) | Small safe wrapper around the accessibility interface: attributes, actions, frame and window number of an element ([`Ax`](../src-tauri/src/apps/ax.rs)), the macOS permission ([`trusted`](../src-tauri/src/apps/ax.rs)) |
| [`apps/act.rs`](../src-tauri/src/apps/act.rs) | [`click`](../src-tauri/src/apps/act.rs), [`type_text`](../src-tauri/src/apps/act.rs), [`key`](../src-tauri/src/apps/act.rs), [`scroll`](../src-tauri/src/apps/act.rs) and [`menu`](../src-tauri/src/apps/act.rs) in an app: accessibility first, else input events for its process only |
| [`temp.rs`](../src-tauri/src/temp.rs) | Temperature extension for Pi: bundled source ([`EXTENSION`](../src-tauri/src/temp.rs), `src-tauri/extensions/pibar-temperature.ts`) and its installation on a host – written to `~/.pi/agent/extensions/pibar-temperature.ts`, Pi loads it on the next session start and offers `/temperature` | [`temp::install`](../src-tauri/src/temp.rs), [`install_script`](../src-tauri/src/temp.rs) |
| [`watch.rs`](../src-tauri/src/watch.rs) | `session_watch`: one look at an open session on the host – bytes and number of messages of its file, run in the background, another live Pi holding its lock; same script as `webapp/src/server/host/watch.ts` | [`look`](../src-tauri/src/watch.rs), [`SessionWatch`](../src-tauri/src/watch.rs) |
| [`subsession.rs`](../src-tauri/src/subsession.rs) | Subsession extension for Pi: bundled source ([`EXTENSION`](../src-tauri/src/subsession.rs), `src-tauri/extensions/pibar-subsession.ts`) and its installation on a host – written to `~/.pi/agent/extensions/pibar-subsession.ts`. It adds the tool `subsession` next to Pi's own `subagent` (both can be loaded): same agent definitions and modes, but every run is a Pi session with a file of its own whose header carries `pibarParent`/`pibarAgent`; while it works it holds the session lock (owner `subsession:…`); `/subsession-parallel N` (or the flag) sets how many runs of one call work at once | [`subsession::install`](../src-tauri/src/subsession.rs), [`install_script`](../src-tauri/src/subsession.rs) |
| [`files.rs`](../src-tauri/src/files.rs) | List all files of the session folders (or only documents and images, `DOCS_FILTER`); read and write text files (binary and >2 MB refused, paths checked by [`check_path_shape`](../src-tauri/src/files.rs)); images read only ([`read_image`](../src-tauri/src/files.rs)); upload any file type as base64, big files in pieces ([`files::upload`](../src-tauri/src/files.rs), [`upload_script`](../src-tauri/src/files.rs), [`chunk_script`](../src-tauri/src/files.rs)); download any file type as bytes for a native save dialog on this computer ([`files::download`](../src-tauri/src/files.rs), [`download_script`](../src-tauri/src/files.rs), [`parse_download`](../src-tauri/src/files.rs)); delete files and folders strictly inside the session folders ([`files::delete`](../src-tauri/src/files.rs), [`check_delete_path`](../src-tauri/src/files.rs), [`deletable_under`](../src-tauri/src/files.rs)); flag and create missing folders; optional Git status | [`files::list`](../src-tauri/src/files.rs), [`parse_listing`](../src-tauri/src/files.rs), [`parse_git`](../src-tauri/src/files.rs), [`GitInfo`](../src-tauri/src/files.rs), [`files::write`](../src-tauri/src/files.rs), [`create_dir`](../src-tauri/src/files.rs), [`FolderListing`](../src-tauri/src/files.rs), [`list_dirs`](../src-tauri/src/files.rs), [`read_head`](../src-tauri/src/files.rs) |
| [`quick.rs`](../src-tauri/src/quick.rs) | Quick bar window: show/hide, size, position, hotkey, screenshot, OCR; the call's double tap shows the bar and emits `quick-call` | [`show_quick`](../src-tauri/src/quick.rs), [`toggle_quick`](../src-tauri/src/quick.rs), [`call_tap`](../src-tauri/src/quick.rs), [`hide_quick`](../src-tauri/src/quick.rs), [`resize_quick`](../src-tauri/src/quick.rs), [`register_hotkey`](../src-tauri/src/quick.rs), [`hotkey_status`](../src-tauri/src/quick.rs), [`capture`](../src-tauri/src/quick.rs), [`ocr`](../src-tauri/src/quick.rs), [`mac_ocr_helper`](../src-tauri/src/quick.rs) |
| [`barpanel.rs`](../src-tauri/src/barpanel.rs) | The quick bar's window as a macOS panel (`NSPanel`, plugin tauri-nspanel), so it also opens over an app in full screen and does not activate PiBar; elsewhere a normal window ([ADR 0009](adr/0009-quick-bar-panel.md)) | [`setup`](../src-tauri/src/barpanel.rs), [`present`](../src-tauri/src/barpanel.rs) |
| [`glow.rs`](../src-tauri/src/glow.rs) | Red frame around the main display while Pi uses the screen: a red pointer shows where Pi clicks or scrolls ([`glow.ts`](../src/glow/glow.ts)); click-through panel on all Spaces that stays when PiBar hides itself; page [`glow.html`](../glow.html), style [`glow.css`](../src/glow/glow.css), switched by `glow` in screenControl.ts | [`show`](../src-tauri/src/glow.rs), [`point`](../src-tauri/src/glow.rs), [`setup`](../src-tauri/src/glow.rs) |
| [`barcfg.rs`](../src-tauri/src/barcfg.rs) | The quick bar's own settings in the Rust config (`ui.bar.pinned`, `ui.bar.call_tap`), changed only here: validated ([`clean_call_tap`](../src-tauri/src/barcfg.rs) refuses an unknown key and a key the bar already uses), saved and armed behind one lock ([`bar_edit`](../src-tauri/src/barcfg.rs)), so a refused value writes nothing and an error reaches the caller | [`set_call_tap`](../src-tauri/src/barcfg.rs), [`set_bar_pinned`](../src-tauri/src/barcfg.rs), [`clean_call_tap`](../src-tauri/src/barcfg.rs), [`lock`](../src-tauri/src/barcfg.rs) |
| [`disclaim.rs`](../src-tauri/src/disclaim.rs) | macOS: child processes (shell, SSH, curl) run as their own responsible process, so the "Local Network" block of the self-built app does not hit Pi | [`disclaim::command`](../src-tauri/src/disclaim.rs), [`run_if_requested`](../src-tauri/src/disclaim.rs) |
| [`diag.rs`](../src-tauri/src/diag.rs) | Diagnosis report for chat errors: Pi/Node, environment (secrets hidden), Pi's model config, reachability of model servers | [`diag::run`](../src-tauri/src/diag.rs) |
| [`voice.rs`](../src-tauri/src/voice.rs) | Speech to text, text to speech, text improvement via OpenAI-compatible APIs (`curl`) or a local command | [`transcribe`](../src-tauri/src/voice.rs), [`speak`](../src-tauri/src/voice.rs), [`improve`](../src-tauri/src/voice.rs), [`api_url`](../src-tauri/src/voice.rs), [`strip_think`](../src-tauri/src/voice.rs) |
| [`webapp.rs`](../src-tauri/src/webapp.rs) | Requests to the PiBar webapp (desktop sign-in, sign-out, sync) through `curl` with the config on stdin (token never on the command line), only the webapp's desktop endpoints ([`PATHS`](../src-tauri/src/webapp.rs)), http(s) only; the WebView's CSP stays closed to foreign addresses; command `webapp_request` in `lib.rs` | [`post`](../src-tauri/src/webapp.rs), [`url`](../src-tauri/src/webapp.rs), [`config`](../src-tauri/src/webapp.rs), [`parse`](../src-tauri/src/webapp.rs), [`Answer`](../src-tauri/src/webapp.rs) |
| [`doubletap.rs`](../src-tauri/src/doubletap.rs) | Double tap on a modifier key (macOS, CGEventTap): the platform-independent detection ([`Detector`] per binding, [`TapKey`]) and the keyboard thread; which of the two bindings a tap belongs to and the key state live in the Belegung module `doubletap/bindings.rs` | [`Detector`](../src-tauri/src/doubletap.rs), [`Detector::on_flags`](../src-tauri/src/doubletap.rs), [`TapKey`](../src-tauri/src/doubletap.rs), [`start`](../src-tauri/src/doubletap.rs) |
| [`doubletap/bindings.rs`](../src-tauri/src/doubletap/bindings.rs) | The Belegung of the double tap: [`Binding`] (bar or call) and the two keys behind one lock ([`Keys`], [`set_pair`](../src-tauri/src/doubletap/bindings.rs)) so a settings change and the keyboard thread never see a half-changed pair; re-exported from `doubletap.rs` | [`Binding`](../src-tauri/src/doubletap/bindings.rs), [`Keys`](../src-tauri/src/doubletap/bindings.rs), [`set_key`](../src-tauri/src/doubletap/bindings.rs), [`set_pair`](../src-tauri/src/doubletap/bindings.rs), [`keys`](../src-tauri/src/doubletap/bindings.rs) |

### Main window (`src/main/`)

| File | Responsibility | Key symbols |
| --- | --- | --- |
| [`index.ts`](../src/main/index.ts) | Entry: load settings and language, wire modules, dispatch Rust events | [`init`](../src/main/index.ts) |
| [`state.ts`](../src/main/state.ts) | Shared state and one main-window config write queue. Ordinary saves read live settings when their turn starts; strict saves propagate errors instead of showing a toast. [`saveConfigChange`](../src/main/state.ts) stages a private draft and commits before notifying listeners | [`state`](../src/main/state.ts), [`saveConfig`](../src/main/state.ts), [`saveConfigStrict`](../src/main/state.ts) |
| [`sessions.ts`](../src/main/sessions.ts) | Left column: one collapsible card per host (move it by the grip), sessions inside; open, activate and close sessions; "New session" (group and colour can be chosen right in the dialog); sessions without a file stay as persistent placeholder rows (see [`pendingSessions.ts`](../src/shared/pendingSessions.ts)); remembers the session per host; session rows of a host (with `running`, `unread`, `color` and `open` for the marks and the views, see [`onSettled`](../src/main/sessions.ts)); views of the list (only what I am working on, several colours at once; a set filter spans all hosts and projects), the funnel menu and the chip that names the view; session ids: full id in the tooltip of every row, short id in the meta line of a subagent row | [`renderHosts`](../src/main/sessions.ts), [`openSession`](../src/main/sessions.ts), [`activate`](../src/main/sessions.ts), [`closeSession`](../src/main/sessions.ts), [`loadSessions`](../src/main/sessions.ts), [`newSessionDialog`](../src/main/sessions.ts), [`defaultPresetFor`](../src/main/sessions.ts), [`hostRows`](../src/main/sessions.ts), [`sessionSections`](../src/main/sessions.ts), [`filterMenu`](../src/main/sessions.ts), [`filterChip`](../src/main/sessions.ts), [`setFilter`](../src/main/sessions.ts) |
| [`search.ts`](../src/main/search.ts) | Search field above the list: filters the rows while typing and asks every shown host (after a pause) for sessions whose messages contain the text; answers of an older query are dropped, ⌘F jumps into the field | [`wireSearch`](../src/main/search.ts), [`focusSearch`](../src/main/search.ts), [`clearSearch`](../src/main/search.ts), [`searchAll`](../src/main/search.ts) |
| [`projects.ts`](../src/main/projects.ts) | "Projects" rubric under the hosts: named folders whose sessions are grouped under the project, plus the fixed preset of a project; subprojects nested inside their parent's card (dotted names, rows split by `SessionMeta.subproject`, sessions dropped on a heading go in); project colour (`Project.color`: rail and heading band, set in the menu or dialog), loose projects and project folders in the saved order ([`projectUnits`](../src/shared/projects.ts)); context menu, badges at the heading, dragging a project to another position (also into another folder) and the session a project starts | [`projects`](../src/main/projects.ts), [`projectOf`](../src/main/projects.ts), [`projectMenu`](../src/main/projects.ts), [`renderProjects`](../src/main/projects.ts), [`newSessionInProject`](../src/main/projects.ts), [`presetName`](../src/main/projects.ts), [`moveProject`](../src/main/projects.ts) |
| [`listFolders.ts`](../src/main/listFolders.ts) | What project folders and host folders share: the collapsible card with its counters (working always, unread while it is closed) and colour, the dialog for a new folder, the colour swatches, and colour/state in `AppConfig.folders`, saved with `saveConfig()` so the hooks of [`configSync.ts`](../src/main/configSync.ts) carry them to the webapp | [`folderCard`](../src/main/listFolders.ts), [`newFolderModal`](../src/main/listFolders.ts), [`folderClosed`](../src/main/listFolders.ts), [`setLook`](../src/main/listFolders.ts), [`renameLook`](../src/main/listFolders.ts), [`folderColors`](../src/main/listFolders.ts) |
| [`projectFolders.ts`](../src/main/projectFolders.ts) | Project folders in the "Projects" rubric: a named container around main projects (the `folder` field of its projects), movable by its grip; new folder dialog, menu (colour, rename, up/down, dissolve), "Into folder / Out of folder" entries of the project menu; a project dragged onto a folder goes in; takes the closed folders of versions up to 2.0.3 over from localStorage | [`folderBlock`](../src/main/projectFolders.ts), [`newFolderDialog`](../src/main/projectFolders.ts), [`folderMenuEntries`](../src/main/projectFolders.ts), [`moveFolderTo`](../src/main/projectFolders.ts), [`fileProjects`](../src/main/projectFolders.ts), [`adoptClosedFolders`](../src/main/projectFolders.ts) |
| [`hostFolders.ts`](../src/main/hostFolders.ts) | Host folders and the order of the hosts in the list (`AppConfig.places`): drag by the grip, a host dragged onto a folder goes in, menu of a host (right click) and of a folder, new folder dialog; a move made here also sorts `AppConfig.hosts`, one from the webapp only changes the list | [`hostBlocks`](../src/main/hostFolders.ts), [`orderedHosts`](../src/main/hostFolders.ts), [`moveHost`](../src/main/hostFolders.ts), [`moveHostFolder`](../src/main/hostFolders.ts), [`hostMenu`](../src/main/hostFolders.ts), [`newHostFolderDialog`](../src/main/hostFolders.ts) |
| [`projectDialog.ts`](../src/main/projectDialog.ts) | Dialog to create or edit a project or subproject: name, host and folder (main projects), preset, view, context mode, Pi's system prompt (default, own, none), the project specification, the colour names and the notification for the sessions of this project ("Session notifications": standard / on / off, spec 2.7); the day sessions of a main project are the fields of [`projectDaily.ts`](../src/main/projectDaily.ts); a subproject gets an "Inherit" switch per setting (the day sessions belong to the main project) | [`projectDialog`](../src/main/projectDialog.ts), [`systemPromptName`](../src/main/projectDialog.ts), [`ProjectField`](../src/main/projectDialog.ts) |
| [`projectDaily.ts`](../src/main/projectDaily.ts) | The day sessions (journal) of the project dialog (spec 2.2/2.3): the "Day sessions (Journal)" switch with name pattern, switch time, night rule and the preview of today's name – only a main project has them; the shared texts of `src/shared/i18n.ts`, the same keys as the webapp dialog | [`dailyFields`](../src/main/projectDaily.ts), [`DailyFields`](../src/main/projectDaily.ts) |
| [`subprojects.ts`](../src/main/subprojects.ts) | Subprojects in the desktop: the (sub)project of a session (its meta, a subagent session follows its family's top session), its resolved settings and colour names, moving sessions into a subproject (session menu, dropping on a project heading), deleting a (sub)project | [`projectForSession`](../src/main/subprojects.ts), [`resolvedForSession`](../src/main/subprojects.ts), [`resolvedById`](../src/main/subprojects.ts), [`subprojectOfKey`](../src/main/subprojects.ts), [`familyRoot`](../src/main/subprojects.ts), [`colorLabelsFor`](../src/main/subprojects.ts), [`colorLabelsForKeys`](../src/main/subprojects.ts), [`moveToProject`](../src/main/subprojects.ts), [`subprojectEntries`](../src/main/subprojects.ts), [`deleteProject`](../src/main/subprojects.ts) |
| [`blockDrag.ts`](../src/main/blockDrag.ts) | Drag a whole block in the left column (a host, a project or a folder) by the grip in its header to move it; the drop target calls the block's own reorder function | [`blockGrip`](../src/main/blockDrag.ts), [`blockDrop`](../src/main/blockDrag.ts) |
| [`reminders.ts`](../src/main/reminders.ts) | Reminders on sessions: dialog, list at the top left, notifications | [`reminderDialog`](../src/main/reminders.ts), [`presetTimes`](../src/main/reminders.ts), [`renderReminders`](../src/main/reminders.ts), [`openReminder`](../src/main/reminders.ts), [`startReminderClock`](../src/main/reminders.ts) |
| [`sessionTab.ts`](../src/main/sessionTab.ts) | One session: send Pi commands, render Pi events as chat, count tokens and speed, load skills/commands, send a message as a detached run and follow it; keeps the model, the chat view, the context mode, the temperature and the plan/build mode chosen for the session; a session another Pi holds (the webapp, session lock) asks "read only / take over" and can show its history from the file without Pi; `restart` drops the old process handle before `pi_close` (its late `pi-exit` cannot end the new Pi, [`exitTargetsTab`](../src/shared/exitGuard.ts)) and overlapping restarts queue behind each other; subagent rows survive a reload — `loadHistory`/`renderStored` rebuild `subagentCalls` from stored tool calls and their result details, not only from live events | [`SessionTab`](../src/main/sessionTab.ts), [`SessionTab.start`](../src/main/sessionTab.ts), [`SessionTab.send`](../src/main/sessionTab.ts), [`SessionTab.onEvent`](../src/main/sessionTab.ts), [`SessionTab.loadHistory`](../src/main/sessionTab.ts), [`SessionTab.refreshModels`](../src/main/sessionTab.ts), [`SessionTab.setPreset`](../src/main/sessionTab.ts), [`SessionTab.saveChoice`](../src/main/sessionTab.ts), [`SessionTab.viewMode`](../src/main/sessionTab.ts), [`SessionTab.setViewMode`](../src/main/sessionTab.ts), [`SessionTab.setContextMode`](../src/main/sessionTab.ts), [`SessionTab.setContextSection`](../src/main/sessionTab.ts), [`SessionTab.applyContext`](../src/main/sessionTab.ts), [`SessionTab.setPlanMode`](../src/main/sessionTab.ts), [`SessionTab.setTemperature`](../src/main/sessionTab.ts), [`SessionTab.scrollToTool`](../src/main/sessionTab.ts), [`defaultViewMode`](../src/main/sessionTab.ts), [`SessionTab.measure`](../src/main/sessionTab.ts), [`TabStats`](../src/main/sessionTab.ts), [`SessionTab.close`](../src/main/sessionTab.ts) |
| [`sessionTabs.ts`](../src/main/sessionTabs.ts) | The tab bar above the chat panel: only the sessions pinned as a tab (`SessionMeta.tabPin` – the tack button in the session row or "Pin as tab" in the session menu; opening a session adds no tab), across hosts. Click activates the session or opens a pinned one that is not open (frozen, dimmed entry – never in `state.tabs` without a live Pi); "×" or a middle click unpins (the session stays open), "××" unpins all; the bar hides while nothing is pinned. Double-click renames the tab temporarily (`SessionMeta.tabName`, tab bar only; name priority tabName → name → title); tabs are dragged with the pointer (place saved as `SessionMeta.tabPos`, `moveKey`; without a place the `sessionMeta` entry order, `orderTabKeys`); rendering is keyed and in place (elements and events survive every `renderToolbar`) | [`renderSessionTabs`](../src/main/sessionTabs.ts), [`closeAllSessionTabs`](../src/main/sessionTabs.ts), [`tabDescriptions`](../src/main/sessionTabs.ts), [`orderTabKeys`](../src/main/sessionTabs.ts), [`moveKey`](../src/main/sessionTabs.ts), [`restoreOpenTabs`](../src/main/sessionTabs.ts), [`restorableTabs`](../src/main/sessionTabs.ts), [`isTabPinned`](../src/main/sessionTabs.ts) |
| [`frontPin.test.ts`](../src/main/frontPin.test.ts) | Wired journal clicks, shared Quick Bar opens, startup failures and toolbar → pin → config queue → IPC, including competing edits, cancellation and errors. The exact [save payload](../src/main/frontPin.save.json) also drives the Rust disk roundtrip in [`config.rs`](../src-tauri/src/config.rs) | – |
| [`dayTab.ts`](../src/main/dayTab.ts) | Shared toolbar and Quick Bar day lookup, startup and ownership checks. Only the toolbar requests a pin; Quick Bar requires a writable tab. | [`openDayTab`](../src/main/dayTab.ts), [`currentDayTab`](../src/main/dayTab.ts), [`requireDayTab`](../src/main/dayTab.ts) |
| [`toolbarJournal.ts`](../src/main/toolbarJournal.ts) | The 📓 button next to the π brand: opens the day session (journal) of the default journal project (`Project.journalDefault`, [`defaultJournalProject`](../src/shared/journalDefault.ts)), else the active session's day project, else the only day project or a choice – the night rule is silent (`journalDay`: a stored night answer of this device counts, otherwise dailyDate's suggestion without a dialog), the find-or-create is [`ensureDailySession`](../src/main/barTargets.ts) like in the quick bar, every failure a toast | [`openTodaySession`](../src/main/toolbarJournal.ts), [`journalDay`](../src/main/toolbarJournal.ts), [`wireToolbarJournal`](../src/main/toolbarJournal.ts) |
| [`toolbarJournal.test.ts`](../src/main/toolbarJournal.test.ts) | Tests of the toolbar's silent night rule (`journalDay`): switch time, keep/new, the ask default and "no yesterday" | – |
| [`rewindFiles.ts`](../src/main/rewindFiles.ts) | "Go back" also restores files: which files Pi changed since then (from the session file), the confirmation with the list, the restore and its undo | [`planRewind`](../src/main/rewindFiles.ts), [`applyRewind`](../src/main/rewindFiles.ts), [`undoFiles`](../src/main/rewindFiles.ts), [`RewindPlan`](../src/main/rewindFiles.ts) |
| [`branchNav.ts`](../src/main/branchNav.ts) | Versions of a message: "‹ 2/3 ›" under own messages that exist in other branches | [`refreshBranches`](../src/main/branchNav.ts), [`SessionTab.showBranches`](../src/main/sessionTab.ts), [`SessionTab.scrollToUser`](../src/main/sessionTab.ts), [`switchBranch`](../src/main/sessions.ts) |
| [`answerDialog.ts`](../src/main/answerDialog.ts) | Questions to the user: choice questions at the end of an answer (tick options, own answer) and Pi's own dialogs (extension UI) | [`questionDialog`](../src/main/answerDialog.ts), [`uiRequest`](../src/main/answerDialog.ts), [`openQuestions`](../src/main/sessions.ts) |
| [`gitHistory.ts`](../src/main/gitHistory.ts) | Git history dialog: commits of a repository (Git line in the tree) or of a file (right click), changed files, diff | [`repoHistory`](../src/main/gitHistory.ts), [`fileHistory`](../src/main/gitHistory.ts) |
| [`autoScroll.ts`](../src/main/autoScroll.ts) | Auto scroll of the chat, modes automatic (pauses on scrolling up), always (forced) and off; entries for the view menu and the setting; keeps the chat still while the input changes height | [`wireAutoScroll`](../src/main/autoScroll.ts), [`answerStarted`](../src/main/autoScroll.ts), [`setScrollMode`](../src/main/autoScroll.ts), [`jumpToEnd`](../src/main/autoScroll.ts), [`keepScroll`](../src/main/autoScroll.ts) |
| [`shortcuts.ts`](../src/main/shortcuts.ts) | Keyboard shortcuts of the main window and their overview (⌘/) | [`wireShortcuts`](../src/main/shortcuts.ts), [`shortcutsDialog`](../src/main/shortcuts.ts) |
| [`chatView.ts`](../src/main/chatView.ts) | Header (preset, model, thinking, chat view, answer style, temperature, plan/build mode, theme), chat area, input, send menu (also runs in the background; the mode shows as a pill next to the input and a ring around the send button), shortcuts; shows the view of the session on screen (the views come from [`VIEWS`](../src/shared/chatViews.ts)), the context menu in the answer dropdown and its pill (private/public and the sections, [`parseContextStatus`](../src/shared/contextMode.ts)), the right mouse button on the send button opens the background menu | [`renderToolbar`](../src/main/chatView.ts), [`wireChatView`](../src/main/chatView.ts), [`applyUiPrefs`](../src/main/chatView.ts), [`contextMenuItems`](../src/main/chatView.ts), [`renderContext`](../src/main/chatView.ts), [`renderPlan`](../src/main/chatView.ts), [`renderTemp`](../src/main/chatView.ts), [`setTheme`](../src/main/chatView.ts), [`showEmpty`](../src/main/chatView.ts), [`setBackground`](../src/main/chatView.ts) |
| [`layout.ts`](../src/main/layout.ts) | Side panels: show/hide, drag width, divider between file tree and editor, float over the chat in narrow windows; text size of the window (`--fs` on `<html>`, ⌘+ / ⌘− / ⌘0) | [`applyLayout`](../src/main/layout.ts), [`togglePanel`](../src/main/layout.ts), [`applySplit`](../src/main/layout.ts), [`wireLayout`](../src/main/layout.ts), [`applyFontScale`](../src/main/layout.ts), [`stepFontScale`](../src/main/layout.ts) |
| [`menu.ts`](../src/main/menu.ts) | Popup menus: header dropdowns with descriptions, "+" menus, context menus (headings, colour swatches with an optional legend, slider row for the temperature) | [`openMenu`](../src/main/menu.ts), [`closeMenu`](../src/main/menu.ts), [`MenuEntry`](../src/main/menu.ts) |
| [`sessionGroups.ts`](../src/main/sessionGroups.ts) | Own session names, pins, colours, unread marks, coloured groups (also for a session without a file yet); a group opens and closes per block of the list (host, project); context menus of sessions and groups (the session menu also sets the notification of one session: "Notify" – standard / on / off, spec 2.7); "Delete …" removes saved session files on the host and persistent placeholders from the config | [`sessionMenu`](../src/main/sessionGroups.ts), [`groupMenu`](../src/main/sessionGroups.ts), [`renameDialog`](../src/main/sessionGroups.ts), [`setMeta`](../src/main/sessionGroups.ts), [`refKey`](../src/main/sessionGroups.ts), [`displayTitle`](../src/main/sessionGroups.ts), [`clearUnread`](../src/main/sessionGroups.ts), [`groupCollapsed`](../src/main/sessionGroups.ts), [`toggleGroup`](../src/main/sessionGroups.ts) |
| [`sessionSelect.ts`](../src/main/sessionSelect.ts) | Multi-selection (⌘/⇧-click), drag & drop onto groups and drop zones, selection bar | [`selectClick`](../src/main/sessionSelect.ts), [`dragStart`](../src/main/sessionSelect.ts), [`dropTarget`](../src/main/sessionSelect.ts), [`renderSelectionBar`](../src/main/sessionSelect.ts), [`wireSessionSelect`](../src/main/sessionSelect.ts) |
| [`diagnose.ts`](../src/main/diagnose.ts) | Diagnosis dialog: error, Pi's stderr, hints for typical causes, report; tested in `diagnose.test.ts` | [`diagnoseDialog`](../src/main/diagnose.ts), [`diagnoseHints`](../src/main/diagnose.ts) |
| [`callMode.ts`](../src/main/callMode.ts) | Call mode in the main window: the phone button (`#btn-call`) starts a call with the session on screen and puts its bar in front of the input; the call hooks into the tab (`SessionTab.call`: answer at `agent_settled` instead of auto read, ends when the tab closes). One call app-wide (spec 2.4): [`setBarCall`](../src/main/callMode.ts) marks the quick bar's call (the 🎙 in the menu bar covers both surfaces), this window's own start ends it with `quick-call-stop`, and hang up clears the tab hook only when it is still this call's | [`wireCallButton`](../src/main/callMode.ts), [`showCallButton`](../src/main/callMode.ts), [`hangUp`](../src/main/callMode.ts), [`inCall`](../src/main/callMode.ts), [`setBarCall`](../src/main/callMode.ts) |
| [`voiceSettings.ts`](../src/main/voiceSettings.ts) | Settings section "Voice": dictation, read aloud, text improvement, call mode | [`voiceEditor`](../src/main/voiceSettings.ts) |
| [`composerTools.ts`](../src/main/composerTools.ts) | Tool dock at the input (fades in near the mouse): attach files, screenshot, skills, tools of a session; attachment chips | [`wireComposerTools`](../src/main/composerTools.ts), [`addFiles`](../src/main/composerTools.ts), [`takeAttachments`](../src/main/composerTools.ts), [`swapAttachments`](../src/main/composerTools.ts), [`renderDock`](../src/main/composerTools.ts) |
| [`journalMode.ts`](../src/main/journalMode.ts) | Journal mode of a session: the input becomes a large editor (Enter = new line, ⌘Enter or the send button sends, ⌘E toggles), saved as `SessionMeta.journal` | [`toggleJournal`](../src/main/journalMode.ts), [`isJournal`](../src/main/journalMode.ts), [`renderJournal`](../src/main/journalMode.ts), [`wireJournal`](../src/main/journalMode.ts) |
| [`slashMenu.ts`](../src/main/slashMenu.ts) | "/" menu in the input: skills, prompt templates, extension commands | [`wireSlashMenu`](../src/main/slashMenu.ts), [`slashKey`](../src/main/slashMenu.ts), [`commandText`](../src/main/slashMenu.ts) |
| [`usageStats.ts`](../src/main/usageStats.ts) | Status line under the input like Pi's footer, and its hover panel (counters, speed, context) | [`renderUsage`](../src/main/usageStats.ts), [`wireUsage`](../src/main/usageStats.ts) |
| [`activity.ts`](../src/main/activity.ts) | Working / finished sessions: a spinner while Pi works and a pill with words ("working", "unread", "Error") in the row, counters and a tinted heading at a block of the list (host, project, group), Dock badge, notification; a run in the background counts too, also when only the session meta knows about it; counters use a spinner and the glyphs ✓ / ! instead of coloured dots, and the mark of an unseen run is kept in the session meta, so ✓ counters and Dock badge are there again after a restart; whether a settled session notifies at all (and makes a sound) follows the setting that counts for it (its own → its project's → ui.notifyDone, [`notifyFor`](../src/shared/barTarget.ts), [`settledNotify`](../src/main/activity.ts), spec 2.7) | [`markSettled`](../src/main/activity.ts), [`markSeen`](../src/main/activity.ts), [`sessionMark`](../src/main/activity.ts), [`activityOfTabs`](../src/main/activity.ts), [`marks`](../src/main/activity.ts), [`hostMarks`](../src/main/activity.ts), [`updateBadge`](../src/main/activity.ts), [`isWorking`](../src/main/activity.ts), [`activityOfRows`](../src/main/activity.ts) |
| [`workLine.ts`](../src/main/workLine.ts) | Line above the input in every chat view: session is starting, Pi is working (which tool), in the background, and for how long; quiet, only red (`--screen`) while Pi uses the screen; tested in `workLine.test.ts` | [`workState`](../src/main/workLine.ts), [`renderWorkLine`](../src/main/workLine.ts), [`wireWorkLine`](../src/main/workLine.ts) |
| [`cleanup.ts`](../src/main/cleanup.ts) | "Tidy up": move many sessions into the collapsed "Archive" group, with undo | [`cleanupDialog`](../src/main/cleanup.ts), [`cleanupCandidates`](../src/main/cleanup.ts), [`archive`](../src/main/cleanup.ts) |
| [`folderPicker.ts`](../src/main/folderPicker.ts) | Folder picker for local and SSH hosts (new session, add folder) | [`pickFolder`](../src/main/folderPicker.ts), [`folderField`](../src/main/folderPicker.ts), [`tildePath`](../src/main/folderPicker.ts) |
| [`files.ts`](../src/main/files.ts) | Right column: session folders as a tree, missing folders, Markdown editor; download a file to this computer (native save dialog); delete files and folders (never a root) after two confirmations | [`renderFiles`](../src/main/files.ts), [`renderTree`](../src/main/files.ts), [`treeRows`](../src/main/files.ts), [`saveEditor`](../src/main/files.ts), [`renderDiff`](../src/main/files.ts), [`folderMenu`](../src/main/files.ts), [`downloadFile`](../src/main/files.ts), [`deletePath`](../src/main/files.ts), [`wireFiles`](../src/main/files.ts) |
| [`deleteDialog.ts`](../src/main/deleteDialog.ts) | Deleting a file or folder of the tree: two confirmations, the second one with a checkbox that enables the final button | [`deleteDialog`](../src/main/deleteDialog.ts) |
| [`fileUpload.ts`](../src/main/fileUpload.ts) | Upload files of any type (e.g. PDF) from this computer into a folder of the tree: dialog with picker and drop zone, per-file status, overwrite confirmation; folder rows and the tree background as drop targets | [`uploadDialog`](../src/main/fileUpload.ts), [`uploadDrop`](../src/main/fileUpload.ts), [`droppedFiles`](../src/main/fileUpload.ts) |
| [`terminal.ts`](../src/main/terminal.ts) | Terminal at the bottom of the chat column (xterm.js): tabs named and coloured like their session, open/close/hide, drag height, keys and size to the Rust pty; a new tab can run a script right away (quick actions) | [`wireTerminal`](../src/main/terminal.ts), [`toggleTerminal`](../src/main/terminal.ts), [`openTab`](../src/main/terminal.ts), [`closeTab`](../src/main/terminal.ts), [`tabMeta`](../src/main/terminal.ts), [`refreshTermTabs`](../src/main/terminal.ts), [`focusSessionTab`](../src/main/terminal.ts) |
| [`barSettings.ts`](../src/main/barSettings.ts) | The "Quick launcher" section of the settings dialog: the bar's double tap, the double tap that starts a call (`ui.bar.callTap`), the keyboard shortcut and the bar's position. Two bindings on the same key are refused **before** anything is written ([`checkTapPair`](../src/shared/barTaps.ts)), the call tap is committed through the Rust command (P5 adds the bar's targets here) | [`quickLauncher`](../src/main/barSettings.ts), [`tapStatusText`](../src/main/barSettings.ts) |
| [`barTargetSettings.ts`](../src/main/barTargetSettings.ts) | The "PiBar" section of the settings dialog (spec 2.3): the standard target of the quick bar (mode, project, preset), the alternative target (on/off and the same fields), collecting (stored only, P8 uses it) and "show the main window after sending"; fields that do not apply to the mode are hidden. Everything is checked before anything is written ([`checkBarSettings`](../src/shared/barTargetEdit.ts)) and written through [`saveBarSettings`](../src/shared/barTargetEdit.ts) (`saveConfigStrict`), so a refused value changes nothing | [`barTargetEditor`](../src/main/barTargetSettings.ts) |
| [`barTargets.ts`](../src/main/barTargets.ts) | Where a message of the quick bar goes (spec 2.3), resolved in the main window: [`planBar`](../src/main/barTargets.ts) turns a `kind: "bar"` message into a session, a tab, a new session or the day session of a project (or into a refusal that becomes a toast); [`ensureDailySession`](../src/main/barTargets.ts) finds that day session (open tabs and placeholders first, then the session list) and creates it behind one key ([`runExclusive`](../src/main/barTargets.ts)), so two parallel sends make one session; no DOM, no Tauri (the caller passes its lists and the create step) | [`planBar`](../src/main/barTargets.ts), [`ensureDailySession`](../src/main/barTargets.ts), [`runExclusive`](../src/main/barTargets.ts), [`splitKey`](../src/main/barTargets.ts) |
| [`barTargets.test.ts`](../src/main/barTargets.test.ts) | Tests of the bar target planning and of the async find-or-create: the four modes, the alternative target, the journal day and the refusals; then the three duty cases – two parallel resolutions create one day session (the second uses it), a failing create leaves the earlier sessions and placeholders intact, and a failing `listSessions` reaches the caller instead of an empty result | – |

| [`settings.ts`](../src/main/settings.ts) | Settings dialog with a section list on the left (general, chat, models & presets, quick start, quick actions, terminal, quick launcher, voice, chat colours, webapp, hosts); the last section is kept; language, hotkeys, bar position, model presets, hosts; the "Webapp" section mirrors the view-menu sync (account block with sign-in/-out via [`accountBlock`](../src/main/configExchangeTool.ts), auto-sync toggle, "Sync now" via [`syncWithFeedback`](../src/main/configExchangeTool.ts), the last result via [`syncResultText`](../src/main/configExchangeTool.ts)) | [`settingsDialog`](../src/main/settings.ts), [`presetEditor`](../src/main/settings.ts) |
| [`quickActions.ts`](../src/main/quickActions.ts) | Quick action buttons under the input, right of the tool buttons, as a label or an icon (name then in the tooltip): a command/message goes to the active session, a shell script runs in a new terminal tab in the session's folder; the settings section manages them (add, edit, icon, remove, move) | [`renderQuickActions`](../src/main/quickActions.ts), [`runQuickAction`](../src/main/quickActions.ts), [`quickActionsEditor`](../src/main/quickActions.ts) |
| [`sessionVersions.ts`](../src/main/sessionVersions.ts) | Versions of a session in the left column: the older files of a branch family (Pi's forks) hang indented and collapsible under the newest one, newest first; a fold triangle in front of the session row and the "Versions" heading both toggle it, the fold state lives on the family root (`SessionMeta.versionsCollapsed`), a dot on the folded heading marks the version shown in the chat | [`versionMap`](../src/main/sessionVersions.ts), [`versionKids`](../src/main/sessionVersions.ts), [`versionChevron`](../src/main/sessionVersions.ts) |
| [`sessionExport.ts`](../src/main/sessionExport.ts) | Export a session to this computer as JSON or CSV ("Export …" in the session menu): format dialog, reads the whole session file from the host (also over SSH) and saves through a native save dialog | [`exportDialog`](../src/main/sessionExport.ts), [`exportName`](../src/main/sessionExport.ts) |
| [`sessionCopy.ts`](../src/main/sessionCopy.ts) | "Copy session …" in the session menu: dialog with the name of the copy, its model (like the original or a model preset, [`presetPicker`](../src/shared/presetPicker.ts)), its group, whether the original's settings go along and whether it opens; `copy_session` copies the file on the host, the copy gets its metadata ([`copiedMeta`](../src/shared/sessionCopy.ts)) | [`copySessionDialog`](../src/main/sessionCopy.ts) |
| [`sendQueue.ts`](../src/main/sendQueue.ts) | "Send to the queue" (⌥⇧Enter, menu of the send button): messages wait in this window until their session is idle, the sessions that ran when they were queued are done and no other open session works with the same provider, then go to Pi; started again on every settle (`tabCallbacks.onSettled`) and on closing a session, a 3 s timer catches the rest; shown above the input in `renderQueue` (chatView.ts). In memory only, not shared with other devices (docs/TECH_DEBT.md) | [`enqueueSend`](../src/main/sendQueue.ts), [`pumpSendQueue`](../src/main/sendQueue.ts), [`sendQueueSettled`](../src/main/sendQueue.ts), [`queuedFor`](../src/main/sendQueue.ts), [`removeQueued`](../src/main/sendQueue.ts) |
| [`otherSessions.ts`](../src/main/otherSessions.ts) | "Other session running: … for 12 min" above the input: open tabs that work and closed sessions with a run in the background, with "Queue message" ([`otherRuns`](../src/main/otherSessions.ts), [`renderOthers`](../src/main/otherSessions.ts)); the queue asks [`stillRuns`](../src/main/otherSessions.ts) |
| [`collectSend.ts`](../src/main/collectSend.ts) | Collect messages per session instead of sending: one message or always (menu of the send button), the bar above the input, all as one message ([`sendCollected`](../src/main/collectSend.ts)), notes follow a new session to its file ([`moveCollected`](../src/main/collectSend.ts)) |
| [`screenControl.ts`](../src/main/screenControl.ts) | Screen sharing and control: the "Screen" dropdown in the header (off/share/control per session, permissions), switching the mode (installs the extension, restarts Pi), the approval dialog for every request of the extension (screenshot, click with a mark on the last screenshot, text, key, scroll; decline / decline and stop), the time without questions per session ([`grantScreen`](../src/main/screenControl.ts); when it is over every request asks again, "Stop Pi's screen access" in the menu bar ends it at once), the "● Screen" mark in the menu bar | [`renderScreenButton`](../src/main/screenControl.ts), [`wireScreenButton`](../src/main/screenControl.ts), [`setScreenMode`](../src/main/screenControl.ts), [`screenRequest`](../src/main/screenControl.ts), [`isScreenRequest`](../src/main/screenControl.ts), [`screenSettled`](../src/main/screenControl.ts) |
| [`appControl.ts`](../src/main/appControl.ts) | Apps in the background: the "Apps" dropdown in the header (on/off per session, allowed apps, how screenshots show), the question for each new app with its time or "this session", requests of the extension ([`appRequest`](../src/main/appControl.ts)), "● Apps" in the menu bar |
| [`grantTime.ts`](../src/main/grantTime.ts) | The row "Without questions for: …" of both approval dialogs: presets, a time of one's own, "This session"; remembers the last choice ([`timeChoice`](../src/main/grantTime.ts)) |
| [`shotStrip.ts`](../src/main/shotStrip.ts) | Screenshots of the app and screen tools as evidence in the chat, in every chat view: one strip per user message, collapsed / small / newest one big ([`ShotStrip`](../src/main/shotStrip.ts), [`setShotView`](../src/main/shotStrip.ts)) |
| [`subagents.ts`](../src/main/subagents.ts) | Subagents under a session in the left column, indented and collapsible: runs of Pi's subagent extension (a click shows the tool card), subsessions of PiBar's extension (sessions of their own, linked by `pibarParent`; a run not yet in the list opens its session on click, the list is refreshed on settle) and child sessions PiBar starts with an agent definition ("New subagent …" in the session menu, with a model choice: the agent's model, the parent session's or an explicit one – never Pi's default); a child session row shows its agent and short session id and opens like any other row. Running subagents have a ■ stop button; child sessions of a session run as many at once as it allows (`SessionMeta.parallel`, "Subagents at once" in the session menu; without a choice `ui.subagentLimit`: one after another by default); installs the subsession extension | [`sessionKids`](../src/main/subagents.ts), [`installSubsession`](../src/main/subagents.ts), [`openAgentSession`](../src/main/subagents.ts), [`subagentDialog`](../src/main/subagents.ts), [`requestSubagent`](../src/main/subagents.ts), [`subagentClosed`](../src/main/subagents.ts) |
| [`colorSettings.ts`](../src/main/colorSettings.ts) | Settings section "Chat colours": profiles with hex values for thinking, tool calls, answers and own messages, one set per theme | [`colorEditor`](../src/main/colorSettings.ts) |
| [`sessionColorSettings.ts`](../src/main/sessionColorSettings.ts) | Settings section "Session colours": a short description per colour (tooltip and legend in the colour menu); empty keeps the colour name; the same editor serves the colour names of a project | [`sessionColorEditor`](../src/main/sessionColorSettings.ts) |
| [`colors.ts`](../src/main/colors.ts) | Applies the chat colours of the active session's host to `<html>` as CSS variables; follows the system theme | [`applyChatColors`](../src/main/colors.ts), [`isDark`](../src/main/colors.ts), [`wireChatColors`](../src/main/colors.ts) |
| [`configExchange.ts`](../src/main/configExchange.ts) | Two-way sync of session metadata, groups, projects, folders and the places of the hosts with the mobile webapp (`webapp/`): signs in as a webapp user ([`signIn`](../src/main/configExchange.ts), POST `/api/desktop/login`, gets an API token of that user; the password is not kept), signs out ([`signOut`](../src/main/configExchange.ts)), syncs with POST `/api/sync/meta` (Bearer API token), hosts as `HostInfo`; every request goes through the Rust core (`api.webappRequest`, [`webapp.rs`](../src-tauri/src/webapp.rs)); merges the answer with [`applyResponse`](../src/shared/metaSync.ts) (newer `updatedAt` wins, tombstones) and saves; a 401 forgets the sign-in; webapp URL, token, user name, toggle and the last result live in localStorage (never in the config file); [`wireConfigAutoSync`](../src/main/configExchange.ts) (called from `index.ts`) stamps before every save, syncs at start, debounced after saves (2 s) and every 60 s; one sync at a time ([`syncNow`](../src/main/configExchange.ts)) | [`signIn`](../src/main/configExchange.ts), [`signOut`](../src/main/configExchange.ts), [`signedIn`](../src/main/configExchange.ts), [`webappUser`](../src/main/configExchange.ts), [`syncNow`](../src/main/configExchange.ts), [`stampConfig`](../src/main/configExchange.ts), [`webappUrl`](../src/main/configExchange.ts), [`setWebappUrl`](../src/main/configExchange.ts), [`webappToken`](../src/main/configExchange.ts), [`autoSyncEnabled`](../src/main/configExchange.ts), [`setAutoSyncEnabled`](../src/main/configExchange.ts), [`lastSync`](../src/main/configExchange.ts), [`onSyncResult`](../src/main/configExchange.ts), [`SyncResult`](../src/main/configExchange.ts), [`wireConfigAutoSync`](../src/main/configExchange.ts) |
| [`configSync.ts`](../src/main/configSync.ts) | Config-save hook registry plus the pure auto-sync helpers: `state.ts` calls [`prepareConfigSave`](../src/main/configSync.ts) before and [`notifyConfigSaved`](../src/main/configSync.ts) after every save, `configExchange.ts` registers via [`onBeforeConfigSave`](../src/main/configSync.ts) / [`onConfigSaved`](../src/main/configSync.ts) — only a type import, so no runtime cycle between state and configExchange; the decision ([`shouldAutoSync`](../src/main/configSync.ts)) and the trailing-edge debounce ([`trailingDebounce`](../src/main/configSync.ts), injectable timers) are tested in `configSync.test.ts` | [`onBeforeConfigSave`](../src/main/configSync.ts), [`prepareConfigSave`](../src/main/configSync.ts), [`onConfigSaved`](../src/main/configSync.ts), [`notifyConfigSaved`](../src/main/configSync.ts), [`shouldAutoSync`](../src/main/configSync.ts), [`trailingDebounce`](../src/main/configSync.ts) |
| [`configExchangeMenu.ts`](../src/main/configExchangeMenu.ts) | Webapp sync entries in the session list's view menu: sync now, automatic sync toggle (check mark like the other toggles), sign in to the webapp / sign out | [`configExchangeItems`](../src/main/configExchangeMenu.ts) |
| [`configExchangeTool.ts`](../src/main/configExchangeTool.ts) | Actions behind the sync menu and the settings dialog's "Webapp" section: sign-in dialog (address, user name, password; also opened when not signed in), sign-out, the account block of the settings (redraws on sign-in/-out and sync results), "Sync now" with toast feedback, the auto-sync toggle (turning it on syncs once), the text of the last result | [`signInDialog`](../src/main/configExchangeTool.ts), [`signOutWithFeedback`](../src/main/configExchangeTool.ts), [`accountBlock`](../src/main/configExchangeTool.ts), [`accountText`](../src/main/configExchangeTool.ts), [`onAccountChange`](../src/main/configExchangeTool.ts), [`syncWithFeedback`](../src/main/configExchangeTool.ts), [`syncResultText`](../src/main/configExchangeTool.ts), [`toggleAutoSync`](../src/main/configExchangeTool.ts) |
| [`sessionLock.ts`](../src/main/sessionLock.ts) | Desktop side of the session lock: dialog "Session is already open – read only / take over" and the read-only banner with "Take over" (used by [`SessionTab.start`](../src/main/sessionTab.ts)) | [`askSessionLock`](../src/main/sessionLock.ts), [`readOnlyBanner`](../src/main/sessionLock.ts) |
| [`sessionSync.ts`](../src/main/sessionSync.ts) | Open sessions follow other devices: looks at the session on screen every 15 s (5 s while reading along), when the window or the session comes to the front, after Pi stopped by itself and before a message; carries out what [`syncStep`](../src/shared/sessionSync.ts) decides; reads the session lists again when the window comes back after a minute; tested in `sessionSync.test.ts` | [`syncTab`](../src/main/sessionSync.ts), [`syncBeforeSend`](../src/main/sessionSync.ts), [`syncAfterExit`](../src/main/sessionSync.ts), [`wireSessionSync`](../src/main/sessionSync.ts) |
| [`quickBridge.ts`](../src/main/quickBridge.ts) | Accept messages from the quick bar and resolve their target in the main window (it knows the open tabs, the placeholders and the settings): [`openTarget`](../src/main/quickBridge.ts) opens every kind of target, also for calls and collected notes; [`prepareTab`](../src/main/quickBridge.ts) applies the bar's model and screen access; `kind: "bar"` goes through [`planBar`](../src/main/barTargets.ts), the day session through [`ensureDailySession`](../src/main/barTargets.ts) (named like the "New session" dialog, [`nameNewSession`](../src/main/sessions.ts)), `kind: "tab"` opens a session that has no file yet; a normal send shows the main window unless `ui.bar.showMain` is off, and after the send the bar is told where the message went (`quick-sent`, for the "last" mode). The resolution of a bar target is exported ([`openBarTarget`](../src/main/quickBridge.ts)) so the call bridge ([`quickCall.ts`](../src/main/quickCall.ts)) sends a call into the same session a normal send would. A step that fails throws to the caller (toast), never an empty send | [`handleQuick`](../src/main/quickBridge.ts), [`openBarTarget`](../src/main/quickBridge.ts), [`broadcastActive`](../src/main/quickBridge.ts) |
| [`quickCall.ts`](../src/main/quickCall.ts) | The call bridge of the quick bar's call (P7, spec 2.4/2.5): answers the bar's `quick-call-*` messages – a start ends a running call in this window (one call app-wide, never a ping-pong), the frozen target is resolved once at the first utterance via [`openTarget`](../src/main/quickBridge.ts) (behind one promise, so parallel utterances use one session) and the text goes out **without** showMain, the answer travels back over the tab hook (`quick-call-answer`) and the release paths (tab closed, Pi stopped, the bar hung up) end with `quick-call-closed`; a failed step travels back to the bar as `quick-call-error` (the main window stays in the background). No DOM: the bus, the resolution and the call-mode hooks are injected; tested in `quickCall.test.ts` | [`createQuickCall`](../src/main/quickCall.ts), [`QuickCallBridge`](../src/main/quickCall.ts), [`QuickCallDeps`](../src/main/quickCall.ts), [`callSubmit`](../src/main/quickCall.ts) |
| [`collector.ts`](../src/main/collector.ts) | The collector of the quick bar (P8, spec 2.6) in the main window: the notes live in this window's `localStorage` (they survive a restart, [`COLLECT_STORE`](../src/main/collector.ts)), a timer sends every group that is due – `ui.bar.collect.minutes` after its **last** note, one message per target – through the target resolution of P5 ([`openTarget`](../src/main/quickBridge.ts)) **without** showMain, and the bar draws what `collector-state` says. A note leaves the store only after its message went out; a failed send keeps every note and is retried every minute ([`RETRY_MS`](../src/main/collector.ts)); one target has one send at a time (timer, "send now" and the app start serialise). No DOM: storage, clock, settings, bus and send are injected; tested in `collector.test.ts` | [`createCollector`](../src/main/collector.ts), [`CollectorDeps`](../src/main/collector.ts), [`Collector`](../src/main/collector.ts), [`COLLECT_STORE`](../src/main/collector.ts), [`RETRY_MS`](../src/main/collector.ts), [`deviceRead`](../src/main/collector.ts), [`deviceSave`](../src/main/collector.ts) |
| [`styles.css`](../src/main/styles.css) | Main window look; light/dark via CSS variables and `data-theme` on `<html>` | – |

### Quick bar (`src/quick/`) and shared code (`src/shared/`)

| File | Responsibility | Key symbols |
| --- | --- | --- |
| [`quick/index.ts`](../src/quick/index.ts) | Wiring of the bar only: it builds the picker and the sender, draws the bar from the picker's plan ([`redraw`](../src/quick/index.ts)) and hands the call and the collector to [`wireBar`](../src/quick/wire.ts) (P7/P8); it listens to `quick-show`, `main-active`, `quick-sent`, `theme-changed` and `language-changed`; the 📌 pin ([`renderPin`](../src/quick/index.ts), copy of `ui.bar.pinned`) and [`stayOpen`](../src/quick/index.ts) (a running call keeps the bar open, spec 2.5) | [`redraw`](../src/quick/index.ts), [`open`](../src/quick/index.ts), [`hide`](../src/quick/index.ts), [`submit`](../src/quick/index.ts), [`send`](../src/quick/index.ts), [`renderPin`](../src/quick/index.ts), [`stayOpen`](../src/quick/index.ts) |
| [`quick/pick.ts`](../src/quick/pick.ts) | The bar's choice (spec 2.3) and its night question (2.2) with the settings, session lists, device storage, clock and drawing injected: what an opening resets (a manual target lasts until the bar closes), the ⇄ switch and its way back to the standard target at the switch time, the stored night answer, the "last" target from `quick-sent` and [`plan`](../src/quick/pick.ts) – the one place that works out the target a send uses; every opening has its own generation, so an older one commits nothing (rule 2b); tested in [`pick.test.ts`](../src/quick/pick.test.ts) | [`createPicker`](../src/quick/pick.ts), [`PickPlan`](../src/quick/pick.ts), [`PickDeps`](../src/quick/pick.ts), [`Picker`](../src/quick/pick.ts) |
| [`quick/send.ts`](../src/quick/send.ts) | The send of the bar: one latch so two Enters cannot send twice, the payload with the target and journal day from the plan, and the cleanup (clear the bar, hide it) only once the message is away – a failure is shown in the hint line and rethrown, nothing is half-sent; tested in [`send.test.ts`](../src/quick/send.test.ts) | [`createSender`](../src/quick/send.ts), [`SendDeps`](../src/quick/send.ts), [`SendParts`](../src/quick/send.ts), [`isSending`](../src/quick/send.ts) |
| [`quick/targets.ts`](../src/quick/targets.ts) | Drawing the target row: the configured target on top (day session, session sent last, project or "choose in the bar") above the manual choices, the ⇄ switch (only with `ui.bar.alternative`), the night question inline and the send button with its reason | [`renderTarget`](../src/quick/targets.ts), [`renderSwitch`](../src/quick/targets.ts), [`renderNight`](../src/quick/targets.ts), [`renderSend`](../src/quick/targets.ts), [`wireTargets`](../src/quick/targets.ts) |
| [`quick/models.ts`](../src/quick/models.ts) | Preset, model and thinking dropdowns of the bar with the model cache per host. What is picked stays for the next openings, both targets and new sessions ([`choice.ts`](../src/quick/choice.ts)); a session chosen by hand keeps its own model until something is picked in this opening. The input gets the focus back after a pick | [`renderPresets`](../src/quick/models.ts), [`renderModels`](../src/quick/models.ts), [`renderEffort`](../src/quick/models.ts), [`loadModels`](../src/quick/models.ts), [`choiceFor`](../src/quick/models.ts), [`currentChoice`](../src/quick/models.ts), [`wireModels`](../src/quick/models.ts) |
| [`quick/choice.ts`](../src/quick/choice.ts) | The model choice of the bar that stays (localStorage, also read by the main window for the collected notes): reading it back and what goes along with a message; tested in `choice.test.ts` | [`readChoice`](../src/quick/choice.ts), [`choiceToSend`](../src/quick/choice.ts), [`CHOICE`](../src/quick/choice.ts) |
| [`quick/screen.ts`](../src/quick/screen.ts) | 🖥 in the bar: mode and time without questions for the session the bar talks to; the grant goes along with the next message or utterance once, the main window applies it ([`prepareTab`](../src/main/quickBridge.ts)) and reports what is on; "Stop" ends it everywhere | [`wireScreen`](../src/quick/screen.ts), [`takeGrant`](../src/quick/screen.ts), [`requestScreen`](../src/quick/screen.ts) |
| [`quick/attach.ts`](../src/quick/attach.ts) | Screenshot (⌘⇧2, `capture_screen`), its OCR (`ocr_image`) and the attached files (pick, drop, paste) as chips; a failing capture or OCR shows its error instead of looking empty | [`takeShot`](../src/quick/attach.ts), [`runOcr`](../src/quick/attach.ts), [`setMode`](../src/quick/attach.ts), [`clearAttachment`](../src/quick/attach.ts), [`renderFiles`](../src/quick/attach.ts), [`addFiles`](../src/quick/attach.ts), [`wireAttach`](../src/quick/attach.ts) |
| [`quick/state.ts`](../src/quick/state.ts) | The volatile state of the bar (settings, session lists, screenshot, files, 📌 copy, `sending`, the generation of the current opening and the choice: slot, manual target, night answer, last session); no DOM, so [`pick.ts`](../src/quick/pick.ts) is testable on it | [`state`](../src/quick/state.ts), [`freshState`](../src/quick/state.ts), [`beginOpen`](../src/quick/state.ts), [`isOpening`](../src/quick/state.ts), [`manualTarget`](../src/quick/state.ts), [`fallbackPlace`](../src/quick/state.ts) |
| [`quick/dom.ts`](../src/quick/dom.ts) | The bar's window access: the elements of `quick.html` (including the 📞 call button and the "Start call" fallback row), the hint line (a note, an error in red, a kept reason) and localStorage – reading never throws, writing does ([`writeStore`](../src/quick/dom.ts)) | [`input`](../src/quick/dom.ts), [`target`](../src/quick/dom.ts), [`sendBtn`](../src/quick/dom.ts), [`switchBtn`](../src/quick/dom.ts), [`callBtn`](../src/quick/dom.ts), [`callStartRow`](../src/quick/dom.ts), [`showError`](../src/quick/dom.ts), [`showHint`](../src/quick/dom.ts), [`setHint`](../src/quick/dom.ts), [`readStore`](../src/quick/dom.ts), [`writeStore`](../src/quick/dom.ts), [`collectRow`](../src/quick/dom.ts), [`collectLine`](../src/quick/dom.ts), [`collectList`](../src/quick/dom.ts) |
| [`quick/size.ts`](../src/quick/size.ts) | Growing the text field with its content and asking `resize_quick` for a new window height only when it really changes | [`fit`](../src/quick/size.ts) |
| [`quick/focus.ts`](../src/quick/focus.ts) | When the bar closes because it lost the focus: pinned (`ui.bar.pinned`) or something running (`stayOpen` – a screenshot, the file dialog, an open dropdown, a recording or a running call, spec 2.5) keeps it open; Esc and the shortcut hide it anyway; one generation counter drops an older, still waiting close | [`focusHandler`](../src/quick/focus.ts), [`hideOnBlur`](../src/quick/focus.ts), [`FocusState`](../src/quick/focus.ts) |
| [`quick/call.ts`](../src/quick/call.ts) | The call in the quick bar (P7, spec 2.4/2.5): [`createBarCall`](../src/quick/call.ts) wires a [`CallController`](../src/shared/call.ts) to the bar's input, the picker's target (frozen at the start – the call keeps it until hang up, also across the switch time) and the main window over the `quick-call-*` bridge; one start at a time (📞 button and `quick-call` event dedup), the draft goes into the input **before** the teardown (a refused draft keeps the call alive), a start WKWebView blocks without a user gesture shows the "Start call" button and releases the main window again; no DOM, everything injected; tested in `call.bar.test.ts` and `call.bridge.test.ts` (environment `callBarEnv.ts`) | [`createBarCall`](../src/quick/call.ts), [`BarCall`](../src/quick/call.ts), [`BarCallDeps`](../src/quick/call.ts), [`CallSurface`](../src/quick/call.ts) |
| [`quick/callUi.ts`](../src/quick/callUi.ts) | The call surfaces of the bar: the shared [`CallBar`](../src/shared/callBar.ts) above the input row, the "Start call" fallback button (Enter/Space starts it, in front of the input's own handler) and the 📞 button – shown only when dictation is set up, like `showCallButton` in the main window | [`createCallSurface`](../src/quick/callUi.ts), [`renderCallBtn`](../src/quick/callUi.ts), [`renderCallFallback`](../src/quick/callUi.ts), [`wireCallKeys`](../src/quick/callUi.ts), [`callBtnVisible`](../src/quick/callUi.ts) |
| [`quick/collect.ts`](../src/quick/collect.ts) | The collector in the quick bar (P8, spec 2.6): Enter puts the input away as a note instead of sending, ⌘Enter sends this target's collection at once, the end of a dictation makes the whole input one note, and a message with an attachment or a screenshot goes now with the collection of the same target in front – those notes leave the store only after that message went out. The bar keeps nothing itself (rule 2c): the row below the input shows what `collector-state` says ([`collectView`](../src/quick/collect.ts): this target's count, its countdown, the failure of the last send) with "Jetzt senden" and the unfoldable list; a call never collects. No DOM at import time (elements and an element factory are injected); tested in `collect.test.ts` | [`createCollect`](../src/quick/collect.ts), [`collectView`](../src/quick/collect.ts), [`CollectDeps`](../src/quick/collect.ts), [`Collect`](../src/quick/collect.ts), [`CollectRow`](../src/quick/collect.ts) |
| [`quick/wire.ts`](../src/quick/wire.ts) | The wiring of the call (P7, spec 2.4/2.5) and the collector (P8, spec 2.6) of the bar, out of `index.ts` so it stays the redraw/send layer: [`wireBar`](../src/quick/wire.ts) builds the bar's call ([`createBarCall`](../src/quick/call.ts) on the picker's frozen target) and the collector, wires the 📞 button, the fallback button, the keys and the `quick-call` event to [`callStart`](../src/quick/wire.ts) (the night question comes first when due) | [`wireBar`](../src/quick/wire.ts), [`BarWire`](../src/quick/wire.ts), [`BarWireDeps`](../src/quick/wire.ts), [`callStart`](../src/quick/wire.ts) |
| [`quick/callBarEnv.ts`](../src/quick/callBarEnv.ts) | The test environment of the bar's call (not a test itself): microphone, call bar surface and bridge faked, shared by `call.bar.test.ts` (start, frozen target, blocked start) and `call.bridge.test.ts` (rollback, error propagation) | [`setup`](../src/quick/callBarEnv.ts), [`started`](../src/quick/callBarEnv.ts), [`utter`](../src/quick/callBarEnv.ts), [`useBarCallEnv`](../src/quick/callBarEnv.ts) |
| [`shared/quickCall.ts`](../src/shared/quickCall.ts) | The `quick-call-*` bridge protocol between the bar's call and the main window (P7): event names, payloads and the pure helpers – [`audioBlocked`](../src/shared/quickCall.ts) (which start error means "blocked, no user gesture") and [`appendDraft`](../src/shared/quickCall.ts) (how a draft joins the input); tested in `quickCall.test.ts` | [`QuickCallEvent`](../src/shared/quickCall.ts), [`audioBlocked`](../src/shared/quickCall.ts), [`appendDraft`](../src/shared/quickCall.ts) |
| [`shared/api.ts`](../src/shared/api.ts) | Types and `invoke` calls into the Rust core | [`api`](../src/shared/api.ts), [`QuickSubmit`](../src/shared/api.ts), [`AppConfig`](../src/shared/api.ts), [`Reminder`](../src/shared/api.ts) |
| [`shared/exitGuard.ts`](../src/shared/exitGuard.ts) | Guard for `pi-exit` events, pure logic: only the tab that still owns the handle (or its background run's handle) may be ended by the event – a restart drops the old handle first, so the late exit of the killed process is ignored; tested in `exitGuard.test.ts` | [`exitTargetsTab`](../src/shared/exitGuard.ts), [`ExitTarget`](../src/shared/exitGuard.ts) |
| [`shared/piProtocol.ts`](../src/shared/piProtocol.ts) | Types of Pi's RPC protocol: events, messages, content parts, answers per command (`api.pi` returns the matching type); `ToolResultMessage.details` carries a tool's structured result (e.g. the subagent extension's runs) as kept in the session file | [`PiEvent`](../src/shared/piProtocol.ts), [`PiMessage`](../src/shared/piProtocol.ts), [`ContentPart`](../src/shared/piProtocol.ts), [`PiRpcResults`](../src/shared/piProtocol.ts), [`PiSessionStats`](../src/shared/piProtocol.ts) |
| [`shared/branches.ts`](../src/shared/branches.ts) | Where branches part: related sessions via `parent`, versions per message by comparing entry ids, and the branch families of the session list (newest version on top, tested) | [`branchFamily`](../src/shared/branches.ts), [`branchesAt`](../src/shared/branches.ts), [`versionFamilies`](../src/shared/branches.ts) |
| [`shared/sessionExport.ts`](../src/shared/sessionExport.ts) | Session export for machine evaluation, pure logic: parse Pi's session JSONL, build a lossless JSON document (every entry unchanged) or a CSV table with one row per message and per compaction (role, text, thinking, tool calls, tokens, costs); tested in `sessionExport.test.ts` | [`parseSessionJsonl`](../src/shared/sessionExport.ts), [`sessionExportJson`](../src/shared/sessionExport.ts), [`sessionExportCsv`](../src/shared/sessionExport.ts), [`csvCell`](../src/shared/sessionExport.ts), [`CSV_COLUMNS`](../src/shared/sessionExport.ts) |
| [`shared/metaSync.ts`](../src/shared/metaSync.ts) | Webapp sync, pure logic: stamps `updatedAt` by comparing with a snapshot before each save (no write site needs to know), tombstones in `AppConfig.syncDeleted` (expire after 180 days), the request, the shape check and applying the answer (newer wins, delete vs change); sessions without a file (pending keys) never take part; `HostInfo` address building; tested in `metaSync.test.ts` | [`stampChanges`](../src/shared/metaSync.ts), [`snapshot`](../src/shared/metaSync.ts), [`buildRequest`](../src/shared/metaSync.ts), [`applyResponse`](../src/shared/metaSync.ts), [`isSyncResponse`](../src/shared/metaSync.ts), [`hostInfo`](../src/shared/metaSync.ts), [`HostInfo`](../src/shared/metaSync.ts) |
| [`shared/sessionLock.ts`](../src/shared/sessionLock.ts) | Session lock between desktop and webapp, shared by both clients: recognise the `session-locked:<kind>:<since>` error, its readable text, and the messages of the current branch of a session file for a read-only view without Pi; tested in `sessionLock.test.ts` | [`parseSessionLock`](../src/shared/sessionLock.ts), [`sessionLockText`](../src/shared/sessionLock.ts), [`branchMessages`](../src/shared/sessionLock.ts) |
| [`shared/sessionSync.ts`](../src/shared/sessionSync.ts) | What a client does when another device works in an open session, pure logic for desktop and webapp: from two looks at the session read along, load it again, follow a run in the background or start Pi again; tested in `sessionSync.test.ts` | [`syncStep`](../src/shared/sessionSync.ts), [`lockOf`](../src/shared/sessionSync.ts), [`turnDone`](../src/shared/sessionSync.ts), [`SessionWatch`](../src/shared/sessionSync.ts) |
| [`shared/listFilter.ts`](../src/shared/listFilter.ts) | Views of the session list: is a filter set, and does a row belong to it – only what I am working on (running, unread or open) and/or several colours at once (ORed, "none" counts as its own); a set filter spans all hosts and projects (`scopedHosts` ignores the host tab, `effectiveCollapsed` shows a collapsed host with hits open), `toggledColors` picks colours in the menu; tested in `listFilter.test.ts` | [`passesFilter`](../src/shared/listFilter.ts), [`filterSet`](../src/shared/listFilter.ts), [`scopedHosts`](../src/shared/listFilter.ts), [`effectiveCollapsed`](../src/shared/listFilter.ts), [`toggledColors`](../src/shared/listFilter.ts), [`SessionFilterMode`](../src/shared/listFilter.ts) |
| [`shared/search.ts`](../src/shared/search.ts) | Search in the left column: the cleaned query, whether a row matches it, the parts of a snippet to highlight and the role label of a hit, tested in `search.test.ts` | [`cleanQuery`](../src/shared/search.ts), [`isSearching`](../src/shared/search.ts), [`matchesQuery`](../src/shared/search.ts), [`highlight`](../src/shared/search.ts), [`roleLabel`](../src/shared/search.ts) |
| [`shared/questions.ts`](../src/shared/questions.ts) | Find choice questions with options at the end of an answer, compose the answer message (tested) | [`findQuestions`](../src/shared/questions.ts), [`composeAnswer`](../src/shared/questions.ts) |
| [`shared/contextMode.ts`](../src/shared/contextMode.ts) | Context mode of Pi's `mode-guard` extension: read its status line (private/public and the sections public leaves out), build the `/mode`, `/strip`, `/keep` and `/sections` commands, pick the mode a session starts with (project, then settings); tested in `contextMode.test.ts` | [`parseContextStatus`](../src/shared/contextMode.ts), [`contextModeCommand`](../src/shared/contextMode.ts), [`contextSectionCommand`](../src/shared/contextMode.ts), [`CONTEXT_SECTIONS`](../src/shared/contextMode.ts), [`startContextMode`](../src/shared/contextMode.ts) |
| [`shared/noticeQuiet.ts`](../src/shared/noticeQuiet.ts) | Hides the plain notices of Pi extensions while PiBar hands them its saved settings (session start, context, temperature); errors and warnings always show; used by desktop and webapp; tested in `noticeQuiet.test.ts` | [`QuietNotices`](../src/shared/noticeQuiet.ts) |
| [`shared/planMode.ts`](../src/shared/planMode.ts) | Plan/build mode of a session: the read-only tools of plan mode and the plan hint appended to each message (slash commands stay unchanged); tested in `planMode.test.ts` | [`PLAN_TOOLS`](../src/shared/planMode.ts), [`withPlanMode`](../src/shared/planMode.ts), [`stripPlanMode`](../src/shared/planMode.ts) |
| [`shared/subagents.ts`](../src/shared/subagents.ts) | Runs of Pi's subagent extension, pure parsing: from the arguments of a "subagent" tool call (single/parallel/chain) and from the details of its partial/final results; the model of a subagent session (agent's, parent's or explicit choice, never Pi's default) and whether a new subagent has to wait its turn (sequential/parallel); tested in `subagents.test.ts` | [`subagentFromArgs`](../src/shared/subagents.ts), [`subagentFromDetails`](../src/shared/subagents.ts), [`subagentWorking`](../src/shared/subagents.ts), [`resolveAgentModel`](../src/shared/subagents.ts), [`subagentWaits`](../src/shared/subagents.ts), [`SubagentCall`](../src/shared/subagents.ts), [`SubagentRun`](../src/shared/subagents.ts) |
| [`shared/screenGrant.ts`](../src/shared/screenGrant.ts) | Allowing screen requests for a while: minutes/hours, end and rest of the time, the events between main window, bar and menu bar, and why a model gets no images (Pi's `input` list); tested in `screenGrant.test.ts` | [`grantMinutes`](../src/shared/screenGrant.ts), [`grantUntil`](../src/shared/screenGrant.ts), [`isGranted`](../src/shared/screenGrant.ts), [`imageProblem`](../src/shared/screenGrant.ts), [`ScreenEvent`](../src/shared/screenGrant.ts) |
| [`shared/appControl.ts`](../src/shared/appControl.ts) | Requests of the extension pibar-apps, allowances per app and the answers for Pi with caption and mark for the chat; tested in `appControl.test.ts` | [`parseAppRequest`](../src/shared/appControl.ts), [`appGranted`](../src/shared/appControl.ts), [`appAnswer`](../src/shared/appControl.ts) |
| [`shared/shotView.ts`](../src/shared/shotView.ts) | How screenshots show in the chat, caption and mark of a tool result; tested in `shotView.test.ts` | [`SHOT_VIEWS`](../src/shared/shotView.ts), [`shotInfo`](../src/shared/shotView.ts) |
| [`shared/screenMode.ts`](../src/shared/screenMode.ts) | Screen modes and the requests of the extension `pibar-screen`: parse and check a request (coordinates inside the screenshot, text and key limits), which mode allows what, the JSON answer, texts for the approval dialog; tested in `screenMode.test.ts` | [`parseScreenRequest`](../src/shared/screenMode.ts), [`allowedIn`](../src/shared/screenMode.ts), [`screenAnswer`](../src/shared/screenMode.ts), [`describeAction`](../src/shared/screenMode.ts), [`keyLabel`](../src/shared/screenMode.ts), [`ScreenMode`](../src/shared/screenMode.ts) |
| [`shared/temperature.ts`](../src/shared/temperature.ts) | Sampling temperature of a session (Pi extension `pibar-temperature`): slider steps, labels and short explanations, the `/temperature` command and the extension's status line; tested in `temperature.test.ts` | [`TEMP_STEP`](../src/shared/temperature.ts), [`clampTemp`](../src/shared/temperature.ts), [`formatTemp`](../src/shared/temperature.ts), [`tempHint`](../src/shared/temperature.ts), [`temperatureCommand`](../src/shared/temperature.ts), [`parseTemperatureStatus`](../src/shared/temperature.ts) |
| [`shared/quickActions.ts`](../src/shared/quickActions.ts) | Pure cleaning of the quick action list: trimmed names and texts, empty rows dropped, a valid kind and an id for every button, only known icons; the icon set (desktop and webapp); tested in `quickActions.test.ts` | [`cleanQuickActions`](../src/shared/quickActions.ts), [`QA_ICONS`](../src/shared/quickActions.ts), [`quickActionIconSvg`](../src/shared/quickActions.ts) |
| [`shared/sessionOrder.ts`](../src/shared/sessionOrder.ts) | Order and sections of the session list: by last activity, creation, name, folder or the order the user dragged ("own"); sections by date or folder (tested) | [`sortRows`](../src/shared/sessionOrder.ts), [`sectionRows`](../src/shared/sessionOrder.ts), [`dateBucket`](../src/shared/sessionOrder.ts) |
| [`shared/attach.ts`](../src/shared/attach.ts) | Read attached files (main window and quick bar): images as images, text files as text | [`readAttachment`](../src/shared/attach.ts) |
| [`shared/piErrors.ts`](../src/shared/piErrors.ts) | Errors that Pi's install changed under a running Pi ("Cannot find module …/dist/bundle/chunks/…" after `pi update` on the host), tested in `piErrors.test.ts` | [`isStaleInstallError`](../src/shared/piErrors.ts) |
| [`shared/textScale.ts`](../src/shared/textScale.ts) | Text size of both windows: offered steps, current factor, next step, label; tested in `textScale.test.ts` | [`FONT_SCALES`](../src/shared/textScale.ts), [`normalizeScale`](../src/shared/textScale.ts), [`stepScale`](../src/shared/textScale.ts), [`scaleLabel`](../src/shared/textScale.ts) |
| [`shared/fonts.ts`](../src/shared/fonts.ts) | Fonts of both windows (system, Inter, Avenir Next, Helvetica Neue): offered list, CSS value, put on `<html>` as `--font`; Inter is bundled (npm `@fontsource-variable/inter`, OFL); tested in `fonts.test.ts` | [`FONTS`](../src/shared/fonts.ts), [`normalizeFont`](../src/shared/fonts.ts), [`fontCss`](../src/shared/fonts.ts), [`applyFont`](../src/shared/fonts.ts) |
| [`shared/i18n.ts`](../src/shared/i18n.ts) | Translations: English text is the key, German dictionary; tested in `i18n.test.ts` | [`t`](../src/shared/i18n.ts), [`setLang`](../src/shared/i18n.ts), [`resolveLang`](../src/shared/i18n.ts), [`translateDom`](../src/shared/i18n.ts), [`LANGUAGES`](../src/shared/i18n.ts) |
| [Delegated hosts](../src/shared/hostGrants.ts) | [Labels](../src/shared/hostGrantsMessages.ts), [files](../src/shared/hostFiles.ts), [contract](../webapp/src/server/delegationTypes.ts). | [Requests](../webapp/src/server/hostRequests.ts), [grants](../webapp/src/server/delegation.ts), [SSH](../webapp/src/server/delegatedSsh.ts), [host worker](../scripts/delegated-host/host.mjs), [provisioner](../scripts/delegated-host/provision.mjs), [gateway](../scripts/delegated-host/gateway.mjs) |
| [Personal workspaces](../src/shared/workspace.ts) | [Tree labels](../src/shared/workspaceMessages.ts), [settings](../src/shared/workspaceProfile.ts), [settings labels](../src/shared/workspaceProfileMessages.ts), [files](../src/shared/vault.ts), [file labels](../src/shared/vaultMessages.ts). | [Ownership and grants](../webapp/src/server/workspaces.ts), [contract](../webapp/src/server/workspaceTypes.ts), [profiles](../webapp/src/server/workspaceProfile.ts), [vault](../webapp/src/server/vault.ts), [optional runner](../webapp/src/server/workspaceRunner.ts), [socket service](../scripts/workspace-runner/worker.mjs) |
| [Shared chat](../src/shared/roomChat.ts) | Protected conversations, threads and todos. [Permissions](../src/shared/roomAccess.ts), [forms](../src/shared/forms.ts) and [desktop sign-in](../src/main/sharedChats.ts). | [Server](../webapp/src/server/rooms.ts), [conversation](../webapp/src/server/conversation.ts), [types](../webapp/src/server/roomTypes.ts) |
| [`shared/dom.ts`](../src/shared/dom.ts) | Element builder, Markdown (marked + DOMPurify), toasts, modals, in-app image viewer for chat images (`img.msg-img`, `.md img`; desktop and webapp) | [`h`](../src/shared/dom.ts), [`renderMarkdown`](../src/shared/dom.ts), [`openModal`](../src/shared/dom.ts), [`wireImageZoom`](../src/shared/dom.ts), [`openImageViewer`](../src/shared/dom.ts) |
| [`shared/openExternal.ts`](../src/shared/openExternal.ts) | Opening chat links (click handler of [`renderMarkdown`](../src/shared/dom.ts)): on the desktop (`__TAURI_INTERNALS__`) a picker of browsers / PDF viewers over [`opener.rs`](../src-tauri/src/opener.rs), in a browser (webapp) a normal `window.open`; PDFs get their own kind and choice, the choice per kind lives in module memory for the app session only ("Change" in the toast forgets it); tested in `openExternal.test.ts` | [`openLink`](../src/shared/openExternal.ts), [`kindForUrl`](../src/shared/openExternal.ts), [`_setRemembered`](../src/shared/openExternal.ts), [`_getRemembered`](../src/shared/openExternal.ts), [`_forget`](../src/shared/openExternal.ts), [`OpenKind`](../src/shared/openExternal.ts) |
| [`shared/colors.ts`](../src/shared/colors.ts) | Pure chat colour logic: hex values, roles, CSS variables per theme, profile per host; tested in `colors.test.ts` | [`cleanColor`](../src/shared/colors.ts), [`colorVars`](../src/shared/colors.ts), [`profileFor`](../src/shared/colors.ts), [`cleanProfiles`](../src/shared/colors.ts), [`RoleColor`](../src/shared/colors.ts) |
| [`shared/sessionColors.ts`](../src/shared/sessionColors.ts) | Session colour names and the user's own descriptions: cleaning, fallback to the built-in name, swatch tooltip, legend rows; tested in `sessionColors.test.ts` | [`COLORS`](../src/shared/sessionColors.ts), [`colorLabel`](../src/shared/sessionColors.ts), [`colorTitle`](../src/shared/sessionColors.ts), [`colorLegend`](../src/shared/sessionColors.ts), [`cleanColorLabels`](../src/shared/sessionColors.ts) |
| [`shared/notifySound.ts`](../src/shared/notifySound.ts) | Sound when Pi is done, set apart from the system notification: off, a soft built-in tone (Web Audio) or an own audio file (data URL, ≤ 1 MB) with volume; played from `markSettled` in activity.ts, chosen in the settings (tested) | [`playNotifySound`](../src/shared/notifySound.ts), [`soundMode`](../src/shared/notifySound.ts), [`soundVolume`](../src/shared/notifySound.ts), [`soundFileProblem`](../src/shared/notifySound.ts) |
| [`shared/sessionNames.ts`](../src/shared/sessionNames.ts) | Names of new sessions: own name or date and time of the start (YYYY-MM-DD_hh-mm-ss), empty name falls back to date and time; used by the "New session" dialog, meant for the webapp too (tested) | [`newSessionName`](../src/shared/sessionNames.ts), [`timestampName`](../src/shared/sessionNames.ts), [`SessionNaming`](../src/shared/sessionNames.ts) |
| [`shared/daily.ts`](../src/shared/daily.ts) | The journal day (day sessions of a project, `Project.daily`), pure logic for desktop and webapp: which date a message belongs to (switch time, night rule "ask"/"keep"/"new"), the name of a day session, the key of the stored night answer, and the session that answers to a name (Pi's name or `SessionMeta.name`, the folder of the main project, newest first, several matches reported as `ambiguous`); tested in `daily.test.ts` | [`cleanDaily`](../src/shared/daily.ts), [`dailyName`](../src/shared/daily.ts), [`dailyDate`](../src/shared/daily.ts), [`nightKey`](../src/shared/daily.ts), [`dateKey`](../src/shared/daily.ts), [`dailyMatches`](../src/shared/daily.ts), [`findDailySession`](../src/shared/daily.ts), [`switchMinutes`](../src/shared/daily.ts) |
| [`shared/journalDefault.ts`](../src/shared/journalDefault.ts) | Which project the 📓 buttons open when nothing more specific says so: the project ticked as the default journal project (`Project.journalDefault`, in the project dialog while day sessions are on), read from the main project behind a subproject, so the flag travels with the project through the webapp sync; import-free and shared by desktop and webapp, tested on both sides (`src/shared/journalDefault.test.ts`, [`journalDefault.test.ts`](../webapp/test/journalDefault.test.ts)) | [`defaultJournalProject`](../src/shared/journalDefault.ts), [`journalStart`](../src/shared/journalDefault.ts), [`clearJournalDefault`](../src/shared/journalDefault.ts) |
| [`shared/barTarget.ts`](../src/shared/barTarget.ts) | The quick bar's settings (`ui.bar`) and what they resolve to: cleaning (defaults of 2.0.0, broken values repaired, the collector's minutes 1 … 120), the double-tap conflict between bar and call ("option" and "rightOption" are the same key), the notification setting of a session (its own → its project → fallback, `null` = today's rule); tested in `barTarget.test.ts` | [`defaultBar`](../src/shared/barTarget.ts), [`cleanBar`](../src/shared/barTarget.ts), [`cleanTarget`](../src/shared/barTarget.ts), [`collectMinutes`](../src/shared/barTarget.ts), [`tapConflict`](../src/shared/barTarget.ts), [`tapKey`](../src/shared/barTarget.ts), [`notifyFor`](../src/shared/barTarget.ts), [`notifySetting`](../src/shared/barTarget.ts) |
| [`shared/barTargetEdit.ts`](../src/shared/barTargetEdit.ts) | The "PiBar" settings section as pure logic (spec 2.3): [`checkBarSettings`](../src/shared/barTargetEdit.ts) checks the edited draft (a known mode, a project that exists, minutes 1 … 120) and [`saveBarSettings`](../src/shared/barTargetEdit.ts) writes it – a project a target points at gets the standard day settings when it has none, an existing `daily` is kept, a refused value writes nothing and a failed save puts the project back and lets the error reach the caller | [`checkBarSettings`](../src/shared/barTargetEdit.ts), [`saveBarSettings`](../src/shared/barTargetEdit.ts) |
| [`shared/barTargetEdit.test.ts`](../src/shared/barTargetEdit.test.ts) | Tests of the bar target settings: the check (rule 2a – unknown mode, day without a project, a project that is gone, minutes outside 1 … 120) and the write (day settings added once, an existing `daily` kept, a refused value writes nothing, a failed save rolls the project back and propagates the error) | – |
| [`shared/barTaps.ts`](../src/shared/barTaps.ts) | The two double-tap bindings of the settings (`ui.doubleTap`, `ui.bar.callTap`): which pair may be committed (a clash with the bar's key is refused before any command runs) and the commit itself, one after the other, so two dialogs cannot interleave; an error of the Rust command reaches its caller, nothing falls back to a default; tested in `barTaps.test.ts` | [`checkTapPair`](../src/shared/barTaps.ts), [`commitTaps`](../src/shared/barTaps.ts), [`TapPair`](../src/shared/barTaps.ts) |
| [`shared/barPick.ts`](../src/shared/barPick.ts) | What the quick bar preselects and sends (spec 2.3) and which journal day its day session belongs to (2.2), pure logic: the target of a slot, when the ⇄ switch goes back to the standard target (`slotOnOpen`), the key of the stored night answer (`nightStoreKey`, the same format as the webapp's), the journal day with its name and ask flag (`journalDay`), whether yesterday's day session exists (`hasYesterdaySession`), the labels of a target, the dropdown values (`parseValue`) and the payload of a send (`barSend`: `kind: "bar"` plus the journal day); nothing here writes – the settings stay in `ui.bar` and the session is found or created by the main window; tested in `barPick.test.ts` | [`slotTarget`](../src/shared/barPick.ts), [`hasAlternative`](../src/shared/barPick.ts), [`slotOnOpen`](../src/shared/barPick.ts), [`barSwitchAt`](../src/shared/barPick.ts), [`journalDay`](../src/shared/barPick.ts), [`hasYesterdaySession`](../src/shared/barPick.ts), [`targetLabel`](../src/shared/barPick.ts), [`parseValue`](../src/shared/barPick.ts), [`barSend`](../src/shared/barPick.ts), [`placeOf`](../src/shared/barPick.ts) |
| [`shared/collector.ts`](../src/shared/collector.ts) | The bar's collector, pure logic: collected notes with their time and target, the target key (`groupOfTarget`), adding and removing without touching what is stored, the groups that are due (X minutes after the **last** note of their target), the one message they become and the notes of one target for the bar's row; plus the `quick-collect` / `collector-*` bridge to the bar (P8, spec 2.6). The storage and the timer belong to the caller (`src/main/collector.ts`); tested in `collector.test.ts` | [`newEntryId`](../src/shared/collector.ts), [`groupOfTarget`](../src/shared/collector.ts), [`cleanEntries`](../src/shared/collector.ts), [`addEntry`](../src/shared/collector.ts), [`removeEntry`](../src/shared/collector.ts), [`dueGroups`](../src/shared/collector.ts), [`nextDueAt`](../src/shared/collector.ts), [`composeCollected`](../src/shared/collector.ts), [`notesOf`](../src/shared/collector.ts), [`clockTime`](../src/shared/collector.ts), [`countdownText`](../src/shared/collector.ts), [`CollectorEvent`](../src/shared/collector.ts), [`CollectorState`](../src/shared/collector.ts) |
| [`shared/sessionStartMeta.ts`](../src/shared/sessionStartMeta.ts) | Meta patch of the "New session" dialog: the group and colour chosen at the start go onto the session's key before the first message, and the notification hook stores its setting only while it deviates from the pre-filled value (spec 2.7); only chosen values, null = no meta write (tested in `sessionStartMeta.test.ts`) | [`startMetaPatch`](../src/shared/sessionStartMeta.ts), [`notifyPatch`](../src/shared/sessionStartMeta.ts) |
| [`shared/pendingSessions.ts`](../src/shared/pendingSessions.ts) | Sessions without a file yet, pure logic: stable ids (`new-<time>-<random>`, survive a restart), pending-key recognition, placeholder entries of a host (meta with `cwd` + `createdAt`, no open tab), the meta migration to the file key; pending keys never take part in the webapp sync; tested in `pendingSessions.test.ts` | [`newPendingId`](../src/shared/pendingSessions.ts), [`isPendingKey`](../src/shared/pendingSessions.ts), [`isPlaceholder`](../src/shared/pendingSessions.ts), [`placeholdersOf`](../src/shared/pendingSessions.ts), [`migratedMeta`](../src/shared/pendingSessions.ts), [`pendingIdOf`](../src/shared/pendingSessions.ts) |
| [`shared/sessionCopy.ts`](../src/shared/sessionCopy.ts) | Copying a session, pure logic for desktop and webapp: which settings of the original go along ([`COPIED_SETTINGS`](../src/shared/sessionCopy.ts): colour, group, context and plan mode, tools, background, view, temperature, journal, subagents at once, agent, subproject – not name, pin, unread, runs, order, parent link), the model choice (`SAME_MODEL` keeps preset/model/thinking, a preset id replaces them) and the label of the original's model; tested in `sessionCopy.test.ts` | [`copiedMeta`](../src/shared/sessionCopy.ts), [`SAME_MODEL`](../src/shared/sessionCopy.ts), [`modelOfMeta`](../src/shared/sessionCopy.ts), [`CopyChoice`](../src/shared/sessionCopy.ts) |
| [`shared/presetPicker.ts`](../src/shared/presetPicker.ts) | Model preset buttons of the session dialogs (new session, copy a session; desktop and webapp): the presets as options with model and thinking level, a grid that draws the dialog's own options first | [`presetPicker`](../src/shared/presetPicker.ts), [`presetOptions`](../src/shared/presetPicker.ts), [`PresetOption`](../src/shared/presetPicker.ts) |
| [`shared/llmLimits.ts`](../src/shared/llmLimits.ts) | LLM limits, the part the desktop and the admin page need: parse and clean the limits per provider (`LlmLimit`), the provider of a model key, and how many subagents of a session run at once (session choice, else the global mode); tested in `llmLimits.test.ts`. The queue itself is [`slotGate.ts`](../webapp/src/server/slotGate.ts) in the webapp server, which repeats `parseLimit`/`cleanLlmLimits` (the server imports nothing from here) | [`providerOfModel`](../src/shared/llmLimits.ts), [`parseLimit`](../src/shared/llmLimits.ts), [`cleanLlmLimits`](../src/shared/llmLimits.ts), [`subagentLimit`](../src/shared/llmLimits.ts) |
| [`shared/sendQueue.ts`](../src/shared/sendQueue.ts) | "Send to the queue", pure choice: which queued messages may start now (session idle, its first message only, one per provider and none while another session works with it) and an item's place per provider; tested in `sendQueue.test.ts` | [`nextToStart`](../src/shared/sendQueue.ts), [`placeOf`](../src/shared/sendQueue.ts) |
| [`shared/otherRuns.ts`](../src/shared/otherRuns.ts) | The line about other running sessions, for desktop and webapp: order, times, button; tested in `otherRuns.test.ts` | [`renderOtherRuns`](../src/shared/otherRuns.ts), [`sinceLabel`](../src/shared/otherRuns.ts) |
| [`shared/collectBox.ts`](../src/shared/collectBox.ts) | Collected messages per session in this device's localStorage and the choice "always collect", for desktop and webapp; tested in `collectBox.test.ts` | [`CollectBox`](../src/shared/collectBox.ts), [`collectedMessage`](../src/shared/collectBox.ts) |
| [`shared/collectView.ts`](../src/shared/collectView.ts) | The bar with the collected messages: count, "Send now", back into the input, remove | [`renderCollected`](../src/shared/collectView.ts) |
| [`shared/presets.ts`](../src/shared/presets.ts) | Pure preset logic, tested in `presets.test.ts`: split model keys, clean presets, move a preset in the order, match a session's model, resolve a session's saved choice, pick the preset a new session starts with | [`matchPreset`](../src/shared/presets.ts), [`cleanPresets`](../src/shared/presets.ts), [`movePreset`](../src/shared/presets.ts), [`splitModelKey`](../src/shared/presets.ts), [`resolveChoice`](../src/shared/presets.ts), [`presetForNewSession`](../src/shared/presets.ts), [`ModelChoice`](../src/shared/presets.ts) |
| [`shared/diff.ts`](../src/shared/diff.ts) | Line diff for the editor's diff view, tested in `diff.test.ts` | [`diffLines`](../src/shared/diff.ts), [`hunks`](../src/shared/diff.ts), [`diffStats`](../src/shared/diff.ts) |
| [`shared/format.ts`](../src/shared/format.ts) | Pure formatters, tested in `format.test.ts` | [`shortModel`](../src/shared/format.ts), [`cleanTitle`](../src/shared/format.ts), [`withScreenText`](../src/shared/format.ts), [`withAnswerStyle`](../src/shared/format.ts), [`stripAnswerStyle`](../src/shared/format.ts), [`tokensPerSecond`](../src/shared/format.ts), [`relTime`](../src/shared/format.ts) |
| [`shared/thinkingLevels.ts`](../src/shared/thinkingLevels.ts) | Thinking levels per model: session tabs (desktop + webapp) remember what Pi's `get_available_thinking_levels` reported; quick launcher and preset editors offer only those (fallback: full list), tested in `thinkingLevels.test.ts` | [`rememberLevels`](../src/shared/thinkingLevels.ts), [`levelsFor`](../src/shared/thinkingLevels.ts) |
| [`shared/chatViews.ts`](../src/shared/chatViews.ts) | The four chat views (natural, semi, technical, debug) with labels and descriptions, and whether a saved value is one of them: the header dropdown, the settings and a project's default view use them | [`VIEWS`](../src/shared/chatViews.ts), [`isChatMode`](../src/shared/chatViews.ts) |
| [`shared/toolGroups.ts`](../src/shared/toolGroups.ts) | Tool groups for the semi view: a run of tool calls (also across tool-only answers, until answer text comes) becomes one small closed list whose head shows the count and the newest call; opening it lists the tool cards closed. Invisible in the other views (`display: contents`). Used by `sessionTab.ts` and the webapp's `chatRender.ts` | [`placeTool`](../src/shared/toolGroups.ts), [`refreshToolGroup`](../src/shared/toolGroups.ts) |
| [`shared/toolArgsView.ts`](../src/shared/toolArgsView.ts) | Tool cards readable: a tool call's arguments as "key: value" lines and labelled code blocks (bash command as bash, the old/new text of an edit as red/green blocks and the content of a write in the file's language, other objects as JSON), highlighted with highlight.js (plain above 60 000 characters); a read result in the file's language; raw JSON while the arguments stream in, in a box that stays the same element so it can be scrolled ([`renderLiveText`](../src/shared/toolArgsView.ts), also for the output of a running tool). Used by `sessionTab.ts` and the webapp's `chatRender.ts`; tested in `toolArgsView.test.ts` | [`toolArgParts`](../src/shared/toolArgsView.ts), [`langForPath`](../src/shared/toolArgsView.ts), [`renderToolArgs`](../src/shared/toolArgsView.ts), [`renderLiveText`](../src/shared/toolArgsView.ts), [`codeBlock`](../src/shared/toolArgsView.ts), [`resultLang`](../src/shared/toolArgsView.ts) |
| [`shared/followEnd.ts`](../src/shared/followEnd.ts) | Following the end of a growing scroll area: when the user's scrolling pauses it and when it goes on. Used by the chat (`autoScroll.ts`) and the boxes of running tool calls (`toolArgsView.ts`); tested in `followEnd.test.ts` | [`followAfterScroll`](../src/shared/followEnd.ts) |
| [`shared/projects.ts`](../src/shared/projects.ts) | Which project a session belongs to: same host and working folder inside the project's folder, the innermost folder wins; the order of the project list for desktop and webapp: `Project.order` (synced) sorts, main projects can be filed in project folders (`Project.folder`, a folder is one unit placed where its first project is), moves renumber `order` and return the changed projects (generic over `Placed`, so it arranges the hosts too); tested in `projects.test.ts` | [`projectAt`](../src/shared/projects.ts), [`sortProjects`](../src/shared/projects.ts), [`projectUnits`](../src/shared/projects.ts), [`projectFolders`](../src/shared/projects.ts), [`folderOf`](../src/shared/projects.ts), [`moveProject`](../src/shared/projects.ts), [`stepProject`](../src/shared/projects.ts), [`stepFolder`](../src/shared/projects.ts), [`moveFolder`](../src/shared/projects.ts), [`fileInFolder`](../src/shared/projects.ts), [`renameFolder`](../src/shared/projects.ts) |
| [`shared/listFolders.ts`](../src/shared/listFolders.ts) | Folders of the list for desktop and webapp: colour and open/closed state per folder (`ListFolder`, id `p:<name>` for project folders, `h:<name>` for host folders) and the places of the hosts (`HostPlace`: order and folder); tested in `listFolders.test.ts` | [`folderLook`](../src/shared/listFolders.ts), [`patchedLook`](../src/shared/listFolders.ts), [`placesOf`](../src/shared/listFolders.ts), [`storePlaces`](../src/shared/listFolders.ts), [`orderHosts`](../src/shared/listFolders.ts), [`hostUnits`](../src/shared/listFolders.ts) |
| [`shared/projectPrompt.ts`](../src/shared/projectPrompt.ts) | Pi's system prompt in a project's sessions: Pi's default with the specification appended, the project's own system prompt instead, or none (only the specification); gives the parts of the prompt file and whether it replaces Pi's default; tested in `projectPrompt.test.ts` | [`promptPlan`](../src/shared/projectPrompt.ts), [`systemPromptMode`](../src/shared/projectPrompt.ts), [`isSystemPromptChoice`](../src/shared/projectPrompt.ts), [`specSection`](../src/shared/projectPrompt.ts), [`PromptPlan`](../src/shared/projectPrompt.ts) |
| [`shared/subprojects.ts`](../src/shared/subprojects.ts) | Subprojects, pure logic for desktop and webapp: chain and dotted name ("PiBar.Webapp.Login"), children and descendants, inherited settings (`Project.own`), the specifications of a chain, the (sub)project of a session (`SessionMeta.subproject`), deleting; tested in `subprojects.test.ts` | [`projectChain`](../src/shared/subprojects.ts), [`mainOf`](../src/shared/subprojects.ts), [`pathName`](../src/shared/subprojects.ts), [`childrenOf`](../src/shared/subprojects.ts), [`descendants`](../src/shared/subprojects.ts), [`ownsSetting`](../src/shared/subprojects.ts), [`resolveProject`](../src/shared/subprojects.ts), [`sessionProject`](../src/shared/subprojects.ts), [`removeProject`](../src/shared/subprojects.ts), [`PROJECT_SETTINGS`](../src/shared/subprojects.ts) |
| [`shared/tree.ts`](../src/shared/tree.ts) | Relative paths → folder tree, tested in `tree.test.ts` | [`buildTree`](../src/shared/tree.ts), [`countFiles`](../src/shared/tree.ts) |
| [`shared/call.ts`](../src/shared/call.ts) | Call mode for both apps: the phase machine of a call (listening, recording, transcribing, waiting, speaking), ⏸/▶ in every phase, 🔒 for push-to-talk, the pieces of a long recording, the question after 30 minutes and the draft when a call ends (hanging up closes the microphone at once, `ending` shows it, and drops a piece in which nobody speaks). Sending, transcription, speech and the draft come from the app ([`CallHost`](../src/shared/call.ts)); the pure parts stand apart in `callVad.ts`, `callAudio.ts`, `callSegments.ts`, `callLatch.ts`, `callTiming.ts`, `callAsk.ts`, `callDraft.ts` and `callSpeech.ts`; the controller tests share the stubbed environment of [`callEnv.ts`](../src/shared/callEnv.ts) (`call.pause.test.ts`, `call.segments.test.ts`, `call.hangup.test.ts`) | [`CallController`](../src/shared/call.ts) [`CallHost`](../src/shared/call.ts) [`CallPhase`](../src/shared/call.ts) [`AskAnswer`](../src/shared/call.ts) |
| [`shared/callEnv.ts`](../src/shared/callEnv.ts) | The test environment of the call controller (not a test itself): stubbed microphone, recorder, analyser and app, shared by the three controller test files | [`useCallEnv`](../src/shared/callEnv.ts), [`makeEnv`](../src/shared/callEnv.ts), [`start`](../src/shared/callEnv.ts), [`settle`](../src/shared/callEnv.ts), [`speakInto`](../src/shared/callEnv.ts), [`talk`](../src/shared/callEnv.ts), [`holdToTalk`](../src/shared/callEnv.ts) |
| [`shared/callVad.ts`](../src/shared/callVad.ts) | Call settings with their defaults (`CallCfg`, Rust `CallCfg`), the voice activity detection (start/end/discard of what was said, the noise floor – digital silence of a starting microphone is not measured, a level far below the loudest part of what was said is quiet, a steady noise is discarded and becomes the floor, the quiet time a piece is cut at) and the level in dBFS; pure, tested in `callVad.test.ts` | [`Vad`](../src/shared/callVad.ts) [`levelDb`](../src/shared/callVad.ts) [`callCfg`](../src/shared/callVad.ts) [`CallCfg`](../src/shared/callVad.ts) [`DEFAULT_CALL`](../src/shared/callVad.ts) |
| [`shared/upload.ts`](../src/shared/upload.ts) | Upload a file to a host in pieces of 8 MB (desktop and webapp), with progress and cleanup after an error; tested in `upload.test.ts` | [`uploadToHost`](../src/shared/upload.ts), [`sendInPieces`](../src/shared/upload.ts) |
| [`shared/callAudio.ts`](../src/shared/callAudio.ts) | Microphone of a running call: opens it once, the level from the audio worklet `callLevel.worklet.js` in the audio thread (a timer only as fallback) and the recording of the current piece; no level (or only digital silence) 3 s after the start rebuilds the context once with the timer reading; `cutPiece` ends a piece and starts the next one at once, so there is no gap and no piece is lost | [`CallAudio`](../src/shared/callAudio.ts) [`toWavBase64`](../src/shared/callAudio.ts) [`pickMime`](../src/shared/callAudio.ts) [`toBase64`](../src/shared/callAudio.ts) |
| [`shared/callSegments.ts`](../src/shared/callSegments.ts) | When a long recording is cut (about every 60 s where the room is quiet, at the latest after 120 s) and how the pieces are put back together in order; pure, tested in `callSegments.test.ts` | [`cutSegment`](../src/shared/callSegments.ts) [`SegmentTexts`](../src/shared/callSegments.ts) |
| [`shared/callLatch.ts`](../src/shared/callLatch.ts) | Push-to-talk state machine: hold to talk, 🔒 latches the recording, tapping 🔒 or the talk button ends it and sends what was said; pure, tested in `callLatch.test.ts` | [`PttLatch`](../src/shared/callLatch.ts) |
| [`shared/callTiming.ts`](../src/shared/callTiming.ts) | Time rules of a running recording: the shown length ("Recording mm:ss"), the question after 30 minutes and its 5-minute timeout; pure, tested in `callTiming.test.ts` | [`mmss`](../src/shared/callTiming.ts) [`askDue`](../src/shared/callTiming.ts) [`askTimedOut`](../src/shared/callTiming.ts) [`ASK_AFTER_MS`](../src/shared/callTiming.ts) [`ASK_TIMEOUT_MS`](../src/shared/callTiming.ts) |
| [`shared/callAsk.ts`](../src/shared/callAsk.ts) | The question after 30 minutes of a recording: when it is due, that only one is open at a time, and what the answer does (go on, or end the recording so its text becomes a draft); tested in `callAsk.test.ts` | [`AskWatch`](../src/shared/callAsk.ts) |
| [`shared/callDraft.ts`](../src/shared/callDraft.ts) | The words of a call as one text: the pieces are transcribed one after another, kept in order and handed over as a draft (`CallHost.draft`) when the recording ends; a draft the app refuses keeps the words; tested in `callDraft.test.ts` | [`CallDraft`](../src/shared/callDraft.ts) |
| [`shared/callSpeech.ts`](../src/shared/callSpeech.ts) | Reading Pi answer aloud during a call: ⏸ holds the reading, ▶ goes on there, an answer that arrived while paused waits ("Answer ready") and an interrupted answer is dropped; tested in `callSpeech.test.ts` | [`CallSpeech`](../src/shared/callSpeech.ts) |
| [`shared/speechPause.ts`](../src/shared/speechPause.ts) | Pure support for pausing reading aloud in both apps: the text split into sentences (WebKit cannot resume `speechSynthesis`, so the paused sentence is read again) and a pause we asked for told apart from one that ended the reading; tested in `speechPause.test.ts` | [`splitSentences`](../src/shared/speechPause.ts) [`sentenceStart`](../src/shared/speechPause.ts) [`PauseMark`](../src/shared/speechPause.ts) |
| [`shared/callBar.ts`](../src/shared/callBar.ts) | Bar of a running call for both apps (`callBar.css`): phase, red pulsing point with "Recording mm:ss", level, what was heard, auto/push-to-talk, talk button (or hold Space) with 🔒, ⏸/▶ instead of mute, hang up, the hint of a recording that ended, and the inline question after 30 minutes with [Continue]/[End] and a soft tone (`ask`); tapping the level meter shows a diagnosis line (`CallController.diag`: level, floor, threshold, phase, level source, context state; kept per device) | [`CallBar`](../src/shared/callBar.ts) |
| [`shared/speed.ts`](../src/shared/speed.ts) | Model speed per call, pure: generation (output tokens from the first token to the end) and prefill (input + cache write up to the first token), last answer and average; the statistics rows of both apps; tested in `speed.test.ts` | [`SpeedMeter`](../src/shared/speed.ts), [`addSpeedSample`](../src/shared/speed.ts), [`speedRows`](../src/shared/speed.ts), [`promptTokens`](../src/shared/speed.ts), [`SpeedStats`](../src/shared/speed.ts) |
| [`shared/wav.ts`](../src/shared/wav.ts) | Recordings as 16 kHz mono WAV before transcription (browsers record WebM/MP4, whisper.cpp reads only WAV); used by dictation and the call mode; tested in `wav.test.ts` | [`toWav`](../src/shared/wav.ts), [`encodeWav`](../src/shared/wav.ts) |
| [`shared/loudness.ts`](../src/shared/loudness.ts) | Loudness of the voice that reads answers aloud, for both apps: the audio of a speech service is measured without its pauses, lifted to a usual speech level (−16 dBFS), multiplied by the volume of the settings (`voice.tts.volume`) and limited so it never distorts; tested in `loudness.test.ts` | [`levelAudio`](../src/shared/loudness.ts), [`levelSpeech`](../src/shared/loudness.ts), [`speechLevel`](../src/shared/loudness.ts), [`voiceVolume`](../src/shared/loudness.ts) |
| [`shared/voice.ts`](../src/shared/voice.ts) | Microphone recording, mic and improve buttons for both windows, reading aloud with ⏸/▶ (`pauseSpeaking`, `resumeSpeaking`, `isSpeechPaused`) – a pause we asked for does not end the reading; the optional `onDictated` hook of `wireVoice` fires when a dictation ended and its text is in the input (the quick bar turns the whole input into one collected note, spec 2.6); tested in `voice.test.ts` | [`wireVoice`](../src/shared/voice.ts), [`startRecording`](../src/shared/voice.ts), [`stopRecording`](../src/shared/voice.ts), [`speak`](../src/shared/voice.ts), [`pauseSpeaking`](../src/shared/voice.ts), [`resumeSpeaking`](../src/shared/voice.ts), [`isSpeechPaused`](../src/shared/voice.ts), [`improve`](../src/shared/voice.ts), [`DEFAULT_IMPROVE_PROMPT`](../src/shared/voice.ts) |
| [`shared/git.ts`](../src/shared/git.ts) | Git status line and file letters in the tree; tested in `git.test.ts` | [`gitLine`](../src/shared/git.ts), [`gitInline`](../src/shared/git.ts), [`gitMark`](../src/shared/git.ts), [`gitStatusFor`](../src/shared/git.ts) |
| [`shared/icons.ts`](../src/shared/icons.ts) | Line icons (SVG) instead of emoji: reminder, gear, check, more, close, journal, screen, temperature, lock, phone, … | [`icon`](../src/shared/icons.ts), [`iconSvg`](../src/shared/icons.ts) |
| [`shared/theme.ts`](../src/shared/theme.ts) | Colour scheme for both windows (auto / light / dark) | [`applyTheme`](../src/shared/theme.ts), [`nextTheme`](../src/shared/theme.ts) |

### Tools

| File | Purpose |
| --- | --- |
| [`dev/fake-pi.mjs`](../dev/fake-pi.mjs) | Fake Pi: simulates streaming, thinking, a tool call, `--list-models`, the `/temperature` command with its status line |
| [`scripts/check-codemap.mjs`](../scripts/check-codemap.mjs) | Checks all code references in the docs |
| [`scripts/check-version.mjs`](../scripts/check-version.mjs) | Same version in package files, Tauri, Cargo and both READMEs |
| [`scripts/install-mac.sh`](../scripts/install-mac.sh) | `npm run app:install`: build the release app and install it to `/Applications` |

### Webapp (`webapp/`)

Mobile web version of PiBar (decision: [ADR 0007](adr/0007-webapp.md), plan: [`WEBAPP_TASKS.md`](../WEBAPP_TASKS.md)). Own Node package (`webapp/package.json`): Express + ws, strict TypeScript, tests via `node:test`/tsx; `cd webapp && npm run check` (typecheck server + client, tests, build). The server reaches the Pi hosts itself over SSH: the Rust modules of `src-tauri/src/` are ported 1:1 to `webapp/src/server/host/` (same shell scripts) and exposed as commands with the Tauri names (`POST /api/cmd/<name>`). The client (Vite, `webapp/client/`) reuses `src/shared/` (alias `@shared`; Tauri APIs resolve to stubs). The desktop signs in as a webapp user and syncs that user's organisation of the session list with an API token (`POST /api/desktop/login`, `POST /api/sync/meta`). Tests: one file per area in `webapp/test/`.

| File | Purpose |
| --- | --- |
| [`webapp/server.ts`](../webapp/server.ts) | Entry: real `http.createServer` + socket hub, config-update broadcast, PORT/`COOKIE_SECURE` validation; builds the command registry and `HostExec` over SSH (`SSH_DIR`) |
| [`webapp/src/server/ws.ts`](../webapp/src/server/ws.ts) | Socket hub on `/ws`: login required (cookie upgrade only from our own origin), ping/pong heartbeat, `broadcast` to logged-in users, Pi events per subscribed handle with replay after a reconnect (`subscribe`/`since`, `pi/reload` when the buffer no longer has them), host rights checked on every event ([`createSocketHub`](../webapp/src/server/ws.ts)) |
| [`webapp/src/server/host/pi.ts`](../webapp/src/server/host/pi.ts) | Port of [`pi.rs`](../src-tauri/src/pi.rs): one `pi --mode rpc` per open session, answers to waiting commands, everything else an event with a sequence number in a ring buffer; a session already running in the webapp is joined, never started twice; the session file is learned from every `get_state` answer (a new session gets it with its first message, fork/switch change it; the manager asks itself on `agent_start`/`message_end` while unknown and after `agent_settled`) and reported via `onPath`, so `activity` and `pi_list` name it; idle processes nobody watches are closed ([`PiManager`](../webapp/src/server/host/pi.ts)) |
| [`webapp/src/server/cmd/pi.ts`](../webapp/src/server/cmd/pi.ts) | `pi_open`, `pi_attach` (webapp: joined?, streaming?, last seq; `appendPrompt` / `systemPrompt` become Pi's flags, [`promptArgs`](../webapp/src/server/host/pi.ts)), `pi_send`, `pi_reply`, `pi_stderr`, `pi_close`; handle commands check the host rights |
| [`webapp/src/server/app.ts`](../webapp/src/server/app.ts) | Express routes: CSP (no inline scripts), `trust proxy` for private networks, health (no auth), command router on `/api/cmd`, login (HttpOnly cookie + token, rate-limited, same-origin only)/logout/logout-all, own account (`/api/me`, settings, password), user management (admin only, last-admin guard), hosts (GET: the hosts the user may use; POST/PATCH/DELETE admin only; delete removes the host from user lists), shared settings (admin), file download route, API tokens and desktop sync (`routes/`), static client + SPA fallback, CORS allow-list (desktop sync from the Tauri WebView) |
| [`webapp/src/server/commands.ts`](../webapp/src/server/commands.ts) | Command router: registry, login, admin gate, `hostId` check + resolution into `ctx.host`, errors as `{ error }` (`CommandError` keeps its status, host errors carry stderr), argument helpers |
| [`webapp/src/server/cmd/index.ts`](../webapp/src/server/cmd/index.ts) | Collects the command modules into one registry (`createRegistry`); built-in `ping` |
| [`webapp/src/server/cmd/hosts.ts`](../webapp/src/server/cmd/hosts.ts) | `test_host` (`<pi> --version` on the host) |
| [`webapp/src/server/cmd/sessions.ts`](../webapp/src/server/cmd/sessions.ts) | `list_sessions`, `delete_sessions`, `copy_session`, `session_outlines` |
| [`webapp/src/server/host/sessions.ts`](../webapp/src/server/host/sessions.ts) | Port of [`sessions.rs`](../src-tauri/src/sessions.rs) (list, outlines, delete, copy; same scripts and parsing): [`copySession`](../webapp/src/server/host/sessions.ts), [`parseList`](../webapp/src/server/host/sessions.ts), [`firstText`](../webapp/src/server/host/sessions.ts), [`isSessionFile`](../webapp/src/server/host/sessions.ts) |
| [`webapp/src/server/hosts.ts`](../webapp/src/server/hosts.ts) | Hosts of the webapp (HostCfg fields: SSH target/user/port, Pi command, default folder, colour profile), strict validation of the SSH fields ([`validateHostInput`](../webapp/src/server/hosts.ts)), migration of the old `{kind, address}` entries ([`parseHostRecord`](../webapp/src/server/hosts.ts)) |
| [`webapp/src/server/host/hostexec.ts`](../webapp/src/server/host/hostexec.ts) | Port of [`hostexec.rs`](../src-tauri/src/hostexec.rs): `sq`, `shellPath`, `PATH_PREAMBLE`, `sshArgs` (BatchMode, connection sharing, `--` before the target; with `SSH_DIR`: own key, `known_hosts`, `StrictHostKeyChecking=yes`, no user config), `HostExec.runShell`/`spawnPi`; runner exchangeable: `SshRunner` (production), `LocalRunner` (bash with a fake `$HOME`, tests) |
| [`webapp/src/server/auth.ts`](../webapp/src/server/auth.ts) | Async scrypt hashing with per-user salt, `timingSafeEqual`, admin bootstrap (env or random password printed once) |
| [`webapp/src/server/store.ts`](../webapp/src/server/store.ts) | JSON persistence under `DATA_DIR` (atomic tmp+rename, users/tokens mode 0600), users with `hostIds` and own `settings` (`parseUserRecord` migrates the old single `host`), token records with 30-day TTL + pruning, hosts store (`hosts.json`, source "pibar" upserted on sync / "manual" via admin, never deleted on sync), validated reload |
| [`webapp/src/server/rateLimit.ts`](../webapp/src/server/rateLimit.ts) | Dependency-free sliding-window login limiter per IP (10/min → 429) |
| [`webapp/src/server/validation.ts`](../webapp/src/server/validation.ts) | Runtime shape checks mirroring `ConfigPayload` from `configExchange.ts` at every JSON boundary |
| [`webapp/src/server/helpers.ts`](../webapp/src/server/helpers.ts) | Token from Bearer or session cookie, cross-site guard (`isSameOrigin`), `requireAuth` (401/403) / `requireAdmin` (403) middleware, `userForRequest` (WebSocket upgrades), `canUseHost` (host access rule of the command router) |
| [`webapp/src/server/types.ts`](../webapp/src/server/types.ts) | `ConfigPayload` (optional `hosts`), `HostInfo`/`HostRecord`, `PublicUser`, `Role` — contract with the desktop side |
| [`webapp/vite.config.ts`](../webapp/vite.config.ts) | Client build `client/` → `dist/client`; aliases `@shared` → `src/shared`, `@tauri-apps/api/*` → stub, marked/dompurify/highlight.js from `webapp/node_modules`; dev proxy for `/api` and `/ws` |
| [`webapp/client/src/main.ts`](../webapp/client/src/main.ts) | Client entry: login check (`/api/me`), app shell with tab bar (Sessions · Chat · Files · More), hash routes, WebSocket with offline banner |
| [`webapp/client/src/freshVersion.ts`](../webapp/client/src/freshVersion.ts), [`freshVersionPlan.ts`](../webapp/client/src/freshVersionPlan.ts) | A home screen app keeps its old page after a deploy: when the page comes back or the connection is there again, compare the hashed files the server names with the running ones; load again when nothing gets lost, else offer it in a bar; the plan is tested in `webapp/test/freshVersion.test.ts` | [`checkVersion`](../webapp/client/src/freshVersion.ts), [`watchVersion`](../webapp/client/src/freshVersion.ts), [`nextStep`](../webapp/client/src/freshVersionPlan.ts), [`buildOf`](../webapp/client/src/freshVersionPlan.ts) |
| [`webapp/client/src/state.ts`](../webapp/client/src/state.ts) | Client state (user, own settings, hosts, session lists per host), settings applied (theme, language, text size) and saved on the server, hash routes ([`go`](../webapp/client/src/state.ts), [`currentHost`](../webapp/client/src/state.ts)) |
| [`webapp/client/src/rest.ts`](../webapp/client/src/rest.ts) | REST calls outside the command router: login, own account, hosts, users; 401 → login screen |
| [`webapp/client/src/ui.ts`](../webapp/client/src/ui.ts) | Page header, empty states, form fields, buttons, confirmation dialog (on top of [`dom.ts`](../src/shared/dom.ts)) |
| [`webapp/client/src/style.css`](../webapp/client/src/style.css) | Mobile-first styles: light/dark tokens, safe areas, ≥ 44 px touch targets, dialogs as bottom sheets on phones |
| [`webapp/client/src/views/login.ts`](../webapp/client/src/views/login.ts) | Login screen |
| [`webapp/client/src/views/sessions.ts`](../webapp/client/src/views/sessions.ts) | Session list of one host: host switcher, search ([`search.ts`](../src/shared/search.ts)), date sections ([`sessionOrder.ts`](../src/shared/sessionOrder.ts)), detail sheet, journal buttons 📓 📞 in the head while a project has day sessions ([`journal.ts`](../webapp/client/src/views/journal.ts)) |
| [`webapp/client/src/views/journal.ts`](../webapp/client/src/views/journal.ts), [`journalPlan.ts`](../webapp/client/src/views/journalPlan.ts) | Journal of the webapp (spec 2.8): 📓 opens – 📞 opens plus calls – the day session of the journal project(s) (`journalProjects`: the main project behind every `daily`); the night question as a sheet when due (answer in localStorage per device, [`cleanNightAnswer`](../webapp/client/src/views/journalPlan.ts), [`nightStoreKey`](../webapp/client/src/views/journalPlan.ts)), then the day session is found with the same pure function as the desktop ([`findDailySession`](../src/shared/daily.ts) over the host's list_sessions data, placeholders included) or started like [`newSession.ts`](../webapp/client/src/views/newSession.ts) (project folder, subproject, [`dailyName`](../src/shared/daily.ts)); find-or-create is serialised per project ([`serialize`](../webapp/client/src/views/journalPlan.ts): a second tap reuses the running operation, an open day session without a file is reused via [`isDayChatOpen`](../webapp/client/src/views/journalPlan.ts), failures land as a toast); 📞 arms the call the chat starts once open, iOS-blocked starts get the big "Start call" button ([`takeArmedCall`](../webapp/client/src/views/journal.ts), [`chat.ts`](../webapp/client/src/views/chat.ts)); tested in [`journalPlan.test.ts`](../webapp/test/journalPlan.test.ts) |
| [`webapp/client/src/views/more.ts`](../webapp/client/src/views/more.ts) | Appearance (theme, language, text size), account (password, log out, log out everywhere), way to the administration |
| [`webapp/client/src/views/chat.ts`](../webapp/client/src/views/chat.ts) | Chat of one session: `pi_attach`, history (`get_messages`), live events with replay, Markdown answers, thinking and tool calls as cards, send/queue/stop, Pi's dialogs as sheets, exit box with reconnect (follows `SessionTab` in [`sessionTab.ts`](../src/main/sessionTab.ts)) |
| [`webapp/client/src/views/chatPending.ts`](../webapp/client/src/views/chatPending.ts) | Above the chat's input: other sessions working on this server (`pi_list`, `activity` messages) and the messages collected in this browser |
| [`webapp/client/src/socketBus.ts`](../webapp/client/src/socketBus.ts) | The page's one WebSocket shared by the views: send, (re)connect listeners, server messages that are not events |
| [`webapp/client/src/views/admin.ts`](../webapp/client/src/views/admin.ts) | Administration: hosts with SSH data and connection test, users with role and host rights |
| [`webapp/client/src/bridge.ts`](../webapp/client/src/bridge.ts) | The webapp's Tauri bridge: `invoke` = `POST /api/cmd/<command>` (rejects with the error string like Tauri, 401 → handler), `listen`/`emit`/`dispatchEvent` for events — so [`api.ts`](../src/shared/api.ts) runs unchanged ([`invoke`](../webapp/client/src/bridge.ts), [`listen`](../webapp/client/src/bridge.ts), [`dispatchEvent`](../webapp/client/src/bridge.ts)) |
| [`webapp/client/src/tauri.ts`](../webapp/client/src/tauri.ts) | Target of every `@tauri-apps/api/*` import of shared code: bridge functions plus window functions that do nothing |
| [`webapp/client/src/socket.ts`](../webapp/client/src/socket.ts) | WebSocket to `/ws`: events to the bridge's listeners, reconnect with backoff and when the page becomes visible again ([`connectSocket`](../webapp/client/src/socket.ts)) |
| [`webapp/src/server/meta.ts`](../webapp/src/server/meta.ts) | Organisation of the session list, one per user (`UserMetaStores`: `DATA_DIR/meta/<user id>.json`, seeded once from the old shared `meta.json`) and synced with that user's desktops: session metadata, groups, projects with `updatedAt`/tombstones (last writer wins), desktop host mapping (`mapDesktopHost`), one-time import of the old config payload |
| [`webapp/src/server/cmd/meta.ts`](../webapp/src/server/cmd/meta.ts) | `meta_get`, `meta_set_session`, `meta_save_group`/`meta_delete_group`, `meta_save_project`/`meta_delete_project` on the user's own organisation (host rights), `app_config_get` |
| [`webapp/src/server/notifyRule.ts`](../webapp/src/server/notifyRule.ts) | Which notification counts for a settled session on the server (spec 2.7): the session's `notify`, else the project's – the project it lies in (folder prefix like `projectAt`, "move to project" via `meta.project`, subproject via `meta.subproject`) with `notify` inherited over `parentId` unless the subproject keeps it; the webapp server imports nothing from `src/shared`, so the few pure helpers are rebuilt here (like [`slotGate.ts`](../webapp/src/server/slotGate.ts)); `null` = today's "was open" rule; tested in `webapp/test/notifyRule.test.ts` | [`notifyFor`](../webapp/src/server/notifyRule.ts), [`sessionProject`](../webapp/src/server/notifyRule.ts), [`projectAt`](../webapp/src/server/notifyRule.ts), [`notifyOwnerOf`](../webapp/src/server/notifyRule.ts) |
| [`webapp/src/server/slotGate.ts`](../webapp/src/server/slotGate.ts), [`llmGate.ts`](../webapp/src/server/llmGate.ts) | LLM limits: `SlotGate` is the pure queue (slots per provider and per user, users served in turn, lease against stuck turns); `LlmGate` puts it in front of `pi_send` – a prompt that starts a turn takes a slot of its provider (from `get_state`/`set_model` answers, `PiManager.modelOf`), waits with `pibar_queue` notices (`PiManager.notice`) and gives the slot back at `agent_settled`, process exit, refusal or a slash command; "queue message" (`pibarAfter` of `pi_send`) first waits for the sessions that work or wait at that moment, also without limits; messages written meanwhile follow; `abort` takes waiting messages back, `pi_attach` tells a page that joins later; admin command `llm_status` |
| [`webapp/src/server/appConfig.ts`](../webapp/src/server/appConfig.ts) | Shared settings (presets, quick actions, colour profiles, colour labels, voice, LLM limits); API keys stay on the server (`withoutSecrets`/`keepSecrets`); admin `GET/PUT /api/app-config` |
| [`webapp/src/server/apiTokens.ts`](../webapp/src/server/apiTokens.ts) | API tokens for desktop apps, one user each: secret returned once, SHA-256 hash stored, list per user, rename, revoke (one, all of a user), last use; old tokens without a user are dropped on load |
| [`webapp/src/server/sync.ts`](../webapp/src/server/sync.ts) | Shape of the desktop sync (request/answer), host-id mapping, clamping of future timestamps |
| [`webapp/src/server/routes/tokens.ts`](../webapp/src/server/routes/tokens.ts) | Desktop sign-in `POST /api/desktop/login` (name + password → API token of that user, rate-limited) and `POST /api/desktop/logout`, own tokens `/api/me/tokens*`, every token `/api/tokens*` (admin), `POST /api/sync/meta` (API token only, rate-limited; the token's user's organisation and the hosts that user may use) |
| [`webapp/src/server/routes/files.ts`](../webapp/src/server/routes/files.ts) | Streaming `GET /api/files/download` (rights + path guard, inline only for PDFs/images) and the body limit for one piece of `upload_file` (`MAX_PIECE`) |
| [`webapp/src/server/host/pathGuard.ts`](../webapp/src/server/host/pathGuard.ts) | Path guard run on the host: resolves `~` and symlinks, allows home, session folders and the default folder, refuses credential folders |
| [`webapp/src/server/host/files.ts`](../webapp/src/server/host/files.ts) | Port of [`files.rs`](../src-tauri/src/files.rs): list, read, image, HEAD version, write, create, upload, download, list_dirs, create_dir, delete |
| [`webapp/src/server/host/git.ts`](../webapp/src/server/host/git.ts) | Port of [`gitlog.rs`](../src-tauri/src/gitlog.rs) plus `createCommit` (only the chosen paths, message on stdin) |
| [`webapp/src/server/host/models.ts`](../webapp/src/server/host/models.ts) | Port of [`models.rs`](../src-tauri/src/models.rs) (`pi --list-models`) |
| [`webapp/src/server/host/agents.ts`](../webapp/src/server/host/agents.ts) | Port of [`agents.rs`](../src-tauri/src/agents.rs) with a stricter path check for prompt files; the project's prompt file ([`specFile`](../webapp/src/server/host/agents.ts), command `project_prompt_file`) takes only an agent prompt file in front ([`isAgentPromptFile`](../webapp/src/server/host/agents.ts)) |
| [`webapp/src/server/host/bg.ts`](../webapp/src/server/host/bg.ts) | Port of [`bg.rs`](../src-tauri/src/bg.rs): runs in the background, same `~/.pibar/<hash>.log/.pid` files |
| [`webapp/src/server/host/snapshot.ts`](../webapp/src/server/host/snapshot.ts) | Port of [`snapshot.rs`](../src-tauri/src/snapshot.rs): file states for going back, same refs as the desktop |
| [`webapp/src/server/host/diag.ts`](../webapp/src/server/host/diag.ts) | Port of [`diag.rs`](../src-tauri/src/diag.rs) |
| [`webapp/src/server/host/temp.ts`](../webapp/src/server/host/temp.ts) | Port of [`temp.rs`](../src-tauri/src/temp.rs) with a copy of the temperature extension (a test keeps it equal to the original) |
| [`webapp/src/server/host/subsession.ts`](../webapp/src/server/host/subsession.ts) | Port of [`subsession.rs`](../src-tauri/src/subsession.rs) with a copy of the subsession extension (command `subsession_install`; a test keeps it equal to the original) |
| [`webapp/src/server/host/lock.ts`](../webapp/src/server/host/lock.ts) | Session lock on the host, same scripts as [`lock.rs`](../src-tauri/src/lock.rs): `~/.pibar/<hash>.lock` written by the Pi start script, alive check, take-over |
| [`webapp/src/server/host/watch.ts`](../webapp/src/server/host/watch.ts) | `session_watch`, same script as [`watch.rs`](../src-tauri/src/watch.rs), plus the state of the server's own Pi (`run`, `busy`), so its answers are not taken for someone else's |
| [`webapp/client/src/views/chatSync.ts`](../webapp/client/src/views/chatSync.ts) | The open chat follows other devices, like [`sessionSync.ts`](../src/main/sessionSync.ts) of the desktop ([`ChatSync`](../webapp/client/src/views/chatSync.ts)); only while the page is visible |
| [`webapp/src/server/cmd/files.ts`](../webapp/src/server/cmd/files.ts), [`cmd/git.ts`](../webapp/src/server/cmd/git.ts), [`cmd/models.ts`](../webapp/src/server/cmd/models.ts), [`cmd/snapshot.ts`](../webapp/src/server/cmd/snapshot.ts), [`cmd/bg.ts`](../webapp/src/server/cmd/bg.ts), [`cmd/diag.ts`](../webapp/src/server/cmd/diag.ts), [`cmd/search.ts`](../webapp/src/server/cmd/search.ts), [`cmd/voice.ts`](../webapp/src/server/cmd/voice.ts), [`cmd/push.ts`](../webapp/src/server/cmd/push.ts) | The commands of the ports above with their Tauri names (plus `git_create_commit`, `push_*`) |
| [`webapp/src/server/voice.ts`](../webapp/src/server/voice.ts) | Port of [`voice.rs`](../src-tauri/src/voice.rs) with Node's fetch: transcribe, improve, speak |
| [`webapp/src/server/push.ts`](../webapp/src/server/push.ts) | Web push: VAPID keys, subscriptions (known push services only), "Pi is done" – per the setting that counts for the session (session meta + the user's projects via [`notifyRule.ts`](../webapp/src/server/notifyRule.ts), spec 2.7): "off" never, "on" also without a watch on the phone (still not while the chat is on a screen), unset = the "was open" rule; a failure reading one user's meta does not stop the others but reaches the caller; session name from the user's own organisation; due reminders of each user's organisation |
| [`webapp/client/src/views/chatSession.ts`](../webapp/client/src/views/chatSession.ts), [`chatRender.ts`](../webapp/client/src/views/chatRender.ts), [`chatComposer.ts`](../webapp/client/src/views/chatComposer.ts), [`chatSheets.ts`](../webapp/client/src/views/chatSheets.ts), [`chatDialogs.ts`](../webapp/client/src/views/chatDialogs.ts), [`chatExtras.ts`](../webapp/client/src/views/chatExtras.ts), [`chatStore.ts`](../webapp/client/src/views/chatStore.ts) | The chat: Pi session state and choices (model, preset, thinking, modes, temperature, background, branches), message list (with the time of each message, `msgTime` of `src/shared/format.ts`), input with attachments/quick actions/slash menu/voice, model/options/stats sheets (speed from [`SpeedMeter`](../src/shared/speed.ts)), context mode under the send button, Pi dialogs and diagnosis, message actions/going back/subagents, meta and settings access |
| [`webapp/client/src/views/newSession.ts`](../webapp/client/src/views/newSession.ts) | New session: folder (picker with "New folder", project, default folder), preset (started from a project: "remember as the project's preset"), name, group and colour, and the notification hook pre-filled from the project or the standard – stored only on deviation ([`startMetaPatch`](../src/shared/sessionStartMeta.ts), [`notifyPatch`](../src/shared/sessionStartMeta.ts), [`notifyFor`](../src/shared/barTarget.ts), spec 2.7) |
| [`webapp/client/src/views/sessionsData.ts`](../webapp/client/src/views/sessionsData.ts), [`sessionsRows.ts`](../webapp/client/src/views/sessionsRows.ts), [`sessionsSheet.ts`](../webapp/client/src/views/sessionsSheet.ts), [`sessionsOrg.ts`](../webapp/client/src/views/sessionsOrg.ts), [`sessionsSearch.ts`](../webapp/client/src/views/sessionsSearch.ts), [`sessionsSelect.ts`](../webapp/client/src/views/sessionsSelect.ts), [`sessionsReminders.ts`](../webapp/client/src/views/sessionsReminders.ts), [`sessionsExport.ts`](../webapp/client/src/views/sessionsExport.ts), [`sessionsMarkdown.ts`](../webapp/client/src/views/sessionsMarkdown.ts), [`sessionsUi.ts`](../webapp/client/src/views/sessionsUi.ts), [`sessionsCopy.ts`](../webapp/client/src/views/sessionsCopy.ts), [`sessionsProjects.ts`](../webapp/client/src/views/sessionsProjects.ts), [`sessionsProjectDialog.ts`](../webapp/client/src/views/sessionsProjectDialog.ts), [`sessionsFolders.ts`](../webapp/client/src/views/sessionsFolders.ts), [`sessionsHostFolders.ts`](../webapp/client/src/views/sessionsHostFolders.ts), [`sessionsArrange.ts`](../webapp/client/src/views/sessionsArrange.ts), [`sessionsDrag.ts`](../webapp/client/src/views/sessionsDrag.ts) | The session list like the desktop's left column: project colours, project folders (`sessionsFolders.ts`) and host folders (`sessionsHostFolders.ts`) with counters and colour, their state shared with the desktop, arranging by hand – "Own order" of sessions, projects, subprojects, hosts and folders by a grip with pointer events (touch and mouse, `sessionsDrag.ts`) or up/down in their sheets (`sessionsArrange.ts`, order logic in [`shared/projects.ts`](../src/shared/projects.ts)); project dialog with folder picker (including "New folder", `pickFolder` in `sessionsOrg.ts`), colour, preset, view and context mode like the desktop's (main projects also the journal fields – "Day sessions (Journal)" with pattern, switch time and night rule, [`sessionsProjectDaily.ts`](../webapp/client/src/views/sessionsProjectDaily.ts), spec 2.1/2.2); hosts and projects as collapsible blocks (subprojects nested inside, `projectBlock`, the (sub)project and colour names of a row, `effectiveProjectOf`, `labelsOf`), groups, pins, colours, sections, versions, activity marks; session sheet ("Move to project" lists the subprojects too), groups, project dialog and sheet (Pi's system prompt, specification, colour names, "Inherit" switches of a subproject, new subproject, delete), full-text search, select mode and tidy-up, reminders, export, copy a session |
| [`webapp/client/src/views/files.ts`](../webapp/client/src/views/files.ts), [`filesView.ts`](../webapp/client/src/views/filesView.ts), [`filesGit.ts`](../webapp/client/src/views/filesGit.ts), [`filesActions.ts`](../webapp/client/src/views/filesActions.ts), [`filesPicker.ts`](../webapp/client/src/views/filesPicker.ts), [`filesShared.ts`](../webapp/client/src/views/filesShared.ts) | Files tab: lazy tree with Git and Pi marks, viewer/editor/diff with conflict check, new/upload/download/delete, folder picker with "New folder", Git history and commit |
| [`webapp/client/src/views/adminConfig.ts`](../webapp/client/src/views/adminConfig.ts), [`adminPresets.ts`](../webapp/client/src/views/adminPresets.ts), [`adminColors.ts`](../webapp/client/src/views/adminColors.ts), [`adminVoice.ts`](../webapp/client/src/views/adminVoice.ts), [`adminLimits.ts`](../webapp/client/src/views/adminLimits.ts), [`adminForm.ts`](../webapp/client/src/views/adminForm.ts) | Shared settings for admins: model presets, quick actions, chat colour profiles and colour descriptions, voice services, LLM limits (provider, total, per user, what runs now) |
| [`webapp/client/src/views/tokens.ts`](../webapp/client/src/views/tokens.ts) | "Desktop apps" (More → Account, every user): the desktops signed in with the own account, rename, sign out (revoke) |
| [`webapp/client/src/views/chatCall.ts`](../webapp/client/src/views/chatCall.ts) | Call mode in the webapp chat: phone button of the composer, bar in front of the input (with ⏸/▶, 🔒 and the question after 30 minutes), answers at `agent_settled`, the words that were heard into the composer (`Composer.insert`); follows [`callMode.ts`](../src/main/callMode.ts) |
| [`webapp/client/src/sharedConfig.ts`](../webapp/client/src/sharedConfig.ts), [`chatColors.ts`](../webapp/client/src/chatColors.ts), [`voiceInput.ts`](../webapp/client/src/voiceInput.ts), [`readAloud.ts`](../webapp/client/src/readAloud.ts), [`push.ts`](../webapp/client/src/push.ts), [`shortcuts.ts`](../webapp/client/src/shortcuts.ts), [`extras.ts`](../webapp/client/src/extras.ts) | Cached shared settings, chat colour variables of the open chat's host, dictation and the call button (`voiceInput.ts`), reading aloud with ⏸/▶ (`readAloud.ts`: the API voice plays through Web Audio, unlocked in the tap of 🔊/📞 via `unlockAudio`), web push and the "Notifications" card, tablet shortcuts, their start after login |
| [`webapp/client/public/sw.js`](../webapp/client/public/sw.js) | Service worker for push only (no offline cache) |
| [`webapp/test/fakeHost.ts`](../webapp/test/fakeHost.ts) | Fake host for tests: temporary `$HOME` with Pi's folders, `LocalRunner`, [`fake-pi.mjs`](../dev/fake-pi.mjs) as Pi |
| [`webapp/test/hostexec.test.ts`](../webapp/test/hostexec.test.ts) | Quoting (same cases as the Rust tests), ssh arguments, scripts and Pi on the fake host |
| [`webapp/test/commands.test.ts`](../webapp/test/commands.test.ts) | Command router: login, unknown names, admin gate, host access, argument/host errors |
| [`webapp/test/account.test.ts`](../webapp/test/account.test.ts) | Host lists + migration, own settings, cookie login, cross-site guard, CSP, logout-all, own password, WebSocket auth |
| [`webapp/test/bridge.test.ts`](../webapp/test/bridge.test.ts) | Client bridge against a real server: results, string errors, 401 handler, events |
| [`webapp/test/hosts.test.ts`](../webapp/test/hosts.test.ts) | Host validation/migration, admin CRUD, users see only their hosts, host commands through `resolveHost` |
| [`webapp/test/pi.test.ts`](../webapp/test/pi.test.ts) | PiManager against the fake Pi (answers, streamed events, join, replay, close, sweep) and the way through the server (attach, subscribe, prompt, live events, access) |
| [`webapp/test/sessions.test.ts`](../webapp/test/sessions.test.ts) | Session parsing with the Rust test cases, listing/outlines/delete on the fake host |
| [`webapp/test/server.test.ts`](../webapp/test/server.test.ts) | Auth, bootstrap, role enforcement, last-admin guard, token revocation/TTL, config roundtrip + validation, hosts upsert/CRUD/409s, persistence, WS, rate limit |
| [`webapp/Dockerfile`](../webapp/Dockerfile) | Multi-stage node:20-alpine, build context = repository root (`Dockerfile.dockerignore`: only `webapp/` and `src/shared/`), server + client build, prod deps only, `openssh-client`, healthcheck, `VOLUME /data` |
| [`webapp/docker-entrypoint.sh`](../webapp/docker-entrypoint.sh) | Copies the read-only SSH mount to a folder of the `node` user with ssh's permissions (`SSH_DIR`), then drops root (`su-exec`) |
| [`webapp/docker-compose.yml`](../webapp/docker-compose.yml) | Port 8787, `DATA_DIR=/data` (environment beats env_file), SSH folder (`SSH_KEY_DIR`, default `./ssh`) read-only at `/ssh`, optional `.env`, restart unless-stopped; HTTPS terminates at Nginx Proxy Manager |

## Flows

### Switch the host

The host tabs at the top left filter the list ([`renderHostTabs`](../src/main/sessions.ts)). Every activation stores
the session in `ui.sessionByHost` (`rememberSession` in [`activate`](../src/main/sessions.ts), also after a session
got its file). Picking another host brings that session back ([`restoreHostSession`](../src/main/sessions.ts)): an
open tab is shown again, otherwise the file is opened with [`openSession`](../src/main/sessions.ts). "All" changes
nothing, and a session of the chosen host that is already on screen stays as it is.

### Open a session and send a message

1. Click in the left column → [`openSession`](../src/main/sessions.ts) creates a [`SessionTab`](../src/main/sessionTab.ts).
2. [`SessionTab.start`](../src/main/sessionTab.ts) calls `pi_open` → [`PiManager::open`](../src-tauri/src/pi.rs) →
   [`spawn_pi`](../src-tauri/src/hostexec.rs) starts `pi --mode rpc [--session <file>]` locally or over `ssh`.
3. A reader thread in [`PiManager::open`](../src-tauri/src/pi.rs) matches `response` lines to the waiting call
   ([`PiManager::send`](../src-tauri/src/pi.rs)) and sends everything else as event `pi-event` to the main window.
4. [`init`](../src/main/index.ts) routes `pi-event` by process handle to [`SessionTab.onEvent`](../src/main/sessionTab.ts),
   which renders text, thinking and tool calls live.
5. On `agent_settled`, [`loadSessions`](../src/main/sessions.ts) reloads the list; new sessions get their file path as
   key.

Text and attachments in the input belong to the session ([`SessionTab.draft`](../src/main/sessionTab.ts)): switching
keeps the half-typed message with its session ([`showTab`](../src/main/chatView.ts) exchanges both,
[`swapAttachments`](../src/main/composerTools.ts)), and same for the height of the input, whose measuring does not
move the chat ([`keepScroll`](../src/main/autoScroll.ts)).

### Close a session

× on a running session or ⌘W → [`closeSession`](../src/main/sessions.ts) → [`SessionTab.close`](../src/main/sessionTab.ts)
→ `pi_close` → [`PiManager::close`](../src-tauri/src/pi.rs). The session file stays and can be reopened. On reload the
main window calls [`pi_close_all`](../src-tauri/src/lib.rs) so no orphaned processes remain.

### A session open on two devices

Only one Pi works in a session: the lock on the host ([`lock.rs`](../src-tauri/src/lock.rs)) names it. The other
device reads along and can take over; nobody has to close and reopen a session to see what happened elsewhere.

1. While a session is on screen, [`syncTab`](../src/main/sessionSync.ts) asks `session_watch` now and then and
   [`syncStep`](../src/shared/sessionSync.ts) compares the answer with the last one. Only new messages count – a model or
   name change makes the file longer, too. What the tab does itself resets the comparison (`syncEpoch`).
2. Another Pi holds the session → [`SessionTab.yieldTo`](../src/main/sessionTab.ts) ends the own, outdated Pi and shows
   the file read only; it is drawn again whenever it changes. The same happens after a take-over elsewhere
   ([`syncAfterExit`](../src/main/sessionSync.ts)).
3. The lock is gone and the file is quiet → [`SessionTab.reload`](../src/main/sessionTab.ts) starts Pi again, without a
   question. New messages without a lock (a run in the background, Pi in a terminal) do the same once the answer is
   complete; a run in the background is followed live.
4. Before a message goes out, [`syncBeforeSend`](../src/main/sessionSync.ts) looks once more. A Pi that does not know the
   newest messages would hang the new one beside them, and they would vanish from the history.

The webapp does the same in [`ChatSync`](../webapp/client/src/views/chatSync.ts). An unreachable host changes nothing:
the session stays as it is and catches up with the next look.

### Pi updated on the host while a session runs

PiBar keeps one Pi process per open session, and an update on the host (`pi update`, npm or pnpm) replaces the
package on disk. The running process then misses the hashed chunk it wants next and answers with
`Cannot find module … /dist/bundle/chunks/…` — only a new process helps.
[`isStaleInstallError`](../src/shared/piErrors.ts) names that case: the error in the chat gets the hint and a
"Restart session" button ([`SessionTab.restart`](../src/main/sessionTab.ts), which reopens the same session file, so the
history stays), and [`diagnoseHints`](../src/main/diagnose.ts) says the same in the diagnosis dialog.

### Runs in the background

A message can be sent as a detached run on the host, so it keeps going when PiBar quits or the connection drops:
[`SessionTab.sendToBackground`](../src/main/sessionTab.ts) closes the tab's Pi process and calls `bg_start`
([`bg::start`](../src-tauri/src/bg.rs)) → `pi --session <file> --mode json --provider … --model … --thinking … "<prompt>"`
under `setsid`/`nohup`. The tab then follows the run's log ([`PiManager::open_follow`](../src-tauri/src/pi.rs)); the
events are the same as in RPC mode, so the chat renders the answer as usual. At `agent_settled` the tab closes the
follower, starts Pi again ([`SessionTab.attach`](../src/main/sessionTab.ts)) and shows the session from its file — Pi
writes the answer there anyway ([`bg::follow_script`](../src-tauri/src/bg.rs) ends with the process).

Ways to start it: one message with the send button menu (right click) or ⇧⌘↩; every message of a session with the
toggle in that menu (stored as `sessionMeta.background`, "on"/"off", [`setBackground`](../src/main/chatView.ts)); or
every session with the setting "Start sessions in the background by default" (`ui.background`). While a run goes on,
the send button stops it ([`SessionTab.stopBackground`](../src/main/sessionTab.ts) → `bg_stop` → SIGTERM).

The toggle is visible while it is on: a pill "In the background" next to the input (a click switches it off) and a
dashed ring around the send button ([`renderBackground`](../src/main/chatView.ts)), so it is clear what the next
Enter does. The session line in the header says "· In the background" as well.

A detached run gets the model of the session on its command line ([`SessionTab.sendToBackground`](../src/main/sessionTab.ts),
`runChoice` in the same class): a fresh Pi process would otherwise start with the device's default model (an extension
sets it at start) and answer with another model than the session on screen – the run in the background then ends on a
model that is not even reachable. Live values of the tab come first, then the choice saved for the session
([`resolveChoice`](../src/shared/presets.ts)).

The first message of a new session has no session file yet and goes the normal way. `sessionMeta.backgroundAt` marks
a run that is still going: opening that session checks `bg_running` and follows the run instead of starting a second
Pi process on the same file ([`openSession`](../src/main/sessions.ts)). Images, extension dialogs and steering are
foreground only.

### Reminders

[`reminderDialog`](../src/main/reminders.ts) stores a [`Reminder`](../src/shared/api.ts) in `AppConfig.reminders`
(Rust side: [`Reminder`](../src-tauri/src/config.rs)). [`startReminderClock`](../src/main/reminders.ts) checks every
30 seconds, marks due ones, shows a system notification and re-renders the list
([`renderReminders`](../src/main/reminders.ts)). A click runs [`openReminder`](../src/main/reminders.ts): remove and
open the session.

### Quick bar

The journal features of the bar (decision: [ADR 0008](adr/0008-bar-as-journal.md); manual test list and its status:
[`JOURNAL_BAR_TESTPROTOKOLL.md`](JOURNAL_BAR_TESTPROTOKOLL.md)).

1. Hotkey: [`register_hotkey`](../src-tauri/src/quick.rs) (key combination) or [`Detector::on_flags`](../src-tauri/src/doubletap.rs)
   (double tap, two bindings: bar and call) → [`toggle_quick`](../src-tauri/src/quick.rs) positions the window and
   [`present`](../src-tauri/src/barpanel.rs) shows it, on macOS as a panel above full-screen apps. The call's double tap goes to [`call_tap`](../src-tauri/src/quick.rs): [`show_quick`](../src-tauri/src/quick.rs)
   shows the bar without toggling and emits `quick-call`; the bar answers with its call lifecycle
   ([`callStart`](../src/quick/wire.ts) → [`createBarCall`](../src/quick/call.ts), P7). The call tap and the 📌
   are stored by [`barcfg.rs`](../src-tauri/src/barcfg.rs).
2. The bar opens ([`open`](../src/quick/index.ts) → [`Picker.open`](../src/quick/pick.ts)): it reads the settings,
   resets the volatile choice (a manual target lasts until the bar closes, the ⇄ switch goes back to the standard
   target once its switch time has passed, [`slotOnOpen`](../src/shared/barPick.ts)), reads the stored night answer
   and loads the session lists. [`renderTarget`](../src/quick/targets.ts) draws them and the target host's models
   ([`loadModels`](../src/quick/models.ts) → [`models::list`](../src-tauri/src/models.rs)). The night question is asked
   inline while it is due ([`renderNight`](../src/quick/targets.ts), [`journalDay`](../src/shared/barPick.ts)); its
   answer is stored on the device until the next switch time ([`nightStoreKey`](../src/shared/barPick.ts)).
3. While typing, [`fit`](../src/quick/size.ts) grows the text field and asks [`resize_quick`](../src-tauri/src/quick.rs)
   for a new window height only when it really changes (resizing on every keystroke made typing stutter on macOS).
4. Screenshot: [`takeShot`](../src/quick/attach.ts) → [`capture`](../src-tauri/src/quick.rs) (`screencapture` on macOS);
   OCR: [`runOcr`](../src/quick/attach.ts) → [`ocr`](../src-tauri/src/quick.rs) (Apple Vision via
   [`mac_ocr_helper`](../src-tauri/src/quick.rs), otherwise `tesseract`).
5. [`submit`](../src/quick/index.ts) ([`createSender`](../src/quick/send.ts)) emits `quick-submit`; [`handleQuick`](../src/main/quickBridge.ts) opens the target
   session, sets model/thinking and sends the message with image and OCR text ([`withScreenText`](../src/shared/format.ts)).
   With `kind: "bar"` the bar only says "standard or alternative" plus the journal day: [`planBar`](../src/main/barTargets.ts)
   resolves that against `ui.bar` (set in the "PiBar" section, [`barTargetEditor`](../src/main/barTargetSettings.ts)), and
   the day session is found or created here in the main window ([`ensureDailySession`](../src/main/barTargets.ts): open tabs
   and placeholders first, then `list_sessions`, otherwise [`openSession`](../src/main/sessions.ts) plus
   [`nameNewSession`](../src/main/sessions.ts) – behind one key, so two sends use one session). After the send the bar is
   told the target that was really used (`quick-sent`), which is its "last" target
   ([`Picker.noteSent`](../src/quick/pick.ts)). The journal day and the night answer travel with the message
   ([`barSend`](../src/shared/barPick.ts)).
6. Losing the focus: [`focusHandler`](../src/quick/focus.ts) hides the bar unless it is pinned (📌, [`renderPin`](../src/quick/index.ts)
   → `set_bar_pinned` in [`lib.rs`](../src-tauri/src/lib.rs)) or [`stayOpen`](../src/quick/index.ts) says something is running
   (also a running call, spec 2.5). Esc and the bar's shortcut hide it in any case; the call keeps running.
7. A call in the bar (P7, spec 2.4/2.5): 📞 or `quick-call` → [`callStart`](../src/quick/wire.ts) (the night question
   comes first when due, [`renderNight`](../src/quick/targets.ts)) → [`createBarCall`](../src/quick/call.ts) freezes the
   target from [`Picker.plan`](../src/quick/pick.ts), emits `quick-call-start` and opens the microphone. The main window
   answers via [`createQuickCall`](../src/main/quickCall.ts): it ends a running call of its own (one call app-wide,
   [`setBarCall`](../src/main/callMode.ts) takes the 🎙), resolves the frozen target once at the first utterance
   ([`openTarget`](../src/main/quickBridge.ts)) and sends the text **without** showMain; the answer travels back over
   the tab hook as `quick-call-answer` and is read aloud in the bar. What was heard goes into the bar's input as a draft
   ([`appendDraft`](../src/shared/quickCall.ts)) **before** the teardown; a start WKWebView blocks without a user gesture
   shows the "Start call" button ([`renderCallFallback`](../src/quick/callUi.ts), [`audioBlocked`](../src/shared/quickCall.ts)).

8. Collecting notes (P8, spec 2.6): with `ui.bar.collect` on, Enter goes to
   [`createCollect`](../src/quick/collect.ts) instead of [`submit`](../src/quick/index.ts) – the note travels as
   `quick-collect` to [`createCollector`](../src/main/collector.ts) in the main window, which stores it
   ([`addEntry`](../src/shared/collector.ts)) and answers with `collector-state`; ⌘Enter adds the note and asks for
   `collector-send-now`, the end of a dictation
   (`onDictated` in `wireVoice`) makes the whole input one note and a message with an attachment takes
   the collection of the same target in front ([`composeCollected`](../src/shared/collector.ts)). The timer sends
   what is due ([`dueGroups`](../src/shared/collector.ts)) through [`openTarget`](../src/main/quickBridge.ts)
   without showMain; a failed send keeps every note and tries again every minute. A call never collects.

### Model presets

Presets ([`ModelPreset`](../src/shared/api.ts), Rust: [`ModelPreset`](../src-tauri/src/config.rs)) live in
`AppConfig.presets` and are edited in [`presetEditor`](../src/main/settings.ts). In the header,
[`renderToolbar`](../src/main/chatView.ts) shows the preset dropdown and hides model and thinking while a preset is
chosen; "Custom" shows them again. Which preset a session shows: `SessionTab.presetId` if set, otherwise
[`matchPreset`](../src/shared/presets.ts) against the session's model and thinking level. In the quick bar,
[`renderPresets`](../src/quick/models.ts) does the same; [`submit`](../src/quick/index.ts) sends the preset's model and
thinking level plus its id, and [`handleQuick`](../src/main/quickBridge.ts) applies them.

**The choice belongs to the session.** Model, thinking level and preset a session was given are kept in its
[`SessionMeta`](../src-tauri/src/config.rs) (`model`, `thinking`, `preset`): [`SessionTab.saveChoice`](../src/main/sessionTab.ts)
writes them whenever the user picks something (model dropdown, thinking dropdown, preset dropdown, quick bar) and
[`SessionTab.applyChoice`](../src/main/sessionTab.ts) sets them again right after Pi opened the session. Without that,
opening a session shows the model Pi took from the session file – the one used back then – and a session without
messages falls back to Pi's default. [`resolveChoice`](../src/shared/presets.ts) decides what a saved choice means (the
preset if it still exists, otherwise its own model and thinking level). Only a new choice in the header or the quick bar
changes it – and a model Pi switches itself (its `/model` command, taken over by [`SessionTab.adoptChoice`](../src/main/sessionTab.ts)
after an answer). The model of a branch does not overwrite it.

### Files on the right

[`renderFiles`](../src/main/files.ts) asks [`files::list`](../src-tauri/src/files.rs) for the working folder and the
session's extra folders (stored in `AppConfig.sessionFolders`). [`buildTree`](../src/shared/tree.ts) turns each listing
into folders; [`renderTree`](../src/main/files.ts) draws them (open folders live in memory, so toggling does not reload).
A folder that does not exist on the host comes back with `missing: true` ([`parse_listing`](../src-tauri/src/files.rs))
and can be created ([`create_dir`](../src-tauri/src/files.rs)) or removed from the session.
The working folder of a new session and extra folders can be picked with [`pickFolder`](../src/main/folderPicker.ts),
which browses the host through [`list_dirs`](../src-tauri/src/files.rs) (same shell as Pi, so it works over SSH too).
With `ui.showTimes` each message shows its time ([`msgTime`](../src/shared/format.ts), from the `timestamp` Pi stores
with every message); the quick bar keeps its buttons on the first line and [`fit_y`](../src-tauri/src/quick.rs) moves
it up when it grows past the bottom of the screen.

Model and thinking changes go through `SessionTab.settle`: Pi handles RPC commands concurrently, so
[`send`](../src/main/sessionTab.ts) waits until a pending `set_model` is done before it sends the prompt. Each answer shows
the model that actually produced it (from the assistant message).

The header and the status line both name `tab.model`, which comes from Pi's `get_state` — never from the choice in the
dropdown. [`renderToolbar`](../src/main/chatView.ts) therefore adds the current model as an extra option when the host's
model list does not contain it (e.g. a model taken from the session file): otherwise the dropdown would fall back to its
first entry, show a model Pi does not use, and picking that entry again would not even send a `set_model`.

The editor has three modes: edit, preview and diff. [`renderDiff`](../src/main/files.ts) compares the editor text
(including unsaved changes) with the file in Git HEAD ([`read_head`](../src-tauri/src/files.rs)) or with the saved file,
using the line diff in [`diffLines`](../src/shared/diff.ts) and [`hunks`](../src/shared/diff.ts) (3 lines of context).
Folders and files of the tree can be dragged into the input or added by right click ([`folderMenu`](../src/main/files.ts),
[`addContextPath`](../src/main/composerTools.ts)). Only their paths go with the message, as a `<context>` block
([`withContext`](../src/shared/format.ts)); Pi reads them with its tools. [`splitContext`](../src/shared/format.ts) turns
the block back into chips in the chat.
With `ui.showGit` the same script also runs `git status --porcelain --branch` ([`parse_git`](../src-tauri/src/files.rs));
for the session folder's own repository and for repositories in subfolders (up to 30, depth 5). The tree shows a quiet
line under a session folder that is a repository ([`gitLine`](../src/shared/git.ts): branch, ↑ not pushed, ↓ to pull,
changes), branch and ↑/↓ next to repository folders inside the tree ([`gitInline`](../src/shared/git.ts)) and a letter
per changed file ([`gitMark`](../src/shared/git.ts)). Ahead/behind are as of the last fetch. Reading and writing use `cat` through
[`run_shell`](../src-tauri/src/hostexec.rs), locally and over SSH; [`files::write`](../src-tauri/src/files.rs) writes to a
temp file first and then renames.

Files of any type (e.g. PDF) can be uploaded from this computer into a folder of the tree: "+" or right click →
"Upload files …", or OS files dropped onto a folder row (the tree background takes the working folder).
[`uploadDialog`](../src/main/fileUpload.ts) sends them with [`uploadToHost`](../src/shared/upload.ts), files over 8 MB in
pieces ([`sendInPieces`](../src/shared/upload.ts)) with a percentage per file; [`files::upload`](../src-tauri/src/files.rs)
writes through the same shell (max. 2 GB per file). Pieces are appended to a temp file whose size is checked each time,
the last one renames it ([`chunk_script`](../src-tauri/src/files.rs)); the webapp uses the same pieces. Errors show below
the file name. Existing files are kept unless the user confirms overwriting; dropped folders are refused
([`droppedFiles`](../src/main/fileUpload.ts)). Afterwards [`uploaded`](../src/main/files.ts) opens the folder in the
tree and turns the "docs only" filter off when an upload would be hidden by it.

A file of the tree can also go the other way: right click → "Download …" saves it to this computer.
[`downloadFile`](../src/main/files.ts) calls [`files::download`](../src-tauri/src/files.rs), which reads any file type
as base64 through the same shell (max. 50 MB, [`parse_download`](../src-tauri/src/files.rs) decodes it); the
`download_file` command in [`lib.rs`](../src-tauri/src/lib.rs) then shows a native save dialog (`rfd`) prefilled with
the file name and writes the bytes to the chosen target. A cancelled dialog does nothing.

### Terminal at the bottom

The button in the file panel's header or ⌘⌥J calls [`toggleTerminal`](../src/main/terminal.ts), which shows the dock at
the very bottom of the chat column (under the input and the status line) and starts a shell for the active session (host and working folder; otherwise the selected or first host
and its home folder). Every tab knows its [`SessionTab`](../src/main/sessionTab.ts) (`TabOptions.session`):
[`sessionStarted`](../src/main/terminal.ts) gives a starting session a shell of its own only with `ui.termAutoOpen`
(off by default) and only while the dock is open; `reuse` in [`openTab`](../src/main/terminal.ts) makes a restart,
reconnect or background run bring back that shell instead of adding another. [`tabMeta`](../src/main/terminal.ts) reads
name and colour of the session (the same `sessionMeta` colours as the session list, see `COLORS` in
[`shared/sessionColors.ts`](../src/shared/sessionColors.ts)); [`refreshTermTabs`](../src/main/terminal.ts) redraws the tabs after `setMeta`,
`setMetaMany`, a rename or `rekey`, and [`focusSessionTab`](../src/main/terminal.ts) follows a switch to another session
while the dock is open (`ui.termFollowSession`, default on; Settings → Terminal). A shell started with the "+" button
belongs to the session next to it (folder, name, colour); on demand that is the way to a shell per session. `openTab`
creates an xterm.js terminal and calls `term_open` →
[`TermManager::open`](../src-tauri/src/terminal.rs): [`shell_command`](../src-tauri/src/terminal.rs) starts the login shell
locally or `ssh -tt` with a login shell in the session's folder ([`ssh_args`](../src-tauri/src/hostexec.rs)); on macOS through
[`wrap`](../src-tauri/src/disclaim.rs), so the terminal does not count as PiBar's network access. A reader thread sends the
bytes base64 encoded as `term-output` (a terminal stream is not always valid UTF-8); keys go back with `term_write`, the
window size with `term_resize`, and the end of the stream arrives as `term-exit` (the tab stays with its content until it
is closed). Dragging the handle above the dock stores its height in `ui.termHeight`; a reload closes all terminals
([`term_close_all`](../src-tauri/src/lib.rs)). The terminal shares the settings' theme colours, and the main window's
shortcuts step aside while it has the focus (only ⌘⌥J still works).

### Chat view and answer style

The chat view belongs to the session: the header dropdown writes it into `SessionMeta.chatMode`
([`SessionTab.setViewMode`](../src/main/sessionTab.ts)), so switching sessions switches the view with them
([`applyViewMode`](../src/main/chatView.ts), [`SessionTab.viewMode`](../src/main/sessionTab.ts)). A session without its
own choice follows `ui.chatMode` ([`defaultViewMode`](../src/main/sessionTab.ts)) – the default in Settings → Chat, and
with no session on screen the header dropdown changes that default. The answer style stays a setting
(`ui.answerMode`, [`applyUiPrefs`](../src/main/chatView.ts)).
`natural` hides thinking and tool cards via CSS (`.mode-natural`) and shows an activity line while Pi works;
`semi` hides thinking and groups the tool cards of a run into one closed list with the newest call in its head
([`placeTool`](../src/shared/toolGroups.ts), CSS `.mode-semi`, webapp `data-view="semi"`);
`technical` shows them collapsed; `debug` opens them as they appear and streams tool output (`tool_execution_update`)
into the card. The answer style is a short hint that [`SessionTab.send`](../src/main/sessionTab.ts) appends with
[`withAnswerStyle`](../src/shared/format.ts) (not for `/` commands); [`stripAnswerStyle`](../src/shared/format.ts) and
[`cleanTitle`](../src/shared/format.ts) remove it again for display.

### Plan and build mode

The header dropdown "Mode" ([`renderPlan`](../src/main/chatView.ts)) switches the session between Build (normal work)
and Plan ([`SessionTab.setPlanMode`](../src/main/sessionTab.ts)). Plan restricts Pi to the read-only tools
[`PLAN_TOOLS`](../src/shared/planMode.ts) (read, grep, find, ls – no bash, edit or write) and appends a plan hint to
each message ([`withPlanMode`](../src/shared/planMode.ts), not for `/` commands). Pi gets its tools at start, so the
toggle restarts the session like a tool change; history, model and view stay. Overlapping restarts (quick Plan↔Build
clicks, screen mode) queue behind each other in [`SessionTab.restart`](../src/main/sessionTab.ts), and the late
`pi-exit` of the old process is ignored ([`exitTargetsTab`](../src/shared/exitGuard.ts)), so the session never looks
crashed after a mode switch. The session's own tools are kept in
`toolsetBeforePlan` and come back with Build; the tools dialog edits them while plan mode is on. The choice is saved
in `SessionMeta.planMode` and applied again when the session is opened ([`openSession`](../src/main/sessions.ts)).
Detached runs in the background inherit the restricted toolset and the hint.

### Temperature of a session

The header dropdown "Temp." ([`renderTemp`](../src/main/chatView.ts)) opens a slider (0–1 in steps of 0.1, a `slider`
entry of [`MenuEntry`](../src/main/menu.ts)) with a short explanation that follows the drag
([`tempHint`](../src/shared/temperature.ts)); "Model's default" clears the value. Pi itself has no RPC command for
temperature, so PiBar ships a small extension (`src-tauri/extensions/pibar-temperature.ts`, installed by
[`temp::install`](../src-tauri/src/temp.rs) → `temp_install`): it registers `/temperature`, reports its value as a
footer status (`pibar-temperature`) and overrides `temperature` in the provider payload
(`before_provider_request`). Models that reject the field keep their default: `supportsTemperature === false`,
Anthropic with extended thinking, OpenAI-style reasoning models on the responses API.

Without the extension the menu offers "Install extension and restart session" – the file goes to
`~/.pi/agent/extensions` on the host (local or SSH) and the session restarts once so Pi loads it. The value is kept
per session in `SessionMeta.temperature` ([`SessionTab.setTemperature`](../src/main/sessionTab.ts));
[`SessionTab.applyTemperature`](../src/main/sessionTab.ts) pushes it again on every start (with the same retry as the
context mode while the extension registers), and a status changed inside Pi itself is adopted. Detached runs get the
value as `--temperature` ([`bg_start`](../src-tauri/src/lib.rs)); the slider steps and commands are pure logic in
[`shared/temperature.ts`](../src/shared/temperature.ts).

### Screen sharing and control (macOS)

Per session, the header dropdown "Screen" ([`renderScreenButton`](../src/main/screenControl.ts)) offers **Off**,
**Share** and **Control** (`SessionTab.screenMode`, never saved – every session starts with Off). Switching
([`setScreenMode`](../src/main/screenControl.ts)) checks the macOS permissions (Screen Recording; Control also
Accessibility), installs `src-tauri/extensions/pibar-screen.ts` on the host ([`screen::install`](../src-tauri/src/screen.rs)
→ `screen_install`) and restarts Pi: `pi_open` gets the mode and [`env_prefix`](../src-tauri/src/screen.rs) exports
`PIBAR_SCREEN`. The extension registers its tools only with it – Share: `screen_view`; Control: also `screen_click`,
`screen_type`, `screen_key`, `screen_scroll`. Without the variable (Off, Pi's terminal, the webapp, detached runs) Pi has
no screen tools at all. Switching off while Pi works refuses every request at once and restarts Pi after the run.

The extension does nothing itself: each call is an `input` dialog request titled `pibar-screen` with the request as
JSON. [`isScreenRequest`](../src/main/screenControl.ts) catches it in `onUiRequest` (sessions.ts) instead of the text
dialog of [`uiRequest`](../src/main/answerDialog.ts); [`screenRequest`](../src/main/screenControl.ts) checks it
([`parseScreenRequest`](../src/shared/screenMode.ts), [`allowedIn`](../src/shared/screenMode.ts)) and shows an approval
dialog, one at a time: what, why (Pi's `reason`), where (a red mark on the last screenshot), the exact text to type.
Closing it declines; "Decline and stop" also switches to Off. Only after "Allow"/"Share screen" does
[`screen::act`](../src-tauri/src/screen.rs) (`screen_act`) hide PiBar, perform the action via CGEvent and take a
screenshot of the main display (at most 1280 px, coordinates refer to it, [`map_point`](../src-tauri/src/screen.rs)).
The answer ([`screenAnswer`](../src/shared/screenMode.ts)) carries the screenshot back; the tool card shows it. In Share
mode PiBar comes back at once (and offers "Choose region"); in Control mode it stays hidden while Pi works, comes back
for the next approval and when the run is over ([`screenSettled`](../src/main/screenControl.ts)). While any session has
the mode on, the menu bar shows "● Screen" (`indicator_set` with "screen", next to the "● Call" of a running call). Models without image input get a clear error from the
extension.

### Apps in the background (macOS)

The header dropdown "Apps" ([`renderAppsButton`](../src/main/appControl.ts)) lets Pi operate single apps of the Mac on which PiBar runs, while
the user keeps mouse, keyboard and the app in front (`SessionTab.appsOn`, never saved). [`setApps`](../src/main/appControl.ts) checks the macOS
permissions (Screen Recording, Accessibility), installs `src-tauri/extensions/pibar-apps.ts` on the host and restarts Pi
with `PIBAR_APPS`; only then the extension registers `app_list`, `app_look`, `app_click`, `app_type`, `app_key`,
`app_scroll` and `app_menu`. As with the screen, each call is an `input` dialog request, titled `pibar-apps`.

[`appRequest`](../src/main/appControl.ts) finds the app Pi means ([`resolve`](../src-tauri/src/apps.rs)), refuses blocked ones and asks once per app: allowed for a time
or for the session (`SessionTab.appGrants`, by bundle id); until then every request for it runs without a question.
[`act`](../src-tauri/src/apps.rs) addresses the app directly: buttons, rows, fields, scroll bars and menu entries through accessibility, else
input events for its process alone. The app is never brought to the front; what would open a menu on the screen is
refused with a hint. Every answer has a new screenshot of the window and its elements as a numbered list; numbers and
coordinates of the next request refer to it. Password fields are never read or filled in.

The pictures also go into a strip in the chat ([`ShotStrip`](../src/main/shotStrip.ts)), with a caption and a mark where
Pi clicked. The webapp has no app tools: only the Mac with the desktop app can be operated.

### Quick action buttons

Small buttons at the bottom right of the chat (status line, [`renderQuickActions`](../src/main/quickActions.ts)),
managed in Settings → Quick actions ([`quickActionsEditor`](../src/main/quickActions.ts)): name, kind and text per
button, add/remove/move; saving re-renders the row at once. A "command" button sends its text to the active session
([`runQuickAction`](../src/main/quickActions.ts) → [`SessionTab.send`](../src/main/sessionTab.ts), slash commands
work); a "shell" button opens a new terminal tab in the session's folder and runs the script there
([`openTab`](../src/main/terminal.ts) with `run`). The list lives in `AppConfig.quickActions`
([`QuickActionCfg`](../src-tauri/src/config.rs)), cleaned by [`cleanQuickActions`](../src/shared/quickActions.ts).

### Subagents

Three kinds share one place: the rows under a session in the left column, indented with a small "Subagents" heading
that folds them away (`SessionMeta.kidsCollapsed`, [`sessionKids`](../src/main/subagents.ts)). Which row hangs under
which is `ListRow.parentKey` ([`hostRows`](../src/main/sessions.ts)): `SessionMeta.parentKey` of PiBar's own child
sessions, or the header field `pibarParent` of a subsession (`SessionInfo.subParent`, read by
[`sessions.rs`](../src-tauri/src/sessions.rs) and the webapp's `sessions.ts`).

1. **Runs of Pi's subagent extension**: [`SessionTab.onEvent`](../src/main/sessionTab.ts) follows the "subagent" tool
   calls – arguments give the tasks ([`subagentFromArgs`](../src/shared/subagents.ts)), the `details` of
   `tool_execution_update`/`_end` give the status of each run ([`subagentFromDetails`](../src/shared/subagents.ts)).
   A click on a run row opens the session and scrolls to its tool card ([`SessionTab.scrollToTool`](../src/main/sessionTab.ts)).
   A running row has a ■ button that aborts the session's current turn (the only way to stop an extension run).
2. **Runs of PiBar's subsession extension** ([`subsession.rs`](../src-tauri/src/subsession.rs),
   `src-tauri/extensions/pibar-subsession.ts`): the model calls the tool `subsession` (single/parallel/chain, agent
   optional – without one a general session with the caller's model and thinking level; each task can set its own
   `model` and `thinking`, which win over the agent's and the caller's; a model name is matched against the host's
   models, one Pi does not know falls back to the caller's model with a note – never to Pi's default). Each run is a Pi session of
   its own: the extension writes the session file with `pibarParent` in the header and runs `pi --mode rpc --session <file>` for an inherited context (otherwise print mode). The RPC handshake verifies mode-guard and the exact strip set before releasing the task.
   [`SessionTab.onEvent`](../src/main/sessionTab.ts) follows the call like a `subagent` call
   ([`isSubagentTool`](../src/shared/subagents.ts)); the details name each run's `sessionFile`. Until the list knows the
   file, the run is a small row whose click opens the session (no host scan until `onSettled`); then it is a
   normal session row – open it to see tool calls and context, and write in it once the run is done. While a run works
   it holds the session lock: opening it shows it read only without asking and follows the file live; when the run is
   over, Pi starts for it (`SessionTab.followSubsession`). A parent that is a new session learns its own file as soon
   as its first subsession appears ([`adoptSessionFile`](../src/main/sessions.ts)), so it is not listed twice. The extension
   is installed from the session menu ("Install subsession extension …", [`installSubsession`](../src/main/subagents.ts));
   [`SessionTab.applySubsessionLimit`](../src/main/sessionTab.ts) sends `/subsession-parallel N` with the session's limit.
3. **Child sessions of PiBar**: "New subagent …" in the session menu ([`subagentDialog`](../src/main/subagents.ts))
   lists the agent definitions of the host ([`agents::list`](../src-tauri/src/agents.rs): `~/.pi/agent/agents/*.md`
   plus the nearest `.pi/agents` above the working folder). [`openAgentSession`](../src/main/subagents.ts) starts a
   session of its own in the parent's folder: the agent's tools as the allowlist and its body as an extra
   system prompt ([`prompt_file`](../src-tauri/src/agents.rs) writes it below `~/.pibar/agent-prompts`, Pi gets it via
   `--append-system-prompt`). The model comes from the dialog's choice ([`resolveAgentModel`](../src/shared/subagents.ts)):
   the agent's model, the parent session's model (default when the agent has none) or an explicit one from the host's
   model list – never Pi's default; an unknown bare agent model falls back to the parent's too. The link lives in
   `SessionMeta` (`parentKey`, `agentName`, `agentPrompt`), so the child
   appears indented under its parent ([`sessionSections`](../src/main/sessions.ts)) and keeps its prompt when opened
   again; while searching, the list stays flat. The task goes to the child as its first message.

**Concurrency and stopping.** PiBar's own child sessions run one after another by default, so small hardware is not
asked to run several jobs at once: [`requestSubagent`](../src/main/subagents.ts) starts a new one right away or queues
it ([`subagentWaits`](../src/shared/subagents.ts) decides), and the next starts when the running one settles or its tab
is closed ([`subagentClosed`](../src/main/subagents.ts)). How many at once: the session's own choice ("Subagents at
once" in its menu, also for a closed session, `SessionMeta.parallel`), else the setting "Subagents → At once at most"
(`ui.subagentLimit`, [`settings.ts`](../src/main/settings.ts); the older `ui.subagentMode` is kept in step) –
[`subagentLimit`](../src/shared/llmLimits.ts). The same number goes to the subsession extension. A running child row has a ■ button that aborts it
(`SessionTab.abort`, or `stopBackground` for a background run). The runs of Pi's subagent extension happen inside Pi's
process and are not gated by this queue.

### Chat colours

A colour profile (`AppConfig.colorProfiles`, [`ColorProfile`](../src/shared/colors.ts)) has a set of colours for the
dark and the light theme, each with background and text colour for thinking, tool calls, answers and own messages
([`RoleColor`](../src/shared/colors.ts)). Empty fields keep the theme's colour; values are hex colours, checked and
normalised by [`cleanColor`](../src/shared/colors.ts) (a typo drops that field instead of breaking the styling).

[`colorVars`](../src/shared/colors.ts) turns the set into CSS variables (`--thinking-bg`, `--tool-fg`, `--answer-bg`
with its padding, `--user-bg`, …); [`applyChatColors`](../src/main/colors.ts) puts them on `<html>` — the active
session's host profile first, otherwise `ui.colorProfile`. It runs when a session is shown
([`activate`](../src/main/sessions.ts)), after a theme change ([`setTheme`](../src/main/chatView.ts)) and when the
system switches between dark and light ([`wireChatColors`](../src/main/index.ts)). `styles.css` uses the variables
with the theme's own colours as fallback. Profiles are edited in [`colorEditor`](../src/main/colorSettings.ts) and
picked per host in the host list.

### Earlier messages: edit, run again, reuse

Each user bubble ([`SessionTab`](../src/main/sessionTab.ts)) gets buttons. "Edit" and "run again" first open an inline
panel under the message (`branchPanel` in [`SessionTab`](../src/main/sessionTab.ts)): an editor or a short question, with
"Cancel" (and Esc) – nothing changes until the user confirms. Then [`onUserAction`](../src/main/sessions.ts) asks Pi for
the fork points ([`SessionTab.forkPoints`](../src/main/sessionTab.ts), RPC `get_fork_messages`), matches the original
message by position or text and forks there ([`SessionTab.forkAt`](../src/main/sessionTab.ts), RPC `fork`): Pi writes a
new session file with the history up to that message; the original file stays. [`rekey`](../src/main/sessions.ts) moves
the tab to the new key and keeps group and colour, then the edited (or original) text is sent. "Go back to here" forks
before the *next* message (this message and its answer stay) and sends nothing. Each branch sets `SessionTab.undo`;
the bar above the input calls [`undoBranch`](../src/main/sessions.ts): [`SessionTab.switchTo`](../src/main/sessionTab.ts)
(RPC `switch_session`) returns to the previous file and the branch file is deleted. Sending a new message in the
branch ends the undo. "Use as new message"
puts the text into the input ([`fillInput`](../src/main/chatView.ts)).

When Pi loads a session file (fork, switch) it takes model and thinking level from that point of the history, i.e. the
model used back then. `SessionTab.keepModel` sets the model chosen before again — also around
[`SessionTab.restart`](../src/main/sessionTab.ts), so a reconnect or a tool change does not silently fall back to it.
After a PiBar restart the choice comes back from the settings through `SessionTab.applyChoice` (see
[Model presets](#model-presets)).

"Go back to here" also restores the files: [`SessionTab.send`](../src/main/sessionTab.ts) records the working tree of
before each own message ([`snapshot::take`](../src-tauri/src/snapshot.rs), a commit below
`refs/pibar/<session id>/<entry id>`). The state hangs on Pi's entry id of the message whose answer just ended, so
branches and compaction cannot shift which state belongs to which message. Going back to a message asks
[`planRewind`](../src/main/rewindFiles.ts) for the state of that message: the paths Pi changed from there on come from
the session file
([`touches`](../src-tauri/src/sessions.rs), the `path` of the `edit`/`write` calls), the state from the same session or a
branch of it (a Pi fork keeps the history), the difference from [`snapshot::preview`](../src-tauri/src/snapshot.rs)
– shown as a list before anything changes. After the fork [`applyRewind`](../src/main/rewindFiles.ts) puts exactly those
files back ([`snapshot::restore`](../src-tauri/src/snapshot.rs)); `SessionTab.undo` keeps the state from right before, so
[`undoBranch`](../src/main/sessions.ts) returns the files too ([`undoFiles`](../src/main/rewindFiles.ts)).

A session run from the Pi CLI has no recorded states; there "go back" only moves the conversation. Only files Pi changed
with `edit` and `write` come back – one it changed through `bash` (`rm`, `mv`, generators) does not, and folders without
Git have no states at all.

Versions of a message: Pi's fork keeps the entry ids of the shared history and writes `parentSession` into the
header. [`refreshBranches`](../src/main/branchNav.ts) takes the related sessions ([`branchFamily`](../src/shared/branches.ts)),
reads their user messages (`session_outlines`) and compares them with the fork points of the open session
([`branchesAt`](../src/shared/branches.ts)). Where they part, [`SessionTab.showBranches`](../src/main/sessionTab.ts) shows
"‹ 2/3 ›" under the message; a click calls [`switchBranch`](../src/main/sessions.ts), which switches the tab to that file
and scrolls to the same message.

In the left column the same family appears as one session: [`versionFamilies`](../src/shared/branches.ts) groups the
rows by their family root (the `parent` links of the whole session list, so a family stays together under a filter),
the newest file is the main row and the older versions hang under it, newest first – indented and collapsible under a
"Versions" heading like the subagents; a fold triangle in front of the session row toggles the same state
([`versionMap`](../src/main/sessionVersions.ts), [`versionKids`](../src/main/sessionVersions.ts),
[`versionChevron`](../src/main/sessionVersions.ts), wired in [`sessionSections`](../src/main/sessions.ts)). The fold state
is saved on the family root (`SessionMeta.versionsCollapsed`), so it survives when another version becomes the newest;
a dot on the folded heading marks the version shown in the chat. While searching, everything stays flat.

### Messages while Pi works

While Pi is busy, [`SessionTab.send`](../src/main/sessionTab.ts) queues a message: Enter as `followUp` (Pi gets it when
done), ⌥Enter as `steer` (in between, before Pi's next step). Pi reports its queue with `queue_update`;
`renderQueue` in [`chatView.ts`](../src/main/chatView.ts) lists it above the input. Pi can only clear the queue as a
whole (`clear_queue`), so switching, removing or taking a message back into the input goes through
[`SessionTab.editQueue`](../src/main/sessionTab.ts): clear, change, queue the rest again.

### Questions to the user

At `agent_settled` [`SessionTab`](../src/main/sessionTab.ts) looks for choice questions at the end of the last answer
([`findQuestions`](../src/shared/questions.ts)): a question followed by a list, or a list followed by "which of these…?".
If there are some, [`openQuestions`](../src/main/sessions.ts) opens [`questionDialog`](../src/main/answerDialog.ts):
options to tick and always a field for an own answer; the bar above the input reopens it. The answer goes out as the
next message ([`composeAnswer`](../src/shared/questions.ts)). Dialogs of Pi extensions (`extension_ui_request`:
select, confirm, input, editor) open [`uiRequest`](../src/main/answerDialog.ts) and are answered with `pi_reply`;
`notify` becomes a toast, `set_editor_text` fills the input.

### Default model for new sessions

`ui.defaultPreset` or `ui.defaultModel` + `ui.defaultThinking`, set with the star in the header
([`renderToolbar`](../src/main/chatView.ts)) or in the settings. [`openSession`](../src/main/sessions.ts) applies it to
new sessions ([`applyDefaults`](../src/main/sessions.ts), via [`SessionTab.setPreset`](../src/main/sessionTab.ts)) and the
session keeps it like any other choice. Which preset a new session starts with is decided by
[`defaultPresetFor`](../src/main/sessions.ts): the project's preset (`Project.preset`), else the host's
(`HostCfg.defaultPreset`, "Default preset" in the host card of the settings), else `ui.defaultPreset`
([`presetForNewSession`](../src/shared/presets.ts) takes the first id that still names a preset). The new-session
dialog ([`newSessionDialog`](../src/main/sessions.ts)) shows all model presets as buttons ([`presetPicker`](../src/shared/presetPicker.ts), "Default model" = no preset),
pre-selects that one, follows host and folder until one is clicked, and "Remember as default preset" stores the choice on
the project or the host. The folder quick starts (`ui.sessionPresets`) below it only show when set and start with the
picked preset; the quick bar shows it as "Model: default (…)". What is picked in the quick bar stays for its next
openings ([`choiceFor`](../src/quick/models.ts)); a session chosen by hand there keeps its own model ("Model: as in the
session") unless something is picked in the bar right then.

### Tool dock, attachments and tools

[`wireComposerTools`](../src/main/composerTools.ts) opens the dock when the mouse is within ~70 px (class `near`) and
fades it out with a short delay. Files come from the file picker, drag & drop or paste ([`addFiles`](../src/main/composerTools.ts)):
images are sent as Pi images, text files are appended as `<file name="…">` blocks ([`withFiles`](../src/shared/format.ts));
the chat shows them as cards again ([`splitFiles`](../src/shared/format.ts)). Tools: `SessionTab.toolset` (null = Pi's
default) is passed to `pi_open` and turned into `--tools` / `--no-tools` ([`tool_args`](../src-tauri/src/pi.rs));
changing it restarts Pi in the same session and stores it in `sessionMeta.tools`.

### Skills ("/" menu)

[`SessionTab.refreshModels`](../src/main/sessionTab.ts) also loads Pi's `get_commands`. Typing `/` in the input opens
[`wireSlashMenu`](../src/main/slashMenu.ts); picking an entry inserts `/skill:name ` (skills) or `/name `, which Pi
expands itself when the prompt is sent.

### Token statistics

[`SessionTab.measure`](../src/main/sessionTab.ts) times each live answer (first token → `message_end`) and adds usage to
[`TabStats`](../src/main/sessionTab.ts). [`SessionTab.refreshStats`](../src/main/sessionTab.ts) loads Pi's
`get_session_stats` (at start, after each answer, after a model change). [`renderUsage`](../src/main/usageStats.ts) draws
the status line under the input in the format of Pi's footer ([`footerParts`](../src/shared/format.ts): ↑ input,
↓ output, R cache read with its share of the input in %, W cache write, cost, context %/window), with model and thinking
level on the right; on hover [`wireUsage`](../src/main/usageStats.ts) shows the panel. The panel starts with Pi's session
id (`get_state` → `sessionId`, copied on click; `SessionTab.sessionId`), the same id the session menu copies
([`sessionMenu`](../src/main/sessionGroups.ts)).

### Layout and colour scheme

[`wireLayout`](../src/main/layout.ts) wires the panel buttons and the drag handles (widths in `ui.leftWidth` /
`ui.rightWidth`). Below 1120 px (right) or 820 px (left) window width, [`togglePanel`](../src/main/layout.ts) opens the
panel floating over the chat instead of as a column. [`applyTheme`](../src/shared/theme.ts) sets `data-theme` and the
native window theme; [`setTheme`](../src/main/chatView.ts) saves it and emits `theme-changed` for the quick bar.

**Text size**: [`applyFontScale`](../src/main/layout.ts) puts the factor from `ui.fontScale`
([`normalizeScale`](../src/shared/textScale.ts)) on `<html>` as `--fs`. Every `font-size` in
[`styles.css`](../src/main/styles.css) and [`quick.css`](../src/quick/quick.css) is `calc(… * var(--fs))`, so the whole
window scales without touching the panel widths; the terminal follows via `applyTermFont`
([font size of xterm.js](../src/main/terminal.ts)), the quick bar reads the factor in [`applyLook`](../src/quick/index.ts). Steps: [`stepScale`](../src/shared/textScale.ts) (⌘+ / ⌘−) and the
"Text size" row in the settings; ⌘0 is 100 %.

**Font**: [`setFont`](../src/main/layout.ts) saves `ui.font` and [`applyFont`](../src/shared/fonts.ts) puts it on `<html>` as
`--font`, in the main window and in the quick bar. Code and the terminal keep `--mono`.

### Sessions: names, pins, colours, groups

[`sessionItem`](../src/main/sessions.ts) rows open [`sessionMenu`](../src/main/sessionGroups.ts) on right click or "⋯":
rename ([`renameDialog`](../src/main/sessionGroups.ts): own name in `AppConfig.sessionMeta`, plus `set_session_name`
for an open session), pin, colour, move to group, reminder, "Copy session ID" (open tab: Pi's own id; closed
session: the id from the host's session list), close. [`sessionSections`](../src/main/sessions.ts) renders
pinned sessions first, then each group of `AppConfig.groups` (coloured, collapsible, [`groupMenu`](../src/main/sessionGroups.ts)),
then the rest. The quick bar uses the same names and lists pinned sessions first.

**Journal tab:** [`openTodaySession`](../src/main/toolbarJournal.ts) ignores repeat clicks from project selection through pin save.
[`openDayTab`](../src/main/dayTab.ts) shares lookup, opening and naming with the Quick Bar, including any failure.
[`openSession`](../src/main/sessions.ts) discards a late day start after closure or replacement. Only the same live tab
(or successfully loaded read-only history) qualifies for [`applyFrontPin`](../src/main/sessionTabs.ts). [`frontPinPlan`](../src/main/sessionTabs.ts) runs inside the save queue; no other pin or an
already dense front position means no write. The sync hook stamps the draft without advancing its live baseline.
After `save_config` succeeds, only the target's `tabPin` and the planned `tabPos` fields are merged, then sync
and rendering see the commit. A failed write discards the draft. If the tab lost ownership or the order changed
during IPC, the queue writes current settings back to disk instead of applying the stale plan. All writes still
use the Rust [`keep_owned`](../src-tauri/src/barcfg.rs) filter.

**A session before its first message** can be organised too – and it no longer disappears. A session without a
file is known by a stable key `<hostId>|new-<time>-<random>` ([`newPendingId`](../src/shared/pendingSessions.ts),
getter `key` of [`SessionTab`](../src/main/sessionTab.ts)), and [`refKey`](../src/main/sessionGroups.ts) uses it
for name, colour, group and pin – so the row in the list can be moved into a group, coloured or renamed right after
"New session" (the dialog also offers a group and a colour swatch row, [`startMetaPatch`](../src/shared/sessionStartMeta.ts)
combines both into one meta write; project colour names apply when started from a project; and the notification hook
pre-filled from [`notifyFor`](../src/shared/barTarget.ts) stores its setting only on deviation,
[`notifyPatch`](../src/shared/sessionStartMeta.ts), spec 2.7).
[`openSession`](../src/main/sessions.ts) writes `cwd` and `createdAt` into the session's meta right at the start
(Rust keeps both via `SessionMeta.extra`), so the entry is a **persistent placeholder**:
[`hostRows`](../src/main/sessions.ts) renders it via [`placeholdersOf`](../src/shared/pendingSessions.ts) also
without an open tab (created time, own name, colour and group as usual; an open tab and its placeholder never make
two rows). Clicking it opens the session under the same key (`pendingId` of [`openSession`](../src/main/sessions.ts)),
and [`restoreHostSession`](../src/main/sessions.ts) brings the last shown placeholder back after a restart.
Closing a tab keeps the placeholder; only "Delete …" in the session menu removes it
([`deleteSessionsDialog`](../src/main/sessionGroups.ts)). When Pi saves the session,
[`rekey`](../src/main/sessions.ts) moves the settings to `<hostId>|<sessionPath>` and drops the placeholder fields
([`migratedMeta`](../src/shared/pendingSessions.ts)). Pending keys stay out of the webapp sync
([`buildRequest`](../src/shared/metaSync.ts) filters them, [`applyResponse`](../src/shared/metaSync.ts) ignores
them in both directions).

**Unread**: a session whose answer nobody looked at is shown with a tinted row (accent bar on the left, stronger
tint), an accent-coloured title and the pill "unread" ([`sessionPill`](../src/main/activity.ts)); the same look
comes from the session menu ("Mark as unread" / "Mark as read", ⇧⌘U for the session on screen) or from a run that
settled while you were looking elsewhere (the tab's `unseen`). Such a run also writes `sessionMeta.unread` once it is
settled ([`onSettled`](../src/main/sessions.ts)), and a run in the background that ended while PiBar was closed leaves
it there as well – so the row, the ✓ counters and the Dock badge are back after a restart. The mark goes away when the
session is opened ([`activate`](../src/main/sessions.ts) → [`clearUnread`](../src/main/sessionGroups.ts), and again
when the window gets the focus).

**Connection dots** are not this: a dot in front of a host, a project or a host tab appears only when there is
something to report – "not reachable" (red) or "checking" (yellow); "connected" needs no dot, so the green dots are
gone ([`hostStatusDot`](../src/main/sessions.ts), tooltip [`hostStatusTitle`](../src/main/sessions.ts) and as title
on the host name). Sessions never carry a status dot, they say "working" in words.

⌘-click and ⇧-click select several sessions ([`selectClick`](../src/main/sessionSelect.ts)); the bar at the bottom
([`renderSelectionBar`](../src/main/sessionSelect.ts)) and the context menu ([`bulkMenu`](../src/main/sessionGroups.ts))
act on all of them via [`setMetaMany`](../src/main/sessionGroups.ts). Rows are draggable
([`dragStart`](../src/main/sessionSelect.ts), the whole selection if the row is selected); groups, the "Pinned" heading
and the drop zones under the list (pin, no group, new group) are [`dropTarget`](../src/main/sessionSelect.ts)s. Empty
groups only show while dragging. [`deleteSessionsDialog`](../src/main/sessionGroups.ts) asks with a list of the
sessions, closes open ones, calls [`sessions::delete`](../src-tauri/src/sessions.rs) and removes names, reminders and
folders of the deleted sessions; closing several open sessions asks first too
([`closeSessionsDialog`](../src/main/sessionGroups.ts)). HTML drag & drop needs `dragDropEnabled: false` on the main window
(`tauri.conf.json`).

### Copy a session

"Copy session …" in the session menu of a saved session ([`sessionMenu`](../src/main/sessionGroups.ts)) opens
[`copySessionDialog`](../src/main/sessionCopy.ts): the name of the copy ("<name> (copy)", changeable), the model it
continues with – "Like the original" (its saved preset, model and thinking level) or one of the model presets
([`presetPicker`](../src/shared/presetPicker.ts), the same buttons as in the new-session dialog) –, its group, whether
the original's settings go along and whether the copy opens right away.

`copy_session` → [`sessions::copy`](../src-tauri/src/sessions.rs) works on the host in two steps: a snapshot of the
file next to the copy (lines Pi appends meanwhile cannot split it), then the copy itself, written to a temporary file
and moved into place – never over an existing file. The header gets a new id and start time
([`copy_header`](../src-tauri/src/sessions.rs)); `parentSession` (Pi's fork) and `pibarParent` (subsession) are
dropped, so the copy is neither a version nor a subagent of the original. All entries stay as they are, so the whole
history and its branches come along; a `session_info` entry with the new name hangs under the newest entry
([`copy_info_line`](../src-tauri/src/sessions.rs)), like Pi's own `set_session_name`. The file is named like Pi names
its sessions (`<start time>_<id>.jsonl`, [`copy_file_name`](../src-tauri/src/sessions.rs)) in the folder of the
original, so the copy has the same working folder and belongs to the same project.

The copy's metadata comes from [`copiedMeta`](../src/shared/sessionCopy.ts): the name, the model choice, the group of
the dialog and – with "Take the settings of the original along" – the original's configuration
([`COPIED_SETTINGS`](../src/shared/sessionCopy.ts)); never its pin, unread mark, runs, place in the list or parent
link. Opening the copy applies the saved model choice ([`SessionTab.applyChoice`](../src/main/sessionTab.ts)). The
webapp has the same in the session sheet ([`sessionsCopy.ts`](../webapp/client/src/views/sessionsCopy.ts), command
`copy_session` → [`copySession`](../webapp/src/server/host/sessions.ts), same scripts); there the manual project
assignment goes along too.

### Views of the list: what I am working on

The funnel in the header of the left column ([`filterMenu`](../src/main/sessions.ts)) sets `ui.sessionFilter` ("all" or
"active") and `ui.sessionColors` (colour ids, or "none" for sessions without one; several at once, ORed – the colours
toggle and the menu comes back for the next pick). "Only what I am working on" keeps
the sessions that are active right now: Pi works there (in the foreground or as a run in the background), an answer is
unread, or the tab is open – [`passesFilter`](../src/shared/listFilter.ts) decides over the marks
[`hostRows`](../src/main/sessions.ts) puts on a row. A set filter (colours or "active") spans **all hosts and all
projects**: [`scopedHosts`](../src/shared/listFilter.ts) ignores the chosen host tab, and
[`effectiveCollapsed`](../src/shared/listFilter.ts) shows a collapsed host with hits open (display only, the saved
collapse state stands); without a filter the host tab and the collapsing work as before. Matching is by colour id, so
a colour is found in every project whatever its project-specific name ([`mergedColorLabels`](../src/shared/sessionColors.ts));
the menu shows the global names of the settings. [`renderHosts`](../src/main/sessions.ts) drops the rows that do not
belong to the view and hides hosts, projects and groups without a match, as it does while searching; a chip above the
list names the view and clears it ([`filterChip`](../src/main/sessions.ts)), and a view with nothing in it offers
"Show everything" ([`filterEmpty`](../src/main/sessions.ts)). The chip sits above the hosts, so a session that stops
working and was read disappears from the view on the next render – the chat on screen stays open. The webapp's view
sheet ([`viewSheet`](../webapp/client/src/views/sessionsOrg.ts)) and list ([`sessions.ts`](../webapp/client/src/views/sessions.ts))
use the same shared logic.

### Search in the list and in the messages

The field above the list ([`wireSearch`](../src/main/search.ts)) filters the rows while typing:
[`renderHosts`](../src/main/sessions.ts) keeps only the rows whose title, name or folder contains the text
([`matchesQuery`](../src/shared/search.ts)) and hides hosts and projects without a match. From two characters on, and
after a pause of 350 ms, [`searchAll`](../src/main/search.ts) asks every shown host (all of them, or the chosen one) in
parallel: `search_sessions` → [`search`](../src-tauri/src/sessions.rs), one `grep` over
`~/.pi/agent/sessions/*/*.jsonl`, locally or over SSH – the first matching line per file, plus that file's session
header and first own message; at most 40 files and 4000 characters per line (a tool result can be megabytes).
[`parse_hits`](../src-tauri/src/sessions.rs) turns such a line into a [`SearchHit`](../src-tauri/src/sessions.rs): the
role of the message, folder and title from the file itself (so a hit also works for a session outside the list, which
PiBar only reads the newest 300 of) and a snippet around the match – clean message text when the line still parses as
JSON, the raw text of the cut line otherwise. The hits land in `state.search` and [`searchHitsBlock`](../src/main/sessions.ts)
draws them above the hosts, newest first, with role ("You", "Pi", "Tool"), host and snippet
([`highlight`](../src/shared/search.ts) marks the match); a click opens the session. Each host's answer renders as soon
as it is there, and a counter drops the answers of a query that was typed over in the meantime; another host tab
(`pibar-host-changed` from [`selectHost`](../src/main/sessions.ts)) asks the hosts again, because only the shown ones
are searched. Esc or × shows the
whole list again ([`clearSearch`](../src/main/search.ts)); ⌘F jumps into the field
([`focusSearch`](../src/main/search.ts)).

### Sorting the list, also by hand

The ⇅ button in the header of the left column ([`viewMenu`](../src/main/sessions.ts)) sets `ui.sessionSort` – last
activity, creation, name, folder or "own order" – and `ui.sessionGroup` for the sections (date, folder, none). Every
block of the list sorts with it: [`sessionSections`](../src/main/sessions.ts) calls
[`sortRows`](../src/shared/sessionOrder.ts) for the pinned rows, each group and the rest of a host or a project, and
[`sectionRows`](../src/shared/sessionOrder.ts) adds the date or folder sections.

**Own order** is the one order the user makes: dragging a row up or down in the list
([`dropTarget`](../src/main/sessionSelect.ts) on the row, only in this mode – elsewhere a drop belongs to a group or a
drop zone) numbers the rows of that block again through [`applyOrder`](../src/main/sessionGroups.ts), which keeps the
place in `SessionMeta.order` (steps of 10). The dropped sessions take the group and pin state of the row they land on,
so a drop into another group also moves them there. Sections switch off with this mode
([`sessionSections`](../src/main/sessions.ts) passes `none`), and sessions without a place yet – new ones – stay above
the arranged ones ([`sortRows`](../src/shared/sessionOrder.ts)). A block is a host or a project, so a project can be
arranged differently from its host; [`startBlock`](../src/main/sessionSelect.ts) and
[`blockKeysOf`](../src/main/sessionSelect.ts) know the rows of the block being rendered.

### Projects: named folders below the hosts

A project is a name plus a folder on a host (`AppConfig.projects`, [`Project`](../src-tauri/src/config.rs)). The
["Projects" rubric](../src/main/projects.ts) sits under the hosts in the left column: [`renderProjects`](../src/main/projects.ts)
draws one collapsible card per project (the state stays in `collapsed`), which can be moved to another position by
dragging its grip ([`blockGrip`](../src/main/blockDrag.ts) → [`moveProject`](../src/main/projects.ts)), [`projectDialog`](../src/main/projectDialog.ts) creates and edits it (name, host,
folder via the folder picker) and [`projectMenu`](../src/main/projects.ts) offers "New session", rename, change folder
and delete. [`projectOf`](../src/main/projects.ts) matches a session to a project by host and working folder
([`inFolder`](../src/shared/format.ts) treats "~" as the host's home); such sessions appear under the project instead of
in the host's own list ([`hostRows`](../src/main/sessions.ts) filtered in [`renderHosts`](../src/main/sessions.ts)).
[`newSessionInProject`](../src/main/projects.ts) opens the new-session dialog with the project's host and folder fixed
([`newSessionDialog`](../src/main/sessions.ts) with `locked`), so a session started inside a project always runs in the
project's folder. Its own settings (name, group, pin, colour) keep working as usual.

A session working under a project shows at the project heading, also with the project collapsed: a spinner and a
counter ([`activityOfRows`](../src/main/activity.ts) over the project's [`ListRow`](../src/main/sessions.ts)s) plus a
tinted heading (class `working`). The rows carry `running`, which [`hostRows`](../src/main/sessions.ts) fills from the
tab and, while a tab is closed, from `sessionMeta.backgroundAt`; such marks are checked against `bg_running` in
[`renderHosts`](../src/main/sessions.ts) (`verifyBackgroundRun`), so a run that ended while PiBar was closed stops
spinning.

A project can set a default inference preset (`Project.preset`, id from `AppConfig.presets`):
[`newSessionInProject`](../src/main/projects.ts) passes the project to [`newSessionDialog`](../src/main/sessions.ts),
which pre-selects its preset (changeable; "Remember as default preset for project …" stores a new one) and hands the
choice to [`openSession`](../src/main/sessions.ts) / [`applyDefaults`](../src/main/sessions.ts). Order without a choice:
project, host (`HostCfg.defaultPreset`), `ui.defaultPreset` ([`defaultPresetFor`](../src/main/sessions.ts)); a preset
deleted in the settings falls back to the next one. Existing sessions keep their own model (the saved choice in `SessionMeta`).

A project can carry a **project specification** (`Project.spec`, "Project specification" in the project dialog
([`projectDialog`](../src/main/projectDialog.ts)) and its menu, a "Spec" badge at the heading) and choose **Pi's system
prompt** (`Project.systemPrompt`, "Pi system prompt" in the dialog and menu): Pi's default (the specification is
appended), an own system prompt (`Project.customPrompt` replaces Pi's default, the specification follows) or none
(only the specification); a badge "Own prompt" / "No Pi prompt" shows a replaced default.
[`promptPlan`](../src/shared/projectPrompt.ts) gives the parts of the prompt file and whether it replaces Pi's default;
[`SessionTab.promptFiles`](../src/main/sessionTab.ts) finds the project of the session ([`projectAt`](../src/shared/projects.ts))
and, at every start of Pi (`openPi`) and of a detached run (`bg_start`), writes the file through `project_prompt_file`
/ [`spec_file`](../src-tauri/src/agents.rs) to `~/.pibar/project-prompts` on the host: own prompt, then the agent
prompt of a subagent session, then the specification. Pi gets it as `--system-prompt` or `--append-system-prompt`
([`Prompts`](../src-tauri/src/pi.rs)); Pi still adds AGENTS.md, skills and the working folder. "None" never writes an
empty file (Pi would fall back to its default). A change applies from the next start of Pi in a session. The webapp
does the same: its chat ([`chatSession.ts`](../webapp/client/src/views/chatSession.ts), `promptFiles`) builds the plan
with the same [`promptPlan`](../src/shared/projectPrompt.ts), the server writes the file (`project_prompt_file`,
[`specFile`](../webapp/src/server/host/agents.ts)) and passes the flags in `pi_attach` and `bg_start`; its project
dialog ([`sessionsProjectDialog.ts`](../webapp/client/src/views/sessionsProjectDialog.ts)) edits Pi's system prompt
and the specification too.

A project can also fix the **chat view** its sessions start with (`Project.view`, "View" in the project dialog and
in its menu): [`SessionTab.startView`](../src/main/sessionTab.ts) reads it through
[`projectAt`](../src/shared/projects.ts) and falls back to `ui.chatMode` ([`defaultViewMode`](../src/main/sessionTab.ts)).
The header dropdown still sets the view of the session on screen ([`SessionTab.setViewMode`](../src/main/sessionTab.ts));
choosing the view the session starts with drops that own choice again. The view options themselves are
[`VIEWS`](../src/shared/chatViews.ts).

The same holds for the **context mode** (Pi extension `mode-guard`): a project can fix private or public for its
sessions (`Project.contextMode`, "Context mode" in the project dialog and in its menu).
[`SessionTab.startContextMode`](../src/main/sessionTab.ts) reads it through [`projectAt`](../src/shared/projects.ts) and
falls back to `ui.defaultMode` (the setting "Context mode" in the settings dialog, empty = Pi's default), see
[`startContextMode`](../src/shared/contextMode.ts). [`SessionTab.applyContext`](../src/main/sessionTab.ts) pushes that
mode to Pi; [`SessionTab.saveContext`](../src/main/sessionTab.ts) keeps only a mode the session switched in its header.

**Subprojects** are drawers inside a project, as deep as needed (`Project.parentId`, logic in
[`subprojects.ts`](../src/shared/subprojects.ts)). They share the host and folder of their main project (a changed
folder is copied down) and never match a session by folder – [`projectAt`](../src/shared/projects.ts) only knows main
projects. A session goes into one through `SessionMeta.subproject` ([`sessionProject`](../src/shared/subprojects.ts));
a subagent session follows its family's top session ([`familyRoot`](../src/main/subprojects.ts)). The name shows the
levels with dots ([`pathName`](../src/shared/subprojects.ts): "PiBar.Webapp.Login" or "1.1.1"). Each setting (preset,
view, context mode, Pi's system prompt, specification, colour names, the notification setting –
[`PROJECT_SETTINGS`](../src/shared/subprojects.ts)) comes from the parent unless the subproject keeps its own
(`Project.own`, the "Inherit" switches in [`projectDialog`](../src/main/projectDialog.ts)); an inherited
specification puts the parents' first. The day sessions of a project (`Project.daily`,
[`cleanDaily`](../src/shared/daily.ts)) are deliberately **not** inherited: they lie in the folder of the main
project, so only the main project has them.
[`resolveProject`](../src/shared/subprojects.ts) fills in the inherited values; the session's tab uses it for view,
context mode and prompt ([`SessionTab.project`](../src/main/sessionTab.ts)), the new-session dialog for the preset
([`defaultPresetFor`](../src/main/sessions.ts)). [`renderProjects`](../src/main/projects.ts) splits a main project's
rows by subproject and draws the subprojects nested inside the card (heading counts the whole subtree); sessions get
in through "Move to subproject" in their menu ([`subprojectEntries`](../src/main/subprojects.ts)), by dropping them
on a heading ([`moveToProject`](../src/main/subprojects.ts)) or by starting them from the subproject's `＋`.
Deleting a subproject moves its sessions and subprojects one level up; deleting a main project takes its subprojects
along ([`removeProject`](../src/shared/subprojects.ts), [`deleteProject`](../src/main/subprojects.ts)). The webapp
shows them the same way ([`sessionsProjects.ts`](../webapp/client/src/views/sessionsProjects.ts): nested blocks, a
row's (sub)project by its main project – "Move to project" or folder – and the subproject of its family's top
session); a session goes in through "Move to project" in its sheet, and its chat and new-session sheet use the
resolved settings.

**Colour names per project** (`Project.colorLabels`, "Colour names" in the project dialog): a project's own name of a
colour wins over the one of the settings ([`mergedColorLabels`](../src/shared/sessionColors.ts),
[`colorLabelsFor`](../src/main/subprojects.ts)): session menu, row tooltip and terminal tab use the names of the
session's project; the list filter keeps those of the settings and matches by colour id, so a colour is found in every
project whatever it is called there. In the webapp the row tooltip and the colour swatches of a session sheet
use them too ([`labelsOf`](../webapp/client/src/views/sessionsProjects.ts)).

### Voice: dictation, read aloud, text improvement

Settings in `AppConfig.voice` ([`VoiceCfg`](../src-tauri/src/config.rs), edited in [`voiceEditor`](../src/main/voiceSettings.ts)).
[`wireVoice`](../src/shared/voice.ts) wires the mic and improve buttons in both windows: the recording
([`startRecording`](../src/shared/voice.ts), MediaRecorder; macOS asks for the microphone, see `src-tauri/Info.plist`), turned into WAV by [`toWav`](../src/shared/wav.ts), goes
as base64 to `transcribe_audio` → [`transcribe`](../src-tauri/src/voice.rs) (OpenAI-compatible `/audio/transcriptions`
or a local command with `{file}`); optionally [`improve`](../src/shared/voice.ts) → `improve_text` →
[`improve`](../src-tauri/src/voice.rs) (`/chat/completions` with the prompt). Answers get a speaker button
(`readAloud` in [`sessionTab.ts`](../src/main/sessionTab.ts)); [`speak`](../src/shared/voice.ts) uses the system voice or
`speak_text` → [`speak`](../src-tauri/src/voice.rs) (asks for WAV, the type of the answer comes from its bytes: [`sniff_audio`](../src-tauri/src/voice.rs)). Auto read: `agent_settled` in [`SessionTab.onEvent`](../src/main/sessionTab.ts).

Call mode (`VoiceCfg.call`, [`CallCfg`](../src-tauri/src/config.rs)): the phone button → [`wireCallButton`](../src/main/callMode.ts)
creates a [`CallController`](../src/shared/call.ts) for the active tab. It keeps the microphone open
([`CallAudio`](../src/shared/callAudio.ts): the level every 50 ms in an audio worklet, so a background window keeps
hearing – not throttled in the background; the main window also has `backgroundThrottling: "disabled"` and `Info.plist`
turns App Nap off) and lets [`Vad`](../src/shared/callVad.ts) find the start and end of what was said (auto) or records
while the talk button / Space is held or 🔒 latches it (push-to-talk, [`PttLatch`](../src/shared/callLatch.ts)). A
long recording is cut into pieces ([`cutSegment`](../src/shared/callSegments.ts)) whose texts are put together in order
([`CallDraft`](../src/shared/callDraft.ts)); ⏸ pauses in every phase and ▶ goes on where it held
([`CallSpeech`](../src/shared/callSpeech.ts) holds the reading), and a recording that runs for 30 minutes asks whether it
goes on ([`AskWatch`](../src/shared/callAsk.ts), [`CallBar.ask`](../src/shared/callBar.ts)). Each piece goes through
`transcribe_audio`; what was said at the end of an utterance goes to [`SessionTab.send`](../src/main/sessionTab.ts),
while hanging up or a recording that ended on its own puts the words into the input as a draft
([`appendToInput`](../src/main/chatView.ts), `CallHost.draft`) – and the menu bar shows 🎙 while a call runs
([`indicator_set`](../src-tauri/src/lib.rs)). At `agent_settled` the tab hands the answer to the call instead of the auto
read; it is read with [`speak`](../src/shared/voice.ts), then the call listens again. With barge-in the detection keeps
running (stricter) while the answer is read, and speech stops it. The quick bar runs the same controller in its own
window (P7, spec 2.4/2.5): [`createBarCall`](../src/quick/call.ts) with the picker's frozen target, the bridge
[`createQuickCall`](../src/main/quickCall.ts) in the main window (one call app-wide, the 🎙 covers both surfaces) and
the "Start call" fallback for a start WKWebView blocks without a user gesture. The webapp does the same in
[`chatCall.ts`](../webapp/client/src/views/chatCall.ts) with the shared voice settings (admin page "Voice") and
[`readAloud.ts`](../webapp/client/src/readAloud.ts) for the voice.
HTTP goes through `curl`; the API key is passed on stdin.

### Language

[`init`](../src/main/index.ts) calls [`setLang`](../src/shared/i18n.ts) with `ui.language` ("auto", "en", "de"),
[`translateDom`](../src/shared/i18n.ts) fills static HTML via `data-i18n*` attributes, and
[`set_language`](../src-tauri/src/lib.rs) tells Rust so errors and the tray menu ([`tray_menu`](../src-tauri/src/lib.rs))
match. Changing the language in the settings reloads both windows (event `language-changed`).

## UI ↔ Rust interface

Tauri commands are registered in [`run`](../src-tauri/src/lib.rs) and typed in [`api`](../src/shared/api.ts).
A new command needs both.

| Command | Purpose |
| --- | --- |
| `get_config`, `save_config` | Settings (the quick bar position is managed by Rust only) |
| `config_load_error` | Settings file was damaged at start (reset, backup path); the main window shows it once |
| `set_language` | Language for messages from Rust and the tray menu |
| `test_host`, `list_sessions`, `list_models` | Check a host, list sessions and models |
| `search_sessions` | Sessions of a host whose messages contain the query (snippet, role, folder and title from the file) |
| `delete_sessions` | Delete session files (paths must lie in Pi's `sessions` folder) |
| `copy_session` | Copy a session file into a new session of its own (new id, start time and name; same folder) |
| `session_outlines` | User messages (entry ids) of session files, for the versions of a message |
| `session_touches` | Files Pi changed, per own message of a session file (for "go back") |
| `snapshot_take`, `rewind_preview`, `rewind_restore`, `rewind_undo` | File states for "go back": record before a message, show what changes, restore the files Pi changed, undo that |
| `pi_open`, `pi_send`, `pi_close`, `pi_close_all` | Pi process per session |
| `pi_session` | The session's Pi works on another file now (saved, fork, other branch): its lock follows |
| `session_watch` | What happened to an open session on the host: bytes, messages, run in the background, another Pi holding it |
| `bg_start`, `bg_follow`, `bg_running`, `bg_stop` | Run a message in the background: start detached, follow the log, ask whether it still runs, stop it |
| `screen_status`, `screen_request_access` | macOS permissions for screen sharing (Screen Recording, Accessibility) and asking for them |
| `screen_install` | Install the screen extension on a host (`~/.pi/agent/extensions/pibar-screen.ts`) |
| `screen_act`, `screen_show` | Carry out an approved screen request (hide PiBar, act, screenshot); bring PiBar back |
| `apps_status`, `apps_request_access`, `apps_install` | Apps in the background: macOS permissions, the extension `pibar-apps.ts` on a host |
| `apps_list`, `apps_resolve`, `apps_act` | Running apps, the app Pi named, look at or operate an allowed app (new screenshot and elements) |
| `indicator_set` | Mark in the menu bar: "screen" → "● Screen" while a session may see the screen, "apps" → "● Apps" while one may operate apps, "call" → "● Call" while a call runs; several can be on at once ([`indicator_text`](../src-tauri/src/lib.rs)) |
| `temp_install` | Install the temperature extension on a host (`~/.pi/agent/extensions/pibar-temperature.ts`); Pi loads it on the next session start |
| `pi_reply` | Answer to a dialog of a Pi extension (`extension_ui_response`, Pi sends no response) |
| `list_files`, `read_file`, `write_file`, `create_file`, `create_dir` | Files and folders of the tree (all files, or only Markdown/HTML/images) |
| `read_image` | An image of the file panel as base64 (read only) |
| `git_log`, `git_commit`, `git_diff` | Git history (read only): commits, files of a commit, diff of a file |
| `list_dirs` | Subfolders of a folder on the host, for the folder picker |
| `read_file_head` | Content of a file in Git HEAD, for the diff view |
| `term_open`, `term_write`, `term_resize`, `term_close`, `term_close_all` | Terminal: start a shell in a pty, send keys, resize, close one or all |
| `quick_hide`, `quick_resize`, `quick_reset_pos`, `show_main` | Windows |
| `set_hotkey`, `hotkey_status`, `set_double_tap`, `double_tap_status` | Hotkeys; the main window warns at start if the quick bar cannot open ([`warnQuickBar`](../src/main/index.ts)) |
| `capture_screen`, `ocr_image` | Screenshot and text recognition |
| `transcribe_audio`, `improve_text`, `speak_text` | Dictation, text improvement, read aloud |
| `diagnose`, `pi_stderr` | Diagnosis report of a host, stderr tail of a Pi process |

| Event | From → to | Contents |
| --- | --- | --- |
| `pi-event` | Rust → main window | `{ handle, event }`, one Pi event (see [Pi docs](https://pi.dev/docs/latest/json)) |
| `pi-exit` | Rust → main window | `{ handle, stderr }` when a Pi process ends; only the tab that still owns the handle ends ([`exitTargetsTab`](../src/shared/exitGuard.ts)) – Rust kills asynchronously, so the exit of a deliberately closed process arrives late and a restart has already dropped its handle |
| `term-output`, `term-exit` | Rust → main window | `{ id, data }` (base64 bytes of a terminal) and `{ id }` when its shell ends |
| `quick-show` | Rust → quick bar | The bar was opened |
| `quick-submit` | quick bar → main window | [`QuickSubmit`](../src/shared/api.ts) |
| `main-active`, `quick-request-active` | both directions | current session for the "Current" target |
| `language-changed` | main window → both | reload with the new language |
| `theme-changed` | main window → quick bar | new colour scheme (`auto`, `light`, `dark`) |

## Where do I change what?

| Goal | Starting point |
| --- | --- |
| Explain a chat error / add a diagnosis check | [`diag::run`](../src-tauri/src/diag.rs), [`diagnoseHints`](../src/main/diagnose.ts) |
| Chat error that only a restart fixes (Pi updated or removed on the host) | [`isStaleInstallError`](../src/shared/piErrors.ts), [`SessionTab.restart`](../src/main/sessionTab.ts) |
| Session open on two devices (read along, load again, take over) | [`syncStep`](../src/shared/sessionSync.ts), [`syncTab`](../src/main/sessionSync.ts), [`SessionTab.yieldTo`](../src/main/sessionTab.ts), [`ChatSync`](../webapp/client/src/views/chatSync.ts), [`move_script`](../src-tauri/src/lock.rs) |
| Session looks crashed after a restart/mode switch (late `pi-exit` of the old process) | [`exitTargetsTab`](../src/shared/exitGuard.ts), [`SessionTab.restart`](../src/main/sessionTab.ts) |
| Render a new Pi event | [`SessionTab.onEvent`](../src/main/sessionTab.ts) |
| Open chat links / PDFs in a browser or viewer (picker, session choice) | [`openLink`](../src/shared/openExternal.ts), [`opener.rs`](../src-tauri/src/opener.rs) |
| Screen sharing / control: modes, approval dialog, actions | [`screenControl.ts`](../src/main/screenControl.ts), [`screenMode.ts`](../src/shared/screenMode.ts), [`screen.rs`](../src-tauri/src/screen.rs), `src-tauri/extensions/pibar-screen.ts` |
| Apps in the background: allowances, actions, blocked apps | [`appControl.ts`](../src/main/appControl.ts), [`shared/appControl.ts`](../src/shared/appControl.ts), [`apps.rs`](../src-tauri/src/apps.rs), `src-tauri/extensions/pibar-apps.ts` |
| Runs in the background (detached Pi, log, pid) | [`bg.rs`](../src-tauri/src/bg.rs), [`SessionTab.sendToBackground`](../src/main/sessionTab.ts) |
| Chat views of a session, answer style hints | [`SessionTab.viewMode`](../src/main/sessionTab.ts), [`applyUiPrefs`](../src/main/chatView.ts), [`withAnswerStyle`](../src/shared/format.ts) |
| Plan/build mode of a session (read-only tools, plan hint) | [`SessionTab.setPlanMode`](../src/main/sessionTab.ts), [`shared/planMode.ts`](../src/shared/planMode.ts), [`renderPlan`](../src/main/chatView.ts) |
| Temperature of a session (slider, extension, `/temperature`) | [`SessionTab.setTemperature`](../src/main/sessionTab.ts), [`shared/temperature.ts`](../src/shared/temperature.ts), [`temp.rs`](../src-tauri/src/temp.rs), [`renderTemp`](../src/main/chatView.ts) |
| Quick action buttons (bottom right, settings section) | [`quickActions.ts`](../src/main/quickActions.ts), [`cleanQuickActions`](../src/shared/quickActions.ts), [`QuickActionCfg`](../src-tauri/src/config.rs) |
| Subagent rows under a session (extension runs, child sessions, folding) | [`sessionKids`](../src/main/subagents.ts), [`shared/subagents.ts`](../src/shared/subagents.ts), [`sessionSections`](../src/main/sessions.ts) |
| Version rows under a session (branch family in the list, folding) | [`versionMap`](../src/main/sessionVersions.ts), [`versionKids`](../src/main/sessionVersions.ts), [`versionFamilies`](../src/shared/branches.ts) |
| Subagent sessions of PiBar (agent definitions, "New subagent …", model choice) | [`subagentDialog`](../src/main/subagents.ts), [`openAgentSession`](../src/main/subagents.ts), [`resolveAgentModel`](../src/shared/subagents.ts), [`agents.rs`](../src-tauri/src/agents.rs) |
| Subagent concurrency (how many at once, per session and global) and stopping a running subagent | [`requestSubagent`](../src/main/subagents.ts), [`subagentWaits`](../src/shared/subagents.ts), [`subagentLimit`](../src/shared/llmLimits.ts), [`subagentClosed`](../src/main/subagents.ts), `ui.subagentLimit` in [`settings.ts`](../src/main/settings.ts), [`SessionTab.applySubsessionLimit`](../src/main/sessionTab.ts) |
| Subsessions: subagents as sessions of their own (Pi extension, tool `subsession`, parent link in the header) | `src-tauri/extensions/pibar-subsession.ts`, [`subsession.rs`](../src-tauri/src/subsession.rs), [`sessionKids`](../src/main/subagents.ts), [`installSubsession`](../src/main/subagents.ts), `sub_parent` in [`sessions.rs`](../src-tauri/src/sessions.rs) |
| Model, thinking level or preset of a session (kept when it is opened again) | [`SessionTab.saveChoice`](../src/main/sessionTab.ts), [`SessionTab.applyChoice`](../src/main/sessionTab.ts), [`SessionTab.adoptChoice`](../src/main/sessionTab.ts), [`resolveChoice`](../src/shared/presets.ts) |
| Token statistics panel | [`wireUsage`](../src/main/usageStats.ts), [`SessionTab.measure`](../src/main/sessionTab.ts), [`speedRows`](../src/shared/speed.ts) |
| Panel widths, narrow windows | [`applyLayout`](../src/main/layout.ts) |
| Text size of the window (⌘+ / ⌘− / ⌘0, in the shortcut overview too, setting) | [`FONT_SCALES`](../src/shared/textScale.ts), [`applyFontScale`](../src/main/layout.ts), [`LIST`](../src/main/shortcuts.ts) |
| Font of both windows (add one, bundle a font) | [`FONTS`](../src/shared/fonts.ts), [`setFont`](../src/main/layout.ts) |
| Terminal at the bottom: shell, pty, keys, colours | [`shell_command`](../src-tauri/src/terminal.rs), [`wireTerminal`](../src/main/terminal.ts) |
| Name and colour of a terminal tab (follows its session) | [`tabMeta`](../src/main/terminal.ts), [`refreshTermTabs`](../src/main/terminal.ts), [`focusSessionTab`](../src/main/terminal.ts), [`sessionStarted`](../src/main/terminal.ts), [`openTab`](../src/main/terminal.ts) |
| Filter views of the list (working, unread, open, several colours; across all hosts and projects) | [`filterMenu`](../src/main/sessions.ts), [`passesFilter`](../src/shared/listFilter.ts), [`scopedHosts`](../src/shared/listFilter.ts), [`hostRows`](../src/main/sessions.ts) |
| Search in the list and in the messages of all hosts | [`searchAll`](../src/main/search.ts), [`searchHitsBlock`](../src/main/sessions.ts), [`search`](../src-tauri/src/sessions.rs) |
| Session context menu, groups, colours | [`sessionMenu`](../src/main/sessionGroups.ts), [`COLORS`](../src/shared/sessionColors.ts) |
| Colour of a new session right in the "New session" dialog | [`newSessionDialog`](../src/main/sessions.ts), [`startMetaPatch`](../src/shared/sessionStartMeta.ts) |
| Sessions without a file yet (stable key, persistent placeholder row, delete, sync exclusion) | [`pendingSessions.ts`](../src/shared/pendingSessions.ts), [`hostRows`](../src/main/sessions.ts), [`openSession`](../src/main/sessions.ts), [`deleteSessionsDialog`](../src/main/sessionGroups.ts), [`buildRequest`](../src/shared/metaSync.ts) |
| Own descriptions of the session colours (settings, tooltips, legend in the colour menu) | [`sessionColorEditor`](../src/main/sessionColorSettings.ts), [`colorLabel`](../src/shared/sessionColors.ts), [`colorName`](../src/main/sessionGroups.ts) |
| Order of the blocks in the left column (hosts, projects), drag by the grip | [`blockGrip`](../src/main/blockDrag.ts), [`moveHost`](../src/main/hostFolders.ts), [`moveProject`](../src/main/projects.ts) |
| Folders of projects and hosts (card, counters, colour, state, sync) | [`folderCard`](../src/main/listFolders.ts), [`hostBlocks`](../src/main/hostFolders.ts), [`folderBlock`](../src/main/projectFolders.ts), [`listFolders.ts`](../src/shared/listFolders.ts), webapp: [`folderFrame`](../webapp/client/src/views/sessionsFolders.ts) |
| Projects in the left column (named folders, sessions grouped by folder, fixed preset of a project) | [`projects`](../src/main/projects.ts), [`presetForNewSession`](../src/shared/presets.ts), [`Project`](../src-tauri/src/config.rs) |
| Subprojects (nested drawers, dotted names, inherited settings, moving sessions in) | [`resolveProject`](../src/shared/subprojects.ts), [`sessionProject`](../src/shared/subprojects.ts), [`moveToProject`](../src/main/subprojects.ts), [`projectDialog`](../src/main/projectDialog.ts) |
| Colour names per project | [`mergedColorLabels`](../src/shared/sessionColors.ts), [`colorLabelsFor`](../src/main/subprojects.ts) |
| Another speech or LLM provider | [`voice.rs`](../src-tauri/src/voice.rs), [`voiceEditor`](../src/main/voiceSettings.ts) |
| Call mode (listening, barge-in, ⏸/▶, 🔒, pieces, bar) | [`CallController`](../src/shared/call.ts), [`Vad`](../src/shared/callVad.ts), [`CallBar`](../src/shared/callBar.ts), [`callMode.ts`](../src/main/callMode.ts) |
| A call in the quick bar (start, frozen target, draft, bridge to the main window) | [`quick/call.ts`](../src/quick/call.ts), [`quickCall.ts`](../src/main/quickCall.ts), [`quickCall.ts`](../src/shared/quickCall.ts), [`callStart`](../src/quick/wire.ts) |
| "Go back" to a message also restores files | [`planRewind`](../src/main/rewindFiles.ts), [`snapshot::take`](../src-tauri/src/snapshot.rs) (recording in [`SessionTab.send`](../src/main/sessionTab.ts)), [`touches`](../src-tauri/src/sessions.rs) |
| New Pi RPC command in the UI | method in [`SessionTab`](../src/main/sessionTab.ts) via [`api`](../src/shared/api.ts) (`api.pi`) |
| New Rust command | function in [`lib.rs`](../src-tauri/src/lib.rs) + register in [`run`](../src-tauri/src/lib.rs) + [`api`](../src/shared/api.ts) |
| Upload files into a folder of the tree (any type, e.g. PDF) | [`uploadDialog`](../src/main/fileUpload.ts), [`uploadDrop`](../src/main/fileUpload.ts), [`files::upload`](../src-tauri/src/files.rs) |
| Download a file of the tree to this computer (native save dialog, also over SSH) | [`downloadFile`](../src/main/files.ts), [`files::download`](../src-tauri/src/files.rs), `download_file` in [`lib.rs`](../src-tauri/src/lib.rs) |
| Export a session as JSON or CSV for machine evaluation | [`exportDialog`](../src/main/sessionExport.ts), [`shared/sessionExport.ts`](../src/shared/sessionExport.ts), [`sessions::export`](../src-tauri/src/sessions.rs), `save_text_file` in [`lib.rs`](../src-tauri/src/lib.rs) |
| Copy a session into a new one (name, model preset, settings that go along) | [`copySessionDialog`](../src/main/sessionCopy.ts), [`copiedMeta`](../src/shared/sessionCopy.ts), [`sessions::copy`](../src-tauri/src/sessions.rs); webapp: [`sessionsCopy.ts`](../webapp/client/src/views/sessionsCopy.ts), [`copySession`](../webapp/src/server/host/sessions.ts) |
| Delete a file or folder of the tree (two confirmations, roots excluded) | [`deleteDialog`](../src/main/deleteDialog.ts), [`deletePath`](../src/main/files.ts), [`files::delete`](../src-tauri/src/files.rs) |
| Chat colours (profile editor, roles) | [`colorSettings.ts`](../src/main/colorSettings.ts), [`shared/colors.ts`](../src/shared/colors.ts), [`styles.css`](../src/main/styles.css) |
| New setting | [`UiPrefs`](../src-tauri/src/config.rs) (with `serde(default)`) + [`AppConfig`](../src/shared/api.ts) + [`settingsDialog`](../src/main/settings.ts) |
| Config exchange with the webapp / sign-in / auto-sync after config saves | [`configExchange.ts`](../src/main/configExchange.ts), [`webapp.rs`](../src-tauri/src/webapp.rs), [`configSync.ts`](../src/main/configSync.ts), [`configExchangeMenu.ts`](../src/main/configExchangeMenu.ts), [`configExchangeTool.ts`](../src/main/configExchangeTool.ts), [`settings.ts`](../src/main/settings.ts) ("Webapp" section) |
| New or changed UI text | [`t`](../src/shared/i18n.ts) + German entry in the dictionary in the same file; Rust: [`tr`](../src-tauri/src/i18n.rs) |
| Another language | add a dictionary and an entry in [`LANGUAGES`](../src/shared/i18n.ts); Rust: [`i18n::set`](../src-tauri/src/i18n.rs) |
| Reminder presets | [`presetTimes`](../src/main/reminders.ts) |
| Model presets (editor, matching, order with the up/down arrows) | [`presetEditor`](../src/main/settings.ts), [`matchPreset`](../src/shared/presets.ts), [`movePreset`](../src/shared/presets.ts) |
| Another way to reach a host | [`shell_command`](../src-tauri/src/hostexec.rs) |
| Quick bar look | [`quick.html`](../quick.html), [`quick.css`](../src/quick/quick.css) |
| Where a message of the quick bar goes (standard/alternative target, journal day, main window after sending) | [`planBar`](../src/main/barTargets.ts), [`ensureDailySession`](../src/main/barTargets.ts), [`barTargetSettings.ts`](../src/main/barTargetSettings.ts), [`handleQuick`](../src/main/quickBridge.ts) |
| Day sessions of a project (pattern, switch time, night rule) and the default journal project of the 📓 button | [`dailyFields`](../src/main/projectDaily.ts), [`projectDialog`](../src/main/projectDialog.ts), [`daily.ts`](../src/shared/daily.ts), [`journalDefault.ts`](../src/shared/journalDefault.ts) |
| Double tap of the bar or of the call, and the 📌 pin | [`quickLauncher`](../src/main/barSettings.ts), [`barTaps.ts`](../src/shared/barTaps.ts), [`doubletap.rs`](../src-tauri/src/doubletap.rs), [`barcfg.rs`](../src-tauri/src/barcfg.rs) |
| Main window look | [`index.html`](../index.html), [`styles.css`](../src/main/styles.css) |
| Linux/Windows support for screenshot/OCR/double tap | [`capture`](../src-tauri/src/quick.rs), [`ocr`](../src-tauri/src/quick.rs), [`start`](../src-tauri/src/doubletap.rs) |

## Known gaps

- Two devices that send into the same session within the same second can still split its history: the look before a
  message and the message are two steps.
- Remote images in chat Markdown are blocked by the Content Security Policy (`security.csp` in `tauri.conf.json`), on
  purpose: an image URL from model output could leak data.
- Double tap, area screenshot and OCR with Apple Vision are macOS only.
- The terminal needs a pty: it is built for macOS and Linux (`portable-pty`); Windows is untested.
- "Go back" restores only files Pi changed with `edit`/`write`, and only in Git repositories: a file changed by a
  `bash` command (`rm`, `mv`, a generator) keeps its state, and the states themselves go away after 14 days (they live
  as unreachable objects until Git cleans them up).
- The search matches literal text (case-insensitive, `grep -F`), not a regular expression. Per host it reports at most
  40 session files and one hit per file (the first matching line), so a session with several matches appears once.
- The temperature slider needs the `pibar-temperature` extension on the host (its menu installs it in one click).
  Models that reject temperature – extended thinking, some reasoning models – keep their default.
- Reminders are only checked while PiBar is running (missed ones show as due on the next start).
- Runs in the background take one message at a time: no images, no steering, no dialogs of Pi extensions, and the
  model is fixed at the start. Their pid file (below `~/.pibar` on the host) removes the follower when the run ends;
  the log stays there as the place to look when a run ends without an answer.
