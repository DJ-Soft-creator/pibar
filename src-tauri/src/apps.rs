#![cfg_attr(not(target_os = "macos"), allow(dead_code))]
//! Operate single apps in the background for Pi (macOS only). The Pi extension pibar-apps (extensions/pibar-apps.ts)
//! asks PiBar; the UI (src/main/appControl.ts) lets the user allow each app for a time or for the session and then
//! calls `act` here. An app is addressed directly: its window is captured alone (also when covered) and its buttons,
//! fields and menus are operated through the accessibility interface, so mouse, keyboard and the app in front stay the
//! user's. The macOS part is in apps/ (mac.rs, ax.rs, act.rs); checks and texts here are platform independent and tested.

use crate::config::HostCfg;
use crate::hostexec;
use crate::i18n::tr;
use serde::{Deserialize, Serialize};

#[cfg(target_os = "macos")]
mod act;
#[cfg(target_os = "macos")]
mod ax;
#[cfg(target_os = "macos")]
mod mac;

/// Source of the extension, written to the host unchanged.
pub const EXTENSION: &str = include_str!("../extensions/pibar-apps.ts");

/// Longest text one "type" action may enter
const MAX_TEXT: usize = 5000;

/// Apps Pi never gets, whatever the user allows: password stores, terminals and script runners (they would lead past
/// Pi's own limits), system settings (they hold the permissions) and PiBar itself. Start of the bundle id, lower case.
const BLOCKED: &[&str] = &[
    "app.pibar.",
    "ch.protonmail.pass",
    "co.zeit.hyper",
    "com.1password.",
    "com.agilebits.",
    "com.apple.automator",
    "com.apple.keychainaccess",
    "com.apple.loginwindow",
    "com.apple.passwords",
    "com.apple.scripteditor",
    "com.apple.securityagent",
    "com.apple.shortcuts",
    "com.apple.systempreferences",
    "com.apple.terminal",
    "com.bitwarden.",
    "com.dashlane.",
    "com.github.wez.wezterm",
    "com.googlecode.iterm2",
    "com.hicknhacksoftware.macpass",
    "com.lastpass.",
    "com.markmcguill.strongbox",
    "com.mitchellh.ghostty",
    "dev.warp.",
    "in.sinew.enpass",
    "me.proton.pass",
    "net.kovidgoyal.kitty",
    "org.alacritty",
    "org.keepassxc.",
];

/// An app without a bundle id cannot be told apart from others, so it counts as blocked too
pub fn blocked(bundle: &str) -> bool {
    let b = bundle.trim().to_lowercase();
    b.is_empty() || BLOCKED.iter().any(|p| b.starts_with(p))
}

/// Shell script that writes the extension (its content arrives on stdin) into Pi's extensions folder.
pub fn install_script() -> String {
    "mkdir -p \"$HOME/.pi/agent/extensions\" && cat > \"$HOME/.pi/agent/extensions/pibar-apps.ts\"".into()
}

/// Install (or update) the extension on the host. Pi picks it up on the next start of a session.
pub fn install(h: &HostCfg) -> Result<(), String> {
    hostexec::run_shell(h, &install_script(), Some(EXTENSION.as_bytes())).map(|_| ())
}

/// Environment for a Pi start: the extension registers its tools only with PIBAR_APPS
pub fn env_prefix(on: bool) -> &'static str {
    if on {
        "export PIBAR_APPS=1; "
    } else {
        ""
    }
}

/// One request the user allowed (src/shared/appControl.ts AppRequest, `bundle` resolved by [`resolve`])
#[derive(Deserialize, Debug, Default, Clone)]
#[serde(rename_all = "camelCase", default)]
pub struct Action {
    /// "look", "click", "type", "key", "scroll" or "menu"
    pub action: String,
    pub bundle: String,
    /// Window number from an earlier answer; without it the app's current window
    pub window: Option<u32>,
    /// Element number of the latest answer (click, type, scroll)
    pub element: Option<usize>,
    /// Or a point in pixels of the latest screenshot (click)
    pub x: Option<f64>,
    pub y: Option<f64>,
    pub double: bool,
    pub text: String,
    /// type: replace the whole text of the field instead of inserting at the cursor
    pub replace: bool,
    pub keys: String,
    pub direction: String,
    /// scroll: how many window heights
    pub pages: f64,
    /// menu: titles from the menu bar down, e.g. ["File", "New"]
    pub path: Vec<String>,
    /// menu: list the entries under `path` instead of choosing it
    pub list: bool,
}

/// A running or installed app
#[derive(Serialize, Debug, Clone, PartialEq)]
pub struct AppInfo {
    pub name: String,
    pub bundle: String,
    pub running: bool,
    pub blocked: bool,
}

#[derive(Serialize, Debug, Clone, PartialEq)]
pub struct WindowInfo {
    pub id: u32,
    pub title: String,
}

/// What Pi gets back: the window's screenshot, what can be operated in it, and what was just done
#[derive(Serialize, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct View {
    pub image: Option<String>,
    pub mime_type: String,
    pub width: u32,
    pub height: u32,
    pub window: u32,
    pub title: String,
    pub windows: Vec<WindowInfo>,
    /// One line per element: `[3] Button "Save" (120,44)`
    pub elements: Vec<String>,
    /// Name of the element that was operated, for the caption in the chat
    pub target: String,
    /// Where in the screenshot it happened
    pub mark: Option<(f64, f64)>,
    /// For the model: what to watch out for (in English)
    pub note: String,
}

/// What this Mac allows PiBar: screenshots (Screen Recording) and operating apps (Accessibility)
#[derive(Serialize, Debug)]
pub struct Status {
    pub supported: bool,
    pub capture: bool,
    pub control: bool,
}

/// Check a request before anything happens
pub fn validate(a: &Action) -> Result<(), String> {
    if blocked(&a.bundle) {
        return Err(tr("PiBar never lets Pi operate this app", "Diese App gibt PiBar nie für Pi frei"));
    }
    match a.action.as_str() {
        "look" => Ok(()),
        "click" => {
            if a.element.is_some() || (a.x.is_some() && a.y.is_some()) {
                Ok(())
            } else {
                Err(tr("Click without an element or a point", "Klick ohne Element oder Punkt"))
            }
        }
        "type" => {
            if a.text.is_empty() && !a.replace {
                Err(tr("Nothing to type", "Nichts zu tippen"))
            } else if a.text.chars().count() > MAX_TEXT {
                Err(tr(
                    format!("Text longer than {MAX_TEXT} characters"),
                    format!("Text länger als {MAX_TEXT} Zeichen"),
                ))
            } else {
                Ok(())
            }
        }
        "key" => crate::screen::parse_keys(&a.keys).map(|_| ()),
        "scroll" => match a.direction.as_str() {
            "up" | "down" | "left" | "right" => Ok(()),
            _ => Err(tr("Unknown scroll direction", "Unbekannte Scrollrichtung")),
        },
        "menu" => {
            if a.list || !a.path.is_empty() {
                Ok(())
            } else {
                Err(tr("Menu entry missing", "Menüpunkt fehlt"))
            }
        }
        _ => Err(tr("Unknown action", "Unbekannte Aktion")),
    }
}

/// Text of an app on one line and at most `max` characters
pub fn one_line(s: &str, max: usize) -> String {
    let flat = s.split_whitespace().collect::<Vec<_>>().join(" ");
    if flat.chars().count() <= max {
        return flat;
    }
    let cut: String = flat.chars().take(max).collect();
    format!("{cut}…")
}

/// Menu titles compare without case and without the "…" at the end
pub fn same_title(a: &str, b: &str) -> bool {
    let norm = |s: &str| s.trim().trim_end_matches('…').trim_end_matches("...").trim().to_lowercase();
    norm(a) == norm(b)
}

/// "AXPopUpButton" → "PopUpButton"
pub fn role_name(role: &str) -> &str {
    role.strip_prefix("AX").unwrap_or(role)
}

/// A rectangle in screen points
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct Rect {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

impl Rect {
    pub fn center(&self) -> (f64, f64) {
        (self.x + self.w / 2.0, self.y + self.h / 2.0)
    }
    pub fn has(&self, x: f64, y: f64) -> bool {
        x >= self.x && y >= self.y && x <= self.x + self.w && y <= self.y + self.h
    }
    pub fn meets(&self, o: &Rect) -> bool {
        self.x < o.x + o.w && o.x < self.x + self.w && self.y < o.y + o.h && o.y < self.y + self.h
    }
}

/// Point on the screen → pixel of the window's screenshot; None = outside the window
pub fn to_image(p: (f64, f64), win: &Rect, img: (u32, u32)) -> Option<(f64, f64)> {
    if win.w <= 0.0 || win.h <= 0.0 || !win.has(p.0, p.1) {
        return None;
    }
    let x = (p.0 - win.x) * f64::from(img.0) / win.w;
    let y = (p.1 - win.y) * f64::from(img.1) / win.h;
    Some((x.round(), y.round()))
}

/// The screenshot has the shape of the window; otherwise (a dialog reaching beyond it) its pixels do not match
pub fn same_shape(win: &Rect, img: (u32, u32)) -> bool {
    if win.w <= 0.0 || win.h <= 0.0 || img.0 == 0 || img.1 == 0 {
        return false;
    }
    let ratio = (f64::from(img.0) / f64::from(img.1)) / (win.w / win.h);
    (0.97..=1.03).contains(&ratio)
}

/// New position (0–1) of a scroll bar after `pages` window heights
pub fn scroll_to(now: f64, pages: f64, visible: f64, content: f64) -> Option<f64> {
    let hidden = content - visible;
    if hidden <= 1.0 || visible <= 0.0 {
        return None;
    }
    Some((now + pages * visible * 0.9 / hidden).clamp(0.0, 1.0))
}

/// The app Pi named: bundle id or name of a running app, else an installed one
pub fn find<'a>(apps: &'a [AppInfo], name: &str) -> Option<&'a AppInfo> {
    let want = name.trim().trim_end_matches(".app").to_lowercase();
    apps.iter()
        .find(|a| a.bundle.to_lowercase() == want)
        .or_else(|| apps.iter().find(|a| a.name.to_lowercase() == want))
}

#[cfg(not(target_os = "macos"))]
fn only_mac<T>() -> Result<T, String> {
    Err(tr("Operating apps only works on the Mac.", "Apps bedienen geht nur auf dem Mac."))
}

pub fn status() -> Status {
    #[cfg(target_os = "macos")]
    {
        Status { supported: true, capture: crate::screen::status().capture, control: ax::trusted(false) }
    }
    #[cfg(not(target_os = "macos"))]
    {
        Status { supported: false, capture: false, control: false }
    }
}

/// Ask macOS for Accessibility; macOS shows its own prompt
pub fn request_access() {
    #[cfg(target_os = "macos")]
    ax::trusted(true);
}

/// Running apps with windows of their own, by name
pub fn list() -> Vec<AppInfo> {
    #[cfg(target_os = "macos")]
    {
        let mut apps = mac::running();
        apps.sort_by_key(|a| a.name.to_lowercase());
        apps
    }
    #[cfg(not(target_os = "macos"))]
    {
        vec![]
    }
}

/// Which app does Pi mean? Running apps first, then the application folders
pub fn resolve(name: &str) -> Result<AppInfo, String> {
    #[cfg(target_os = "macos")]
    {
        let apps = list();
        if let Some(a) = find(&apps, name) {
            return Ok(a.clone());
        }
        mac::installed(name).ok_or_else(|| {
            tr(format!("No app named \"{name}\" found"), format!("Keine App mit dem Namen „{name}“ gefunden"))
        })
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = name;
        only_mac()
    }
}

/// Carry out an allowed request without bringing the app to the front; an app that is not running is started in the
/// background first
pub fn act(a: &Action) -> Result<View, String> {
    validate(a)?;
    #[cfg(target_os = "macos")]
    {
        if !crate::screen::status().capture {
            return Err(tr(
                "PiBar may not record the screen: allow it under System Settings → Privacy & Security → Screen Recording, then restart PiBar.",
                "PiBar darf den Bildschirm nicht aufnehmen: unter Systemeinstellungen → Datenschutz & Sicherheit → Bildschirmaufnahme erlauben, dann PiBar neu starten.",
            ));
        }
        if !ax::trusted(false) {
            return Err(tr(
                "PiBar may not control the Mac: allow it under System Settings → Privacy & Security → Accessibility.",
                "PiBar darf den Mac nicht steuern: unter Systemeinstellungen → Datenschutz & Sicherheit → Bedienungshilfen erlauben.",
            ));
        }
        mac::act(a)
    }
    #[cfg(not(target_os = "macos"))]
    only_mac()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn app(name: &str, bundle: &str) -> AppInfo {
        AppInfo { name: name.into(), bundle: bundle.into(), running: true, blocked: blocked(bundle) }
    }

    #[test]
    fn password_stores_terminals_and_pibar_stay_blocked() {
        for b in [
            "",
            "app.pibar.desktop",
            "com.apple.Terminal",
            "com.apple.Passwords",
            "org.keepassxc.keepassxc",
            "com.1password.1password",
            "com.googlecode.iterm2",
            "com.apple.systempreferences",
            "com.apple.ScriptEditor2",
        ] {
            assert!(blocked(b), "{b}");
        }
        for b in ["com.apple.Notes", "com.apple.finder", "com.apple.Safari"] {
            assert!(!blocked(b), "{b}");
        }
    }

    #[test]
    fn validates_requests() {
        let a = |action: &str| Action { action: action.into(), bundle: "com.apple.Notes".into(), ..Default::default() };
        assert!(validate(&a("look")).is_ok());
        assert!(validate(&Action { bundle: "com.apple.Terminal".into(), ..a("look") }).is_err());
        assert!(validate(&a("click")).is_err());
        assert!(validate(&Action { element: Some(3), ..a("click") }).is_ok());
        assert!(validate(&Action { x: Some(1.0), ..a("click") }).is_err());
        assert!(validate(&Action { x: Some(1.0), y: Some(2.0), ..a("click") }).is_ok());
        assert!(validate(&a("type")).is_err());
        assert!(validate(&Action { replace: true, ..a("type") }).is_ok()); // empties the field
        assert!(validate(&Action { text: "x".repeat(MAX_TEXT + 1), ..a("type") }).is_err());
        assert!(validate(&Action { keys: "cmd+n".into(), ..a("key") }).is_ok());
        assert!(validate(&Action { direction: "sideways".into(), ..a("scroll") }).is_err());
        assert!(validate(&a("menu")).is_err());
        assert!(validate(&Action { list: true, ..a("menu") }).is_ok());
        assert!(validate(&a("rm")).is_err());
    }

    #[test]
    fn finds_apps_by_name_or_bundle_id() {
        let apps = [app("Notizen", "com.apple.Notes"), app("Finder", "com.apple.finder")];
        assert_eq!(find(&apps, " notizen ").unwrap().bundle, "com.apple.Notes");
        assert_eq!(find(&apps, "com.apple.notes").unwrap().name, "Notizen");
        assert_eq!(find(&apps, "Finder.app").unwrap().name, "Finder");
        assert!(find(&apps, "Find").is_none());
    }

    #[test]
    fn maps_points_into_the_window_screenshot() {
        let win = Rect { x: 100.0, y: 50.0, w: 800.0, h: 600.0 };
        assert_eq!(to_image((500.0, 350.0), &win, (1200, 900)), Some((600.0, 450.0)));
        assert_eq!(to_image((99.0, 350.0), &win, (1200, 900)), None);
        assert!(same_shape(&win, (1200, 900)));
        assert!(!same_shape(&win, (1200, 1200)));
        assert!(!same_shape(&Rect::default(), (1200, 900)));
    }

    #[test]
    fn scrolls_by_window_heights() {
        let v = scroll_to(0.0, 1.0, 500.0, 1400.0).unwrap();
        assert!((v - 0.5).abs() < 1e-9);
        assert_eq!(scroll_to(0.9, 5.0, 500.0, 1400.0), Some(1.0));
        assert_eq!(scroll_to(0.1, -5.0, 500.0, 1400.0), Some(0.0));
        assert_eq!(scroll_to(0.0, 1.0, 500.0, 500.0), None);
    }

    #[test]
    fn texts_of_an_app_stay_on_one_line() {
        assert_eq!(one_line(" a\n b\tc ", 10), "a b c");
        assert_eq!(one_line("äöüß", 2), "äö…");
        assert!(same_title("Export as PDF…", "export as pdf..."));
        assert!(!same_title("New", "New Folder"));
        assert_eq!(role_name("AXButton"), "Button");
    }

    #[test]
    fn extension_has_its_tools_only_with_the_environment() {
        assert_eq!(env_prefix(false), "");
        assert_eq!(env_prefix(true), "export PIBAR_APPS=1; ");
        assert!(install_script().contains("cat > \"$HOME/.pi/agent/extensions/pibar-apps.ts\""));
        assert!(EXTENSION.contains("process.env.PIBAR_APPS"));
        for tool in ["app_list", "app_look", "app_click", "app_type", "app_key", "app_scroll", "app_menu"] {
            assert!(EXTENSION.contains(&format!("\"{tool}\"")), "{tool}");
        }
    }
}
