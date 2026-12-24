//! macOS part of apps.rs: the running apps, a window's screenshot and elements, and one action at a time. An app is
//! addressed directly and never comes to the front; apps/ax.rs is the interface, apps/act.rs the actions.

use super::act::{click, key, menu, menu_titles, scroll, type_text};
use super::ax::Ax;
use super::{blocked, one_line, role_name, same_shape, to_image, Action, AppInfo, Rect, View, WindowInfo};
use crate::i18n::tr;
use core_foundation::base::TCFType;
use core_foundation::boolean::CFBoolean;
use objc2_app_kit::{NSApplicationActivationPolicy, NSRunningApplication, NSWorkspace};
use objc2_foundation::NSString;
use std::collections::HashMap;
use std::path::PathBuf;
use std::process::Command;
use std::sync::{Mutex, MutexGuard, OnceLock};
use std::thread::sleep;
use std::time::{Duration, Instant};

/// Limits of one walk through a window: elements visited, depth, time, lines for Pi
const MAX_NODES: usize = 5000;
const MAX_DEPTH: usize = 60;
const MAX_WALK: Duration = Duration::from_millis(3000);
const MAX_LINES: usize = 200;
const MAX_STATIC: usize = 80;
/// Time an app gets to react before the new screenshot
const SETTLE: Duration = Duration::from_millis(600);

/// Roles worth a line for Pi, besides plain text
const ROLES: &[&str] = &[
    "AXButton",
    "AXCheckBox",
    "AXComboBox",
    "AXDisclosureTriangle",
    "AXIncrementor",
    "AXLink",
    "AXMenuButton",
    "AXPopUpButton",
    "AXRadioButton",
    "AXSlider",
    "AXTextArea",
    "AXTextField",
];
pub const TEXT_ROLES: &[&str] = &["AXTextField", "AXTextArea", "AXComboBox"];

/// An element Pi was told about
#[derive(Clone)]
pub struct Elem {
    pub ax: Ax,
    pub role: String,
    pub label: String,
    pub frame: Rect,
}

/// What Pi saw last of an app: numbers and pixels of its next request refer to it
pub struct Seen {
    pub window: Ax,
    pub img: (u32, u32),
    pub elems: Vec<Elem>,
    pub areas: Vec<Elem>,
}

/// By process id. The lock is also held while acting: one action at a time.
fn seen() -> MutexGuard<'static, HashMap<i32, Seen>> {
    static SEEN: OnceLock<Mutex<HashMap<i32, Seen>>> = OnceLock::new();
    SEEN.get_or_init(Default::default).lock().unwrap_or_else(|e| e.into_inner())
}

// ---------- Apps ----------

/// Apps with a Dock icon, without PiBar
pub fn running() -> Vec<AppInfo> {
    let own = std::process::id() as i32;
    NSWorkspace::sharedWorkspace()
        .runningApplications()
        .iter()
        .filter(|a| a.activationPolicy() == NSApplicationActivationPolicy::Regular && a.processIdentifier() != own)
        .filter_map(|a| {
            let bundle = a.bundleIdentifier()?.to_string();
            let name = a.localizedName()?.to_string();
            Some(AppInfo { name, blocked: blocked(&bundle), bundle, running: true })
        })
        .collect()
}

fn pid_of(bundle: &str) -> Option<i32> {
    NSRunningApplication::runningApplicationsWithBundleIdentifier(&NSString::from_str(bundle))
        .iter()
        .map(|a| a.processIdentifier())
        .find(|p| *p > 0)
}

/// An app of the application folders by its file name or bundle id
pub fn installed(name: &str) -> Option<AppInfo> {
    let want = name.trim().trim_end_matches(".app").to_lowercase();
    let mut dirs: Vec<PathBuf> =
        ["/Applications", "/Applications/Utilities", "/System/Applications", "/System/Applications/Utilities"]
            .iter()
            .map(PathBuf::from)
            .collect();
    dirs.push("/System/Library/CoreServices".into());
    if let Ok(home) = std::env::var("HOME") {
        dirs.push(PathBuf::from(home).join("Applications"));
    }
    let by_id = want.matches('.').count() >= 2;
    for entry in dirs.iter().filter_map(|d| std::fs::read_dir(d).ok()).flatten().flatten() {
        let file = entry.file_name().to_string_lossy().to_string();
        let Some(app) = file.strip_suffix(".app") else { continue };
        if !by_id && app.to_lowercase() != want {
            continue;
        }
        let plist = entry.path().join("Contents/Info.plist");
        let out = Command::new("/usr/bin/plutil")
            .args(["-extract", "CFBundleIdentifier", "raw", "-o", "-"])
            .arg(plist)
            .output()
            .ok()?;
        let bundle = String::from_utf8_lossy(&out.stdout).trim().to_string();
        if !out.status.success() || bundle.is_empty() || (by_id && bundle.to_lowercase() != want) {
            continue;
        }
        return Some(AppInfo { name: app.to_string(), blocked: blocked(&bundle), bundle, running: false });
    }
    None
}

/// Process id of the app; started in the background (`open -g`) if it is not running
fn start(bundle: &str) -> Result<i32, String> {
    if let Some(pid) = pid_of(bundle) {
        return Ok(pid);
    }
    let failed = || tr("The app could not be started", "Die App konnte nicht gestartet werden");
    let ok = Command::new("/usr/bin/open").args(["-g", "-b", bundle]).status().map_err(|_| failed())?;
    if !ok.success() {
        return Err(failed());
    }
    for _ in 0..50 {
        sleep(Duration::from_millis(200));
        if let Some(pid) = pid_of(bundle) {
            sleep(Duration::from_millis(1500)); // until its first window is there
            return Ok(pid);
        }
    }
    Err(failed())
}

// ---------- Looking ----------

fn windows(app: &Ax) -> Vec<(u32, Ax)> {
    app.elements("AXWindows").into_iter().filter_map(|w| Some((w.window_id()?, w))).collect()
}

/// The window Pi asked for, else the one the app itself considers current
pub fn pick_window(app: &Ax, wanted: Option<u32>) -> Result<Option<(u32, Ax)>, String> {
    let all = windows(app);
    if let Some(id) = wanted {
        return all
            .into_iter()
            .find(|(i, _)| *i == id)
            .map(Some)
            .ok_or_else(|| tr(format!("Window {id} is gone"), format!("Fenster {id} gibt es nicht mehr")));
    }
    for name in ["AXFocusedWindow", "AXMainWindow"] {
        if let Some(w) = app.element(name) {
            if let Some(id) = w.window_id() {
                return Ok(Some((id, w)));
            }
        }
    }
    let open = all.iter().position(|(_, w)| w.flag("AXMinimized") != Some(true)).unwrap_or(0);
    Ok(all.into_iter().nth(open))
}

/// Children worth visiting: of long lists only what is visible
fn children(el: &Ax, role: &str) -> Vec<Ax> {
    let visible = match role {
        "AXTable" | "AXOutline" => el.elements("AXVisibleRows"),
        "AXList" => el.elements("AXVisibleChildren"),
        _ => vec![],
    };
    if visible.is_empty() {
        el.elements("AXChildren")
    } else {
        visible
    }
}

/// Elements of a window Pi can use, in reading order of the app, and its scroll areas
fn walk(window: &Ax, frame: &Rect) -> (Vec<Elem>, Vec<Elem>, bool) {
    let (mut elems, mut areas) = (vec![], vec![]);
    let (mut nodes, mut texts) = (0, 0);
    let end = Instant::now() + MAX_WALK;
    let mut stack = vec![(window.clone(), 0usize)];
    while let Some((el, depth)) = stack.pop() {
        nodes += 1;
        if nodes > MAX_NODES || elems.len() >= MAX_LINES || Instant::now() > end {
            return (elems, areas, true);
        }
        let role = el.role();
        let rect = el.frame().unwrap_or_default();
        // scrolled out of sight; groups without a size of their own are still searched
        let sized = rect.w > 0.0 && rect.h > 0.0;
        if depth > 0 && sized && !rect.meets(frame) {
            continue;
        }
        let text = role == "AXStaticText";
        if sized && (ROLES.contains(&role.as_str()) || (text && texts < MAX_STATIC)) {
            let label = el.label(el.secure());
            if !text || !label.is_empty() {
                texts += usize::from(text);
                elems.push(Elem { ax: el.clone(), role: role.clone(), label, frame: rect });
            }
        }
        if role == "AXScrollArea" && sized {
            areas.push(Elem { ax: el.clone(), role: role.clone(), label: String::new(), frame: rect });
        }
        // nothing to operate inside these; menus of the window belong to app_menu
        if depth < MAX_DEPTH && !text && !matches!(role.as_str(), "AXButton" | "AXMenu" | "AXScrollBar") {
            stack.extend(children(&el, &role).into_iter().rev().map(|c| (c, depth + 1)));
        }
    }
    (elems, areas, false)
}

/// One line for Pi: number, kind, name, state and place
fn line(n: usize, e: &Elem, win: &Rect, img: (u32, u32)) -> String {
    let mut s = format!("[{n}] {}", role_name(&e.role));
    if !e.label.is_empty() {
        s.push_str(&format!(" \"{}\"", e.label.replace('"', "'")));
    }
    if e.ax.secure() {
        s.push_str(" (password field)");
    } else if TEXT_ROLES.contains(&e.role.as_str()) {
        let value = one_line(&e.ax.text("AXValue"), 200);
        if value != e.label {
            s.push_str(&format!(" text=\"{}\"", value.replace('"', "'")));
        }
    }
    if matches!(e.role.as_str(), "AXCheckBox" | "AXRadioButton") {
        s.push_str(if e.ax.number("AXValue").unwrap_or(0.0) > 0.0 { " (on)" } else { " (off)" });
    }
    if e.role != "AXStaticText" && e.ax.flag("AXEnabled") == Some(false) {
        s.push_str(" (disabled)");
    }
    if let Some((x, y)) = to_image(e.frame.center(), win, img) {
        s.push_str(&format!(" ({x},{y})"));
    }
    s
}

/// Screenshot and elements of the app's window; remembered for the numbers of the next request
fn look(app: &Ax, pid: i32, wanted: Option<u32>, seen: &mut HashMap<i32, Seen>) -> Result<View, String> {
    // Electron apps build their accessibility tree only on request; others do not know this attribute
    if app.set("AXManualAccessibility", &CFBoolean::true_value().as_CFType()) && !seen.contains_key(&pid) {
        sleep(Duration::from_millis(800));
    }
    let list: Vec<WindowInfo> =
        windows(app).iter().map(|(id, w)| WindowInfo { id: *id, title: one_line(&w.text("AXTitle"), 80) }).collect();
    let Some((id, window)) = pick_window(app, wanted)? else {
        seen.remove(&pid);
        return Ok(View {
            note:
                "The app has no window on the current desktop. Open one with app_menu, e.g. [\"File\", \"New Window\"]."
                    .into(),
            ..Default::default()
        });
    };
    let frame = window.frame().ok_or_else(|| tr("The window has no size", "Das Fenster hat keine Größe"))?;
    let shot = crate::screen::shoot(&["-o", "-l", &id.to_string()]).map_err(|e| {
        if window.flag("AXMinimized") == Some(true) {
            tr("The window is minimised in the Dock", "Das Fenster liegt minimiert im Dock")
        } else {
            e
        }
    })?;
    let img = (shot.width, shot.height);
    let (elems, areas, cut) = walk(&window, &frame);
    let mut notes = vec![];
    if cut {
        notes.push("The window has more elements than listed here.");
    }
    if !same_shape(&frame, img) {
        notes.push("The picture shows more than the window itself: use element numbers, not coordinates.");
    }
    let view = View {
        image: Some(shot.data),
        mime_type: shot.mime_type,
        width: img.0,
        height: img.1,
        window: id,
        title: one_line(&window.text("AXTitle"), 120),
        windows: list,
        elements: elems.iter().enumerate().map(|(i, e)| line(i + 1, e, &frame, img)).collect(),
        note: notes.join(" "),
        ..Default::default()
    };
    seen.insert(pid, Seen { window, img, elems, areas });
    Ok(view)
}

// ---------- Acting ----------

pub fn act(a: &Action) -> Result<View, String> {
    // also serialises the actions of several sessions
    let mut seen = seen();
    let pid = start(&a.bundle)?;
    let app = Ax::app(pid);
    if a.action == "menu" && a.list {
        let titles = menu_titles(&app, &a.path)?;
        return Ok(View { elements: titles, ..Default::default() });
    }
    let done = match a.action.as_str() {
        "look" => return look(&app, pid, a.window, &mut seen),
        "click" => click(a, pid, seen.get(&pid))?,
        "type" => type_text(a, &app, pid, seen.get(&pid))?,
        "key" => key(a, &app, pid)?,
        "scroll" => scroll(a, pid, seen.get(&pid))?,
        "menu" => menu(&app, &a.path)?,
        _ => return Err(tr("Unknown action", "Unbekannte Aktion")),
    };
    sleep(SETTLE);
    let mut view = look(&app, pid, a.window, &mut seen).or_else(|e| {
        // the window Pi worked in is gone (closed by the click): show what the app has now
        a.window.map_or(Err(e), |_| look(&app, pid, None, &mut seen))
    })?;
    view.target = done.target;
    if let (Some(at), Some(s)) = (done.at, seen.get(&pid)) {
        view.mark = s.window.frame().and_then(|f| to_image(at, &f, s.img));
    }
    view.note = [done.note, view.note].into_iter().filter(|n| !n.is_empty()).collect::<Vec<_>>().join(" ");
    Ok(view)
}
