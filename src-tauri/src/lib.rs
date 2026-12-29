mod agents;
mod apps;
mod barcfg;
mod barpanel;
mod bg;
mod config;
mod diag;
mod disclaim;
mod doubletap;
mod files;
mod gitlog;
mod glow;
mod hostexec;
mod i18n;
mod lock;
mod models;
mod opener;
mod pi;
mod quick;
mod screen;
mod sessions;
mod snapshot;
mod subsession;
mod temp;
mod terminal;
mod voice;
mod watch;
mod webapp;

use config::AppConfig;
use pi::PiManager;
use serde_json::Value;
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::menu::{Menu, MenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Emitter, Manager, RunEvent, State, WindowEvent};
use terminal::TermManager;

/// What the menu bar shows: a screen session ("● Screen") and a running call ("● Call")
static SCREEN_MARK: AtomicBool = AtomicBool::new(false);
static APPS_MARK: AtomicBool = AtomicBool::new(false);
static CALL_MARK: AtomicBool = AtomicBool::new(false);

// ---------- Settings ----------

#[tauri::command]
fn get_config(app: AppHandle) -> AppConfig {
    config::load(&app)
}

#[tauri::command]
fn save_config(app: AppHandle, mut cfg: AppConfig) -> Result<(), String> {
    // Owner protection (rule 2c): behind the bar's lock, the fields the Rust core owns (quick bar position,
    // ui.bar.pinned, ui.bar.call_tap) are taken from the stored settings, so a window with a stale copy can
    // never overwrite them (barcfg::keep_owned)
    let _guard = barcfg::lock();
    let stored = config::load(&app);
    barcfg::keep_owned(&stored, &mut cfg);
    config::save(&app, &cfg)
}

/// Problem with the settings file at start (e.g. damaged and reset), shown once by the UI
#[tauri::command]
fn config_load_error() -> Option<String> {
    config::take_load_error()
}

// ---------- Hosts ----------

/// Test a connection: returns the host's Pi version.
#[tauri::command]
async fn test_host(app: AppHandle, host_id: String) -> Result<String, String> {
    let host = config::find_host(&app, &host_id)?;
    tauri::async_runtime::spawn_blocking(move || {
        let pi = if host.pi_command.trim().is_empty() { "pi".to_string() } else { host.pi_command.clone() };
        hostexec::run_shell(&host, &format!("{pi} --version"), None).map(|s| s.trim().to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// A host's available models (via `pi --list-models`, without a running session)
#[tauri::command]
async fn list_models(app: AppHandle, host_id: String) -> Result<Vec<models::ModelInfo>, String> {
    let host = config::find_host(&app, &host_id)?;
    tauri::async_runtime::spawn_blocking(move || models::list(&host)).await.map_err(|e| e.to_string())?
}

// ---------- Sessions ----------

#[tauri::command]
async fn list_sessions(app: AppHandle, host_id: String) -> Result<Vec<sessions::SessionInfo>, String> {
    let host = config::find_host(&app, &host_id)?;
    tauri::async_runtime::spawn_blocking(move || sessions::list(&host)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn delete_sessions(app: AppHandle, host_id: String, paths: Vec<String>) -> Result<usize, String> {
    let host = config::find_host(&app, &host_id)?;
    tauri::async_runtime::spawn_blocking(move || sessions::delete(&host, &paths)).await.map_err(|e| e.to_string())?
}

/// Copy a session into a new session of its own with a new name (src/main/sessionCopy.ts)
#[tauri::command]
async fn copy_session(
    app: AppHandle,
    host_id: String,
    path: String,
    name: String,
) -> Result<sessions::CopiedSession, String> {
    let host = config::find_host(&app, &host_id)?;
    tauri::async_runtime::spawn_blocking(move || sessions::copy(&host, &path, &name))
        .await
        .map_err(|e| e.to_string())?
}

/// User messages (entry ids) of session files, to show where branches part (src/main/branchNav.ts)
#[tauri::command]
async fn session_outlines(
    app: AppHandle,
    host_id: String,
    paths: Vec<String>,
) -> Result<Vec<sessions::SessionOutline>, String> {
    let host = config::find_host(&app, &host_id)?;
    tauri::async_runtime::spawn_blocking(move || sessions::outlines(&host, &paths)).await.map_err(|e| e.to_string())?
}

/// Sessions of a host whose messages contain `query` (one grep over all session files, src/main/search.ts)
#[tauri::command]
async fn search_sessions(app: AppHandle, host_id: String, query: String) -> Result<Vec<sessions::SearchHit>, String> {
    let host = config::find_host(&app, &host_id)?;
    tauri::async_runtime::spawn_blocking(move || sessions::search(&host, &query)).await.map_err(|e| e.to_string())?
}

/// Whole session file as JSONL text for the export dialog (src/main/sessionExport.ts, [`sessions::export`])
#[tauri::command]
async fn read_session_file(app: AppHandle, host_id: String, path: String) -> Result<String, String> {
    let host = config::find_host(&app, &host_id)?;
    tauri::async_runtime::spawn_blocking(move || sessions::export(&host, &path)).await.map_err(|e| e.to_string())?
}

/// POST to the PiBar webapp (sign-in, sign-out, sync); only its desktop endpoints, see [`webapp::PATHS`]
#[tauri::command]
async fn webapp_request(
    base: String,
    path: String,
    token: String,
    body: Option<String>,
) -> Result<webapp::Answer, String> {
    tauri::async_runtime::spawn_blocking(move || webapp::post(&base, &path, &token, body.as_deref()))
        .await
        .map_err(|e| e.to_string())?
}

/// Save exported text to this computer: a native save dialog (rfd) picks the target.
/// false = the user cancelled the dialog.
#[tauri::command]
async fn save_text_file(name: String, text: String) -> Result<bool, String> {
    let Some(target) = rfd::AsyncFileDialog::new().set_file_name(name).save_file().await else {
        return Ok(false);
    };
    target.write(text.as_bytes()).await.map_err(|e| {
        i18n::tr(format!("Could not save the file: {e}"), format!("Datei konnte nicht gespeichert werden: {e}"))
    })?;
    Ok(true)
}

// ---------- Pi processes ----------

#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn pi_open(
    app: AppHandle,
    mgr: State<'_, PiManager>,
    host_id: String,
    cwd: String,
    session_path: Option<String>,
    tools: Option<Vec<String>>,
    append_prompt: Option<String>,
    system_prompt: Option<String>,
    force: Option<bool>,
    screen: Option<String>,
    apps: Option<bool>,
) -> Result<u32, String> {
    let host = config::find_host(&app, &host_id)?;
    // session lock (src-tauri/src/lock.rs): another live Pi (the webapp) holding the session refuses the start,
    // unless `force` takes it over; the check runs on the host, so off the main thread
    if let Some(p) = session_path.clone() {
        let h = host.clone();
        let force = force.unwrap_or(false);
        tauri::async_runtime::spawn_blocking(move || lock::claim(&h, &p, force)).await.map_err(|e| e.to_string())??;
    }
    let prompts = pi::Prompts { append: append_prompt, system: system_prompt };
    mgr.open(&app, &host, &cwd, session_path, tools, prompts, screen.as_deref(), apps.unwrap_or(false))
}

/// The session's Pi works on this file now (new session saved, fork, other branch): its lock follows
#[tauri::command]
async fn pi_session(app: AppHandle, host_id: String, handle: u32, path: String) -> Result<(), String> {
    let host = config::find_host(&app, &host_id)?;
    tauri::async_runtime::spawn_blocking(move || app.state::<PiManager>().move_lock(&host, handle, &path))
        .await
        .map_err(|e| e.to_string())?
}

/// What happened to an open session on the host: size, messages, run in the background, another Pi holding it
/// (src-tauri/src/watch.rs; src/shared/sessionSync.ts decides what follows)
#[tauri::command]
async fn session_watch(app: AppHandle, host_id: String, path: String) -> Result<watch::SessionWatch, String> {
    let host = config::find_host(&app, &host_id)?;
    tauri::async_runtime::spawn_blocking(move || watch::look(&host, &path)).await.map_err(|e| e.to_string())?
}

// ---------- Subagent definitions (src-tauri/src/agents.rs) ----------

#[tauri::command]
async fn list_agents(app: AppHandle, host_id: String, cwd: String) -> Result<Vec<agents::AgentInfo>, String> {
    let host = config::find_host(&app, &host_id)?;
    tauri::async_runtime::spawn_blocking(move || agents::list(&host, &cwd)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn agent_prompt_file(app: AppHandle, host_id: String, path: String) -> Result<String, String> {
    let host = config::find_host(&app, &host_id)?;
    tauri::async_runtime::spawn_blocking(move || agents::prompt_file(&host, &path)).await.map_err(|e| e.to_string())?
}

/// The project's prompt file on the host (src-tauri/src/agents.rs): own system prompt `lead`, agent prompt `base`,
/// project specification `content`
#[tauri::command]
async fn project_prompt_file(
    app: AppHandle,
    host_id: String,
    key: String,
    lead: Option<String>,
    content: String,
    base: Option<String>,
) -> Result<String, String> {
    let host = config::find_host(&app, &host_id)?;
    let lead = lead.unwrap_or_default();
    tauri::async_runtime::spawn_blocking(move || agents::spec_file(&host, &key, &lead, &content, base.as_deref()))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn pi_send(mgr: State<'_, PiManager>, handle: u32, cmd: Value) -> Result<Value, String> {
    mgr.send(handle, cmd).await
}

/// Answer to a dialog Pi asked for (extension_ui_response); only this message type is passed on
#[tauri::command]
fn pi_reply(mgr: State<'_, PiManager>, handle: u32, msg: Value) -> Result<(), String> {
    if msg.get("type").and_then(Value::as_str) != Some("extension_ui_response") {
        return Err("only extension_ui_response".into());
    }
    mgr.reply(handle, &msg)
}

#[tauri::command]
fn pi_stderr(mgr: State<'_, PiManager>, handle: u32) -> String {
    mgr.stderr(handle)
}

#[tauri::command]
async fn diagnose(app: AppHandle, host_id: String, provider: String, model: String) -> Result<String, String> {
    let host = config::find_host(&app, &host_id)?;
    tauri::async_runtime::spawn_blocking(move || diag::run(&host, &provider, &model)).await.map_err(|e| e.to_string())
}

#[tauri::command]
fn pi_close(mgr: State<'_, PiManager>, handle: u32) {
    mgr.close(handle);
}

/// Stop all Pi processes (the main window calls this on start, e.g. after a reload)
#[tauri::command]
fn pi_close_all(mgr: State<'_, PiManager>) {
    mgr.close_all();
}

// ---------- Runs in the background ----------

/// Send one message as a detached run on the host ("in the background"): Pi keeps going when PiBar quits or the
/// connection drops. Returns the handle of the log follower, i.e. of the stream the UI shows.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn bg_start(
    app: AppHandle,
    mgr: State<'_, PiManager>,
    host_id: String,
    cwd: String,
    session: String,
    prompt: String,
    provider: Option<String>,
    model_id: Option<String>,
    thinking: Option<String>,
    tools: Option<Vec<String>>,
    public_mode: Option<bool>,
    subsession_context: Option<String>,
    temperature: Option<f64>,
    append_prompt: Option<String>,
    system_prompt: Option<String>,
) -> Result<u32, String> {
    let host = config::find_host(&app, &host_id)?;
    let mut args: Vec<String> = vec!["--session".into(), session.clone()];
    // the flag of Pi's mode-guard extension: reduce the context already in the detached run
    if public_mode.unwrap_or(false) {
        args.push("--public-mode".into());
    }
    if let Some(value) = subsession_context.filter(|v| !v.is_empty()) {
        args.push("--subsession-context".into());
        args.push(value);
    }
    // the flag of PiBar's temperature extension: the sampling temperature of the detached run
    if let Some(v) = temperature.filter(|v| v.is_finite() && (0.0..=2.0).contains(v)) {
        args.push("--temperature".into());
        args.push(v.to_string());
    }
    if let Some(p) = provider.filter(|p| !p.trim().is_empty()) {
        args.push("--provider".into());
        args.push(p);
    }
    if let Some(m) = model_id.filter(|m| !m.trim().is_empty()) {
        args.push("--model".into());
        args.push(m);
    }
    if let Some(t) = thinking.filter(|t| !t.trim().is_empty()) {
        args.push("--thinking".into());
        args.push(t);
    }
    args.extend(pi::tool_args(tools.as_deref()));
    // project prompt / agent prompt, as in pi_open
    args.extend(pi::Prompts { append: append_prompt, system: system_prompt }.args());
    args.push(prompt);
    let (h, sess) = (host.clone(), session.clone());
    tauri::async_runtime::spawn_blocking(move || bg::start(&h, &cwd, &sess, &args))
        .await
        .map_err(|e| e.to_string())??;
    mgr.open_follow(&app, &host, &session)
}

/// Install the temperature extension on a host (Pi loads it on the next start of a session)
#[tauri::command]
async fn temp_install(app: AppHandle, host_id: String) -> Result<(), String> {
    let host = config::find_host(&app, &host_id)?;
    tauri::async_runtime::spawn_blocking(move || temp::install(&host)).await.map_err(|e| e.to_string())?
}

// ---------- Screen sharing and control (src-tauri/src/screen.rs) ----------

/// What this Mac allows PiBar (Screen Recording, Accessibility); `supported` = false off macOS
#[tauri::command]
fn screen_status() -> screen::Status {
    screen::status()
}

/// Ask macOS for a permission: "capture" (Screen Recording) or "control" (Accessibility)
#[tauri::command]
fn screen_request_access(kind: String) {
    screen::request_access(&kind)
}

/// Install the screen extension on a host (Pi loads it on the next start of a session)
#[tauri::command]
async fn screen_install(app: AppHandle, host_id: String) -> Result<(), String> {
    let host = config::find_host(&app, &host_id)?;
    tauri::async_runtime::spawn_blocking(move || screen::install(&host)).await.map_err(|e| e.to_string())?
}

/// Carry out a screen request the user approved and return the new screenshot
#[tauri::command]
async fn screen_act(
    app: AppHandle,
    action: screen::Action,
    hide: bool,
    show_after: bool,
) -> Result<screen::Shot, String> {
    tauri::async_runtime::spawn_blocking(move || screen::act(&app, &action, hide, show_after))
        .await
        .map_err(|e| e.to_string())?
}

/// Bring PiBar to the front for an approval dialog
#[tauri::command]
fn screen_show(app: AppHandle) {
    screen::show(&app)
}

/// The run is over: PiBar comes back the way it stood before it hid itself for Pi
#[tauri::command]
fn screen_restore(app: AppHandle) {
    screen::restore(&app)
}

/// Red frame around the main display while Pi uses the screen (glow.rs)
#[tauri::command]
fn screen_glow(app: AppHandle, on: bool) {
    glow::show(&app, on)
}

// ---------- Apps in the background (src-tauri/src/apps.rs) ----------

/// What this Mac allows PiBar (Screen Recording, Accessibility); `supported` = false off macOS
#[tauri::command]
fn apps_status() -> apps::Status {
    apps::status()
}

/// Ask macOS for Accessibility
#[tauri::command]
fn apps_request_access() {
    apps::request_access()
}

/// Install the apps extension on a host (Pi loads it on the next start of a session)
#[tauri::command]
async fn apps_install(app: AppHandle, host_id: String) -> Result<(), String> {
    let host = config::find_host(&app, &host_id)?;
    tauri::async_runtime::spawn_blocking(move || apps::install(&host)).await.map_err(|e| e.to_string())?
}

/// Running apps of this Mac
#[tauri::command]
async fn apps_list() -> Result<Vec<apps::AppInfo>, String> {
    tauri::async_runtime::spawn_blocking(apps::list).await.map_err(|e| e.to_string())
}

/// The app Pi named, running or installed
#[tauri::command]
async fn apps_resolve(name: String) -> Result<apps::AppInfo, String> {
    tauri::async_runtime::spawn_blocking(move || apps::resolve(&name)).await.map_err(|e| e.to_string())?
}

/// Look at or operate an app the user allowed; it stays in the background
#[tauri::command]
async fn apps_act(action: apps::Action) -> Result<apps::View, String> {
    tauri::async_runtime::spawn_blocking(move || apps::act(&action)).await.map_err(|e| e.to_string())?
}

/// Mark in the menu bar that something runs: "screen" = a session may see or operate the screen ("● Screen"),
/// "apps" = a session may operate apps in the background ("● Apps"),
/// "call" = a call is running ("● Call"). Several can be on at the same time; the title shows what is on.
#[tauri::command]
fn indicator_set(app: AppHandle, kind: String, active: bool) -> Result<(), String> {
    match kind.as_str() {
        "screen" => SCREEN_MARK.store(active, Ordering::SeqCst),
        "apps" => APPS_MARK.store(active, Ordering::SeqCst),
        "call" => CALL_MARK.store(active, Ordering::SeqCst),
        other => return Err(format!("unknown indicator: {other}")),
    }
    indicator(&app);
    Ok(())
}

/// The menu bar title and tip for the marks that are on (pure, so both languages can be tested)
fn indicator_text(screen: bool, apps: bool, call: bool, german: bool) -> (String, String) {
    let pick = |en: &str, de: &str| if german { de.to_string() } else { en.to_string() };
    // plain words: emoji look out of place next to the other menu bar items
    let mut on: Vec<String> = Vec::new();
    if call {
        on.push(pick("Call", "Anruf"));
    }
    if screen {
        on.push(pick("Screen", "Bildschirm"));
    }
    if apps {
        on.push("Apps".into());
    }
    let title = if on.is_empty() { String::new() } else { format!("● {}", on.join(" · ")) };
    let mut tips: Vec<String> = Vec::new();
    if call {
        tips.push(pick("PiBar – a call is running", "PiBar – ein Anruf läuft"));
    }
    if screen {
        tips.push(pick("PiBar – Pi may see your screen", "PiBar – Pi darf deinen Bildschirm sehen"));
    }
    if apps {
        tips.push(pick("PiBar – Pi may operate apps", "PiBar – Pi darf Apps bedienen"));
    }
    (title, if tips.is_empty() { "PiBar".to_string() } else { tips.join(" · ") })
}

/// Set the menu bar title and tip from the marks that are on
fn indicator(app: &AppHandle) {
    let screen = SCREEN_MARK.load(Ordering::SeqCst);
    let apps = APPS_MARK.load(Ordering::SeqCst);
    let call = CALL_MARK.load(Ordering::SeqCst);
    let Some(tray) = app.tray_by_id("pibar") else { return };
    let (title, tip) = indicator_text(screen, apps, call, i18n::is_german());
    #[cfg(target_os = "macos")]
    let _ = tray.set_title(Some(title));
    #[cfg(not(target_os = "macos"))]
    let _ = title;
    let _ = tray.set_tooltip(Some(tip));
}

/// Install the subsession extension on a host (Pi loads it on the next start of a session)
#[tauri::command]
async fn subsession_install(app: AppHandle, host_id: String) -> Result<(), String> {
    let host = config::find_host(&app, &host_id)?;
    tauri::async_runtime::spawn_blocking(move || subsession::install(&host)).await.map_err(|e| e.to_string())?
}

/// Follow a run in the background that was started earlier (e.g. before PiBar was restarted)
#[tauri::command]
fn bg_follow(app: AppHandle, mgr: State<'_, PiManager>, host_id: String, session: String) -> Result<u32, String> {
    let host = config::find_host(&app, &host_id)?;
    mgr.open_follow(&app, &host, &session)
}

/// Is a session's run in the background still going?
#[tauri::command]
async fn bg_running(app: AppHandle, host_id: String, session: String) -> Result<bool, String> {
    let host = config::find_host(&app, &host_id)?;
    tauri::async_runtime::spawn_blocking(move || bg::running(&host, &session)).await.map_err(|e| e.to_string())?
}

/// Stop a session's run in the background (the session file keeps what Pi wrote so far)
#[tauri::command]
async fn bg_stop(app: AppHandle, host_id: String, session: String) -> Result<(), String> {
    let host = config::find_host(&app, &host_id)?;
    tauri::async_runtime::spawn_blocking(move || bg::stop(&host, &session)).await.map_err(|e| e.to_string())?
}

// ---------- Terminal (interactive shell in a pty) ----------

/// Start a shell in a folder of the host; returns the id of the terminal
#[tauri::command]
fn term_open(
    app: AppHandle,
    mgr: State<'_, TermManager>,
    host_id: String,
    cwd: String,
    cols: u16,
    rows: u16,
) -> Result<u32, String> {
    let host = config::find_host(&app, &host_id)?;
    mgr.open(&app, &host, &cwd, cols, rows)
}

/// Keys and pasted text from the terminal
#[tauri::command]
fn term_write(mgr: State<'_, TermManager>, id: u32, data: String) -> Result<(), String> {
    mgr.write(id, &data)
}

#[tauri::command]
fn term_resize(mgr: State<'_, TermManager>, id: u32, cols: u16, rows: u16) -> Result<(), String> {
    mgr.resize(id, cols, rows)
}

#[tauri::command]
fn term_close(mgr: State<'_, TermManager>, id: u32) {
    mgr.close(id);
}

/// Stop all terminals (the main window calls this on start, e.g. after a reload)
#[tauri::command]
fn term_close_all(mgr: State<'_, TermManager>) {
    mgr.close_all();
}

// ---------- Language ----------

/// UI language changed: use it for Rust messages and rebuild the tray menu
#[tauri::command]
fn set_language(app: AppHandle, lang: String) {
    i18n::set(&lang);
    if let (Some(tray), Ok(menu)) = (app.tray_by_id("pibar"), tray_menu(&app)) {
        let _ = tray.set_menu(Some(menu));
    }
}

// ---------- Files ----------

#[tauri::command]
async fn list_files(
    app: AppHandle,
    host_id: String,
    folders: Vec<String>,
    git: Option<bool>,
    docs_only: Option<bool>,
) -> Result<Vec<files::FolderListing>, String> {
    let host = config::find_host(&app, &host_id)?;
    let git = git.unwrap_or(false);
    let docs_only = docs_only.unwrap_or(false);
    tauri::async_runtime::spawn_blocking(move || files::list(&host, &folders, git, docs_only))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn read_file(app: AppHandle, host_id: String, path: String) -> Result<String, String> {
    let host = config::find_host(&app, &host_id)?;
    tauri::async_runtime::spawn_blocking(move || files::read(&host, &path)).await.map_err(|e| e.to_string())?
}

/// An image of the file panel as base64 (read only)
#[tauri::command]
async fn read_image(app: AppHandle, host_id: String, path: String) -> Result<files::ImageData, String> {
    let host = config::find_host(&app, &host_id)?;
    tauri::async_runtime::spawn_blocking(move || files::read_image(&host, &path)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn read_file_head(app: AppHandle, host_id: String, path: String) -> Result<files::HeadVersion, String> {
    let host = config::find_host(&app, &host_id)?;
    tauri::async_runtime::spawn_blocking(move || files::read_head(&host, &path)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn write_file(app: AppHandle, host_id: String, path: String, content: String) -> Result<(), String> {
    let host = config::find_host(&app, &host_id)?;
    tauri::async_runtime::spawn_blocking(move || files::write(&host, &path, &content))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn create_file(app: AppHandle, host_id: String, path: String) -> Result<(), String> {
    let host = config::find_host(&app, &host_id)?;
    tauri::async_runtime::spawn_blocking(move || files::create(&host, &path)).await.map_err(|e| e.to_string())?
}

/// Upload a file of any type (e.g. PDF) into a folder on the host; data is base64.
/// Big files come in pieces (`chunk`, src/shared/upload.ts).
/// false = the file exists and was kept (ask the user, then call again with overwrite).
#[tauri::command]
async fn upload_file(
    app: AppHandle,
    host_id: String,
    path: String,
    data: String,
    overwrite: Option<bool>,
    chunk: Option<files::Chunk>,
) -> Result<bool, String> {
    let host = config::find_host(&app, &host_id)?;
    let overwrite = overwrite.unwrap_or(false);
    tauri::async_runtime::spawn_blocking(move || files::upload(&host, &path, &data, overwrite, chunk.as_ref()))
        .await
        .map_err(|e| e.to_string())?
}

/// Download a file of any type from the host to this computer: [`files::download`] reads it as base64 through
/// the shell (locally and over SSH), then a native save dialog (rfd) picks the local target and gets the bytes.
/// false = the user cancelled the dialog.
#[tauri::command]
async fn download_file(app: AppHandle, host_id: String, path: String) -> Result<bool, String> {
    let host = config::find_host(&app, &host_id)?;
    let name = path.rsplit('/').next().unwrap_or("file").to_string();
    let bytes = tauri::async_runtime::spawn_blocking(move || files::download(&host, &path))
        .await
        .map_err(|e| e.to_string())??;
    let Some(target) = rfd::AsyncFileDialog::new().set_file_name(name).save_file().await else {
        return Ok(false);
    };
    target.write(&bytes).await.map_err(|e| {
        i18n::tr(format!("Could not save the file: {e}"), format!("Datei konnte nicht gespeichert werden: {e}"))
    })?;
    Ok(true)
}

#[tauri::command]
async fn list_dirs(
    app: AppHandle,
    host_id: String,
    path: String,
    hidden: Option<bool>,
) -> Result<files::DirListing, String> {
    let host = config::find_host(&app, &host_id)?;
    let hidden = hidden.unwrap_or(false);
    tauri::async_runtime::spawn_blocking(move || files::list_dirs(&host, &path, hidden))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn create_dir(app: AppHandle, host_id: String, path: String) -> Result<(), String> {
    let host = config::find_host(&app, &host_id)?;
    tauri::async_runtime::spawn_blocking(move || files::create_dir(&host, &path)).await.map_err(|e| e.to_string())?
}

/// Delete a file or folder inside the session folders (`roots`); the UI asks twice (src/main/deleteDialog.ts)
#[tauri::command]
async fn delete_path(app: AppHandle, host_id: String, path: String, roots: Vec<String>) -> Result<(), String> {
    let host = config::find_host(&app, &host_id)?;
    tauri::async_runtime::spawn_blocking(move || files::delete(&host, &path, &roots))
        .await
        .map_err(|e| e.to_string())?
}

// ---------- Git history (read only) ----------

#[tauri::command]
async fn git_log(
    app: AppHandle,
    host_id: String,
    dir: String,
    file: Option<String>,
    limit: Option<u32>,
) -> Result<Vec<gitlog::Commit>, String> {
    let host = config::find_host(&app, &host_id)?;
    tauri::async_runtime::spawn_blocking(move || gitlog::log(&host, &dir, file.as_deref(), limit.unwrap_or(200)))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn git_commit(
    app: AppHandle,
    host_id: String,
    dir: String,
    hash: String,
) -> Result<gitlog::CommitDetail, String> {
    let host = config::find_host(&app, &host_id)?;
    tauri::async_runtime::spawn_blocking(move || gitlog::commit(&host, &dir, &hash)).await.map_err(|e| e.to_string())?
}

// ---------- File states for "go back" (src-tauri/src/snapshot.rs) ----------

#[tauri::command]
async fn snapshot_take(
    app: AppHandle,
    host_id: String,
    dir: String,
    session_id: String,
    tag: String,
) -> Result<Option<snapshot::Taken>, String> {
    let host = config::find_host(&app, &host_id)?;
    tauri::async_runtime::spawn_blocking(move || snapshot::take(&host, &dir, &session_id, &tag))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn rewind_preview(
    app: AppHandle,
    host_id: String,
    dir: String,
    session_ids: Vec<String>,
    tag: String,
    paths: Vec<String>,
) -> Result<snapshot::Preview, String> {
    let host = config::find_host(&app, &host_id)?;
    tauri::async_runtime::spawn_blocking(move || snapshot::preview(&host, &dir, &session_ids, &tag, &paths))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn rewind_restore(
    app: AppHandle,
    host_id: String,
    dir: String,
    session_ids: Vec<String>,
    tag: String,
    paths: Vec<String>,
) -> Result<Option<snapshot::Restored>, String> {
    let host = config::find_host(&app, &host_id)?;
    tauri::async_runtime::spawn_blocking(move || snapshot::restore(&host, &dir, &session_ids, &tag, &paths))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn rewind_undo(
    app: AppHandle,
    host_id: String,
    dir: String,
    commit: String,
    paths: Vec<String>,
) -> Result<snapshot::Restored, String> {
    let host = config::find_host(&app, &host_id)?;
    tauri::async_runtime::spawn_blocking(move || snapshot::restore_commit(&host, &dir, &commit, &paths))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn session_touches(
    app: AppHandle,
    host_id: String,
    path: String,
) -> Result<Vec<sessions::MessageTouches>, String> {
    let host = config::find_host(&app, &host_id)?;
    tauri::async_runtime::spawn_blocking(move || sessions::touches(&host, &path)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn git_diff(
    app: AppHandle,
    host_id: String,
    dir: String,
    hash: String,
    path: String,
    top: bool,
) -> Result<String, String> {
    let host = config::find_host(&app, &host_id)?;
    tauri::async_runtime::spawn_blocking(move || gitlog::diff(&host, &dir, &hash, &path, top))
        .await
        .map_err(|e| e.to_string())?
}

// ---------- Voice (dictation, read aloud, text improvement) ----------

#[tauri::command]
async fn transcribe_audio(app: AppHandle, data: String, mime: String) -> Result<String, String> {
    let cfg = config::load(&app).voice.stt;
    tauri::async_runtime::spawn_blocking(move || voice::transcribe(&cfg, &data, &mime))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn improve_text(app: AppHandle, text: String, prompt: String) -> Result<String, String> {
    let cfg = config::load(&app).voice.improve;
    tauri::async_runtime::spawn_blocking(move || voice::improve(&cfg, &prompt, &text))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn speak_text(app: AppHandle, text: String) -> Result<voice::Audio, String> {
    let cfg = config::load(&app).voice.tts;
    tauri::async_runtime::spawn_blocking(move || voice::speak(&cfg, &text)).await.map_err(|e| e.to_string())?
}

// ---------- Quick launcher ----------

#[tauri::command]
fn quick_hide(app: AppHandle) {
    quick::hide_quick(&app);
}

#[tauri::command]
fn quick_reset_pos(app: AppHandle) {
    quick::reset_quick_pos(&app);
}

#[tauri::command]
fn quick_resize(app: AppHandle, height: f64) {
    quick::resize_quick(&app, height);
}

#[tauri::command]
fn show_main(app: AppHandle) {
    quick::show_main(&app);
}

#[tauri::command]
fn set_hotkey(app: AppHandle, accel: String) -> Result<(), String> {
    quick::register_hotkey(&app, &accel)
}

/// Shortcut of the quick bar and the error of its registration, if any
#[tauri::command]
fn hotkey_status() -> serde_json::Value {
    let (accel, error) = quick::hotkey_status();
    serde_json::json!({ "accel": accel, "error": error })
}

#[tauri::command]
fn set_double_tap(key: String) -> String {
    doubletap::set_key(doubletap::Binding::Bar, doubletap::TapKey::parse(&key));
    doubletap::status().to_string()
}

/// The double tap that starts a call (`ui.bar.call_tap`): validated, saved and armed – an error reaches the
/// caller instead of falling back to a default (the settings dialog shows it).
#[tauri::command]
fn set_call_tap(app: AppHandle, key: String) -> Result<String, String> {
    barcfg::set_call_tap(&app, &key)
}

/// 📌 of the bar: pinned keeps it open when it loses the focus (Esc and its shortcut still hide it)
#[tauri::command]
fn set_bar_pinned(app: AppHandle, pinned: bool) -> Result<bool, String> {
    barcfg::set_bar_pinned(&app, pinned)
}

#[tauri::command]
fn double_tap_status() -> String {
    doubletap::status().to_string()
}

#[tauri::command]
async fn capture_screen(app: AppHandle, mode: String) -> Result<Option<quick::Capture>, String> {
    tauri::async_runtime::spawn_blocking(move || quick::capture(&app, &mode)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn ocr_image(app: AppHandle, path: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || quick::ocr(&app, &path)).await.map_err(|e| e.to_string())?
}

/// Tray menu in the current language
fn tray_menu(app: &AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    use i18n::tr;
    let open = MenuItem::with_id(app, "open", tr("Open PiBar", "PiBar öffnen"), true, None::<&str>)?;
    let quick_item = MenuItem::with_id(app, "quick", "Quick-Launcher", true, None::<&str>)?;
    let stop = MenuItem::with_id(
        app,
        "screen-stop",
        tr("Stop Pi's access to screen and apps", "Zugriff von Pi auf Bildschirm und Apps beenden"),
        true,
        None::<&str>,
    )?;
    let quit = MenuItem::with_id(app, "quit", tr("Quit", "Beenden"), true, None::<&str>)?;
    Menu::with_items(app, &[&open, &quick_item, &stop, &quit])
}

fn setup_tray(app: &AppHandle) -> tauri::Result<()> {
    let menu = tray_menu(app)?;
    let mut tray = TrayIconBuilder::with_id("pibar").tooltip("PiBar").menu(&menu);
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.on_menu_event(|app, ev| match ev.id.as_ref() {
        "open" => quick::show_main(app),
        "quick" => quick::toggle_quick(app),
        // the main window switches every session off (src/main/screenControl.ts, appControl.ts)
        "screen-stop" => {
            let _ = app.emit("screen-stop", ());
        }
        "quit" => app.exit(0),
        _ => {}
    })
    .build(app)?;
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // started as helper for a child process (see disclaim.rs): becomes that program, never returns
    disclaim::run_if_requested();
    let builder = tauri::Builder::default();
    #[cfg(target_os = "macos")]
    let builder = builder.plugin(tauri_nspanel::init());
    let app = builder
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_notification::init())
        .manage(PiManager::default())
        .manage(TermManager::default())
        .setup(|app| {
            // read the user's shell environment in the background, so the first local Pi start does not wait
            std::thread::spawn(|| {
                hostexec::user_env();
            });
            let handle = app.handle().clone();
            let cfg = config::load(&handle);
            i18n::set(&cfg.ui.language);
            barpanel::setup(&handle);
            glow::setup(&handle);
            if let Err(e) = quick::register_hotkey(&handle, &cfg.ui.quick_hotkey) {
                eprintln!("{e}");
            }
            // double tap (macOS): its own keyboard thread, one binding for the bar and one for the call
            doubletap::set_pair(
                doubletap::TapKey::parse(&cfg.ui.double_tap),
                doubletap::TapKey::parse(&cfg.ui.bar.call_tap),
            );
            let h2 = handle.clone();
            doubletap::start(move |binding| {
                let h3 = h2.clone();
                let _ = h2.run_on_main_thread(move || match binding {
                    doubletap::Binding::Call => quick::call_tap(&h3),
                    doubletap::Binding::Bar => quick::toggle_quick(&h3),
                });
            });
            if let Err(e) = setup_tray(&handle) {
                eprintln!("Tray: {e}");
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            // closing the main window only hides it; app and hotkey keep running
            if let WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == quick::MAIN {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            get_config,
            save_config,
            config_load_error,
            test_host,
            list_sessions,
            delete_sessions,
            copy_session,
            session_outlines,
            search_sessions,
            read_session_file,
            save_text_file,
            list_models,
            list_agents,
            agent_prompt_file,
            project_prompt_file,
            pi_open,
            pi_session,
            session_watch,
            pi_send,
            pi_reply,
            pi_close,
            pi_stderr,
            diagnose,
            pi_close_all,
            bg_start,
            temp_install,
            subsession_install,
            screen_status,
            screen_request_access,
            screen_install,
            screen_act,
            screen_show,
            screen_restore,
            screen_glow,
            apps_status,
            apps_request_access,
            apps_install,
            apps_list,
            apps_resolve,
            apps_act,
            indicator_set,
            bg_follow,
            bg_running,
            bg_stop,
            term_open,
            term_write,
            term_resize,
            term_close,
            term_close_all,
            set_language,
            list_files,
            read_file,
            read_image,
            git_log,
            git_commit,
            git_diff,
            snapshot_take,
            rewind_preview,
            rewind_restore,
            rewind_undo,
            session_touches,
            write_file,
            upload_file,
            download_file,
            create_file,
            create_dir,
            delete_path,
            list_dirs,
            read_file_head,
            quick_hide,
            quick_reset_pos,
            quick_resize,
            show_main,
            set_hotkey,
            set_double_tap,
            set_call_tap,
            set_bar_pinned,
            hotkey_status,
            double_tap_status,
            capture_screen,
            ocr_image,
            transcribe_audio,
            improve_text,
            speak_text,
            webapp_request,
            opener::open_list_apps,
            opener::open_external
        ])
        .build(tauri::generate_context!())
        .expect("PiBar failed to start");

    app.run(|handle, event| match event {
        RunEvent::Exit => {
            handle.state::<PiManager>().close_all();
            handle.state::<TermManager>().close_all();
        }
        #[cfg(target_os = "macos")]
        RunEvent::Reopen { .. } => quick::show_main(handle),
        _ => {}
    });
}

#[cfg(test)]
mod tests {
    use super::indicator_text;

    /// The menu bar shows what runs: a call, a screen session, or both at once
    #[test]
    fn indicator_shows_call_and_screen() {
        assert_eq!(indicator_text(false, false, false, false).0, "");
        assert_eq!(indicator_text(false, false, true, false).0, "● Call");
        assert_eq!(indicator_text(true, false, false, false).0, "● Screen");
        assert_eq!(indicator_text(true, false, true, false).0, "● Call · Screen");
        assert_eq!(indicator_text(false, true, false, true), ("● Apps".into(), "PiBar – Pi darf Apps bedienen".into()));
    }

    /// The tip names every mark that is on, in the active language
    #[test]
    fn indicator_tip_names_every_mark() {
        assert_eq!(indicator_text(false, false, false, true).1, "PiBar");
        let (title, tip) = indicator_text(true, false, true, true);
        assert_eq!(title, "● Anruf · Bildschirm");
        assert!(tip.contains("ein Anruf läuft"), "{tip}");
        assert!(tip.contains("Bildschirm sehen"), "{tip}");
        let (_, tip_en) = indicator_text(false, false, true, false);
        assert_eq!(tip_en, "PiBar – a call is running");
    }
}
