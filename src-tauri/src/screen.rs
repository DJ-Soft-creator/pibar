#![cfg_attr(not(target_os = "macos"), allow(dead_code))]
//! Screen sharing and control for Pi (macOS only). The Pi extension pibar-screen (extensions/pibar-screen.ts) asks
//! PiBar for a screenshot or an input action; the UI (src/main/screenControl.ts) shows every request to the user and
//! only after the approval calls `act` here: hide PiBar, perform the action (click, type, key, scroll), take a
//! screenshot of the main display and hand it back for Pi. Key combos, coordinate mapping and the size output of
//! `sips` are parsed by platform independent, tested helpers.

use crate::config::HostCfg;
use crate::hostexec;
use crate::i18n::tr;
use serde::{Deserialize, Serialize};
use std::sync::Mutex;
use tauri::AppHandle;

/// Source of the extension, written to the host unchanged.
pub const EXTENSION: &str = include_str!("../extensions/pibar-screen.ts");

/// Long edge of the screenshot sent to Pi: models locate things best at about this size, and it keeps tokens low
const MAX_EDGE: u32 = 1280;
/// Longest text one approved "type" action may enter
const MAX_TEXT: usize = 2000;

/// Shell script that writes the extension (its content arrives on stdin) into Pi's extensions folder.
pub fn install_script() -> String {
    "mkdir -p \"$HOME/.pi/agent/extensions\" && cat > \"$HOME/.pi/agent/extensions/pibar-screen.ts\"".into()
}

/// Install (or update) the extension on the host. Pi picks it up on the next start of a session.
pub fn install(h: &HostCfg) -> Result<(), String> {
    hostexec::run_shell(h, &install_script(), Some(EXTENSION.as_bytes())).map(|_| ())
}

/// Environment for a Pi start: PIBAR_SCREEN tells the extension which tools to register (none without it)
pub fn env_prefix(mode: Option<&str>) -> &'static str {
    match mode {
        Some("share") => "export PIBAR_SCREEN=share; ",
        Some("control") => "export PIBAR_SCREEN=control; ",
        _ => "",
    }
}

/// One request of the extension the user approved (src/shared/screenMode.ts ScreenAction)
#[derive(Deserialize, Debug, Default, Clone)]
#[serde(rename_all = "camelCase", default)]
pub struct Action {
    /// "view", "click", "type", "key" or "scroll"
    pub action: String,
    /// Point in pixels of the screenshot Pi saw (click, scroll)
    pub x: f64,
    pub y: f64,
    /// "left" or "right"
    pub button: String,
    pub double: bool,
    pub text: String,
    /// Key or shortcut, e.g. "cmd+shift+t"
    pub keys: String,
    /// "up", "down", "left", "right"
    pub direction: String,
    /// Lines to scroll
    pub amount: i32,
    /// Size of the screenshot the coordinates refer to
    pub img_w: f64,
    pub img_h: f64,
    /// view: let the user drag a region instead of the whole screen
    pub region: bool,
}

/// A screenshot for Pi: JPEG as base64 and its size in pixels
#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Shot {
    pub data: String,
    pub mime_type: String,
    pub width: u32,
    pub height: u32,
}

/// What this Mac allows PiBar: screenshots (Screen Recording) and input events (Accessibility)
#[derive(Serialize, Debug)]
pub struct Status {
    pub supported: bool,
    pub capture: bool,
    pub control: bool,
}

/// Point of the screenshot Pi saw → point of the screen (macOS points, top left of the main display)
pub fn map_point(x: f64, y: f64, img_w: f64, img_h: f64, scr_w: f64, scr_h: f64) -> Result<(f64, f64), String> {
    if !(img_w > 0.0 && img_h > 0.0 && scr_w > 0.0 && scr_h > 0.0) {
        return Err(tr("No screenshot to refer to", "Kein Screenshot als Bezug"));
    }
    if !x.is_finite() || !y.is_finite() || x < 0.0 || y < 0.0 || x > img_w || y > img_h {
        return Err(tr(
            format!("Point ({x}, {y}) lies outside the screenshot ({img_w}×{img_h})"),
            format!("Punkt ({x}, {y}) liegt außerhalb des Screenshots ({img_w}×{img_h})"),
        ));
    }
    Ok((x * scr_w / img_w, y * scr_h / img_h))
}

pub const FLAG_SHIFT: u64 = 0x0002_0000;
pub const FLAG_CONTROL: u64 = 0x0004_0000;
pub const FLAG_OPTION: u64 = 0x0008_0000;
pub const FLAG_COMMAND: u64 = 0x0010_0000;

/// macOS virtual key code of a key name (US layout positions)
fn key_code(name: &str) -> Option<u16> {
    let code = match name {
        "enter" | "return" => 36,
        "tab" => 48,
        "space" => 49,
        "backspace" | "delete" => 51,
        "forwarddelete" | "del" => 117,
        "escape" | "esc" => 53,
        "left" => 123,
        "right" => 124,
        "down" => 125,
        "up" => 126,
        "home" => 115,
        "end" => 119,
        "pageup" => 116,
        "pagedown" => 121,
        "f1" => 122,
        "f2" => 120,
        "f3" => 99,
        "f4" => 118,
        "f5" => 96,
        "f6" => 97,
        "f7" => 98,
        "f8" => 100,
        "f9" => 101,
        "f10" => 109,
        "f11" => 103,
        "f12" => 111,
        "a" => 0,
        "s" => 1,
        "d" => 2,
        "f" => 3,
        "h" => 4,
        "g" => 5,
        "z" => 6,
        "x" => 7,
        "c" => 8,
        "v" => 9,
        "b" => 11,
        "q" => 12,
        "w" => 13,
        "e" => 14,
        "r" => 15,
        "y" => 16,
        "t" => 17,
        "1" => 18,
        "2" => 19,
        "3" => 20,
        "4" => 21,
        "6" => 22,
        "5" => 23,
        "=" => 24,
        "9" => 25,
        "7" => 26,
        "-" => 27,
        "8" => 28,
        "0" => 29,
        "]" => 30,
        "o" => 31,
        "u" => 32,
        "[" => 33,
        "i" => 34,
        "p" => 35,
        "l" => 37,
        "j" => 38,
        "'" => 39,
        "k" => 40,
        ";" => 41,
        "\\" => 42,
        "," => 43,
        "/" => 44,
        "n" => 45,
        "m" => 46,
        "." => 47,
        "`" => 50,
        _ => return None,
    };
    Some(code)
}

/// "cmd+shift+t", "Enter", "ctrl+c" → (key code, modifier flags); exactly one key, any number of modifiers
pub fn parse_keys(s: &str) -> Result<(u16, u64), String> {
    let bad = || tr(format!("Unknown key or shortcut: {s}"), format!("Unbekannte Taste oder Kombination: {s}"));
    let lower = s.trim().to_lowercase();
    if lower.is_empty() || lower.len() > 40 {
        return Err(bad());
    }
    // "+" itself is not a key name here; "cmd++" would be ambiguous
    let parts: Vec<&str> = lower.split('+').map(str::trim).collect();
    let (key, mods) = parts.split_last().ok_or_else(bad)?;
    let mut flags = 0u64;
    for m in mods {
        flags |= match *m {
            "cmd" | "command" | "meta" | "super" | "⌘" => FLAG_COMMAND,
            "shift" | "⇧" => FLAG_SHIFT,
            "ctrl" | "control" | "⌃" => FLAG_CONTROL,
            "alt" | "option" | "opt" | "⌥" => FLAG_OPTION,
            _ => return Err(bad()),
        };
    }
    let code = key_code(key).ok_or_else(bad)?;
    Ok((code, flags))
}

/// Width and height from `sips -g pixelWidth -g pixelHeight <file>`
pub fn parse_sips_size(out: &str) -> Option<(u32, u32)> {
    let get = |name: &str| {
        out.lines().find_map(|l| {
            l.trim().strip_prefix(name).and_then(|r| r.trim_start_matches(':').trim().parse::<u32>().ok())
        })
    };
    Some((get("pixelWidth")?, get("pixelHeight")?))
}

/// Check an approved request before anything happens
pub fn validate(a: &Action) -> Result<(), String> {
    match a.action.as_str() {
        "view" => Ok(()),
        "click" => {
            if a.button.is_empty() || a.button == "left" || a.button == "right" {
                Ok(())
            } else {
                Err(tr("Unknown mouse button", "Unbekannte Maustaste"))
            }
        }
        "type" => {
            if a.text.is_empty() {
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
        "key" => parse_keys(&a.keys).map(|_| ()),
        "scroll" => match a.direction.as_str() {
            "up" | "down" | "left" | "right" => Ok(()),
            _ => Err(tr("Unknown scroll direction", "Unbekannte Scrollrichtung")),
        },
        _ => Err(tr("Unknown screen action", "Unbekannte Bildschirm-Aktion")),
    }
}

/// Permissions of this Mac for PiBar
pub fn status() -> Status {
    #[cfg(target_os = "macos")]
    {
        Status { supported: true, capture: mac::capture_allowed(), control: mac::control_allowed() }
    }
    #[cfg(not(target_os = "macos"))]
    {
        Status { supported: false, capture: false, control: false }
    }
}

/// Ask macOS for a permission ("capture" = Screen Recording, "control" = Accessibility); macOS shows its own prompt
/// or the system settings
pub fn request_access(kind: &str) {
    #[cfg(target_os = "macos")]
    mac::request(kind == "control");
    #[cfg(not(target_os = "macos"))]
    let _ = kind;
}

/// How PiBar stood before it hid itself for Pi: was its main window the one in front? [`restore`] puts it back the
/// same way, so a screenshot taken during an allowed time never pulls PiBar in front of the app the user works in.
static BEFORE: Mutex<Option<bool>> = Mutex::new(None);

fn before() -> std::sync::MutexGuard<'static, Option<bool>> {
    BEFORE.lock().unwrap_or_else(|e| e.into_inner())
}

/// Hide PiBar so it covers nothing and takes no input; false = no window of it was visible, nothing to wait for
#[cfg(target_os = "macos")]
fn hide(app: &AppHandle) -> bool {
    use tauri::Manager;
    let window = |label: &str| app.get_webview_window(label);
    let visible = |label: &str| window(label).is_some_and(|w| w.is_visible().unwrap_or(false));
    if !visible(crate::quick::MAIN) && !visible(crate::quick::QUICK) {
        return false;
    }
    let front = window(crate::quick::MAIN).is_some_and(|w| w.is_focused().unwrap_or(false));
    // several actions in a row: the first one knows how it was
    before().get_or_insert(front);
    let _ = app.hide();
    true
}

/// Undo [`hide`]: PiBar comes to the front only if it was in front, otherwise its windows just reappear
pub fn restore(app: &AppHandle) {
    let was = before().take();
    match was {
        Some(true) => show(app),
        Some(false) => crate::barpanel::unhide(app),
        None => {}
    }
}

/// Carry out an approved request: hide PiBar (so it covers nothing), perform the action, take a screenshot of the
/// main display. `show_after` brings PiBar back afterwards (sharing); while Pi operates the Mac it stays hidden until
/// the next approval or the end of the run. On an error PiBar comes back, so the user sees it.
pub fn act(app: &AppHandle, a: &Action, hide: bool, show_after: bool) -> Result<Shot, String> {
    validate(a)?;
    #[cfg(target_os = "macos")]
    {
        use std::time::Duration;
        if !mac::capture_allowed() {
            return Err(tr(
                "PiBar may not record the screen: allow it under System Settings → Privacy & Security → Screen Recording, then restart PiBar.",
                "PiBar darf den Bildschirm nicht aufnehmen: unter Systemeinstellungen → Datenschutz & Sicherheit → Bildschirmaufnahme erlauben, dann PiBar neu starten.",
            ));
        }
        if a.action != "view" && !mac::control_allowed() {
            return Err(tr(
                "PiBar may not control the Mac: allow it under System Settings → Privacy & Security → Accessibility.",
                "PiBar darf den Mac nicht steuern: unter Systemeinstellungen → Datenschutz & Sicherheit → Bedienungshilfen erlauben.",
            ));
        }
        if hide && self::hide(app) {
            std::thread::sleep(Duration::from_millis(450));
        }
        let res = (|| {
            if a.action != "view" {
                if matches!(a.action.as_str(), "click" | "scroll") {
                    // the red pointer gets there first, so the user sees where it happens
                    let (x, y) = mac::spot(a)?;
                    crate::glow::point(app, x, y, a.action == "click");
                    std::thread::sleep(Duration::from_millis(350));
                }
                mac::perform(a)?;
                // let the app react before the screenshot
                std::thread::sleep(Duration::from_millis(700));
            }
            capture(a.action == "view" && a.region)
        })();
        if show_after || res.is_err() {
            restore(app);
        }
        res
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, hide, show_after);
        Err(tr("Screen sharing only works on the Mac.", "Bildschirm teilen geht nur auf dem Mac."))
    }
}

/// Bring PiBar to the front (the approval dialog needs the user)
pub fn show(app: &AppHandle) {
    before().take();
    #[cfg(target_os = "macos")]
    {
        let _ = app.show();
    }
    crate::quick::show_main(app);
}

/// Screenshot of the main display (or a region the user drags)
#[cfg(target_os = "macos")]
fn capture(region: bool) -> Result<Shot, String> {
    shoot(&[if region { "-i" } else { "-m" }])
}

/// Screenshot with the given options of `screencapture`, at most MAX_EDGE wide or high, as JPEG
#[cfg(target_os = "macos")]
pub fn shoot(what: &[&str]) -> Result<Shot, String> {
    use base64::Engine;
    use std::process::Command;
    let ts = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
    let path = std::env::temp_dir().join(format!("pibar-screen-{ts}.jpg"));
    let p = path.to_string_lossy().to_string();
    let mut c = Command::new("screencapture");
    c.args(["-x", "-t", "jpg"]);
    c.args(what);
    c.arg(&p).status().map_err(|e| tr(format!("Screenshot failed: {e}"), format!("Screenshot fehlgeschlagen: {e}")))?;
    if !path.exists() {
        return Err(tr("Screenshot cancelled", "Screenshot abgebrochen"));
    }
    let size = |p: &str| {
        Command::new("sips")
            .args(["-g", "pixelWidth", "-g", "pixelHeight", p])
            .output()
            .ok()
            .and_then(|o| parse_sips_size(&String::from_utf8_lossy(&o.stdout)))
    };
    // shrink (never enlarge) and re-encode a little smaller
    let mut args: Vec<String> = vec![];
    if size(&p).is_some_and(|(w, h)| w.max(h) > MAX_EDGE) {
        args.extend(["-Z".into(), MAX_EDGE.to_string()]);
    }
    args.extend(["-s".into(), "formatOptions".into(), "70".into(), p.clone()]);
    let _ = Command::new("sips").args(&args).output();
    let dims = size(&p);
    let bytes = std::fs::read(&path).map_err(|e| e.to_string());
    let _ = std::fs::remove_file(&path);
    let (width, height) = dims.ok_or_else(|| tr("Screenshot size unknown", "Größe des Screenshots unbekannt"))?;
    Ok(Shot {
        data: base64::engine::general_purpose::STANDARD.encode(bytes?),
        mime_type: "image/jpeg".into(),
        width,
        height,
    })
}

#[cfg(target_os = "macos")]
mod mac {
    use super::{map_point, parse_keys, Action};
    use crate::i18n::tr;
    use core_graphics::display::CGDisplay;
    use core_graphics::event::{
        CGEvent, CGEventFlags, CGEventTapLocation, CGEventType, CGMouseButton, EventField, KeyCode, ScrollEventUnit,
    };
    use core_graphics::event_source::{CGEventSource, CGEventSourceStateID};
    use core_graphics::geometry::CGPoint;
    use std::thread::sleep;
    use std::time::Duration;

    #[link(name = "CoreGraphics", kind = "framework")]
    extern "C" {
        fn CGPreflightScreenCaptureAccess() -> bool;
        fn CGRequestScreenCaptureAccess() -> bool;
        fn CGPreflightPostEventAccess() -> bool;
        fn CGRequestPostEventAccess() -> bool;
    }

    pub fn capture_allowed() -> bool {
        unsafe { CGPreflightScreenCaptureAccess() }
    }

    pub fn control_allowed() -> bool {
        unsafe { CGPreflightPostEventAccess() }
    }

    pub fn request(control: bool) {
        unsafe {
            if control {
                CGRequestPostEventAccess();
            } else {
                CGRequestScreenCaptureAccess();
            }
        }
    }

    fn failed() -> String {
        tr("Input event could not be created", "Eingabe-Ereignis konnte nicht erzeugt werden")
    }

    fn source() -> Result<CGEventSource, String> {
        CGEventSource::new(CGEventSourceStateID::HIDSystemState).map_err(|_| failed())
    }

    /// Point of the screenshot → point on the main display, from its top left corner
    pub fn spot(a: &Action) -> Result<(f64, f64), String> {
        let b = CGDisplay::main().bounds();
        map_point(a.x, a.y, a.img_w, a.img_h, b.size.width, b.size.height)
    }

    /// Point of the screenshot → point for an event
    fn point(a: &Action) -> Result<CGPoint, String> {
        let b = CGDisplay::main().bounds();
        let (x, y) = spot(a)?;
        Ok(CGPoint::new(b.origin.x + x, b.origin.y + y))
    }

    fn move_to(src: &CGEventSource, pt: CGPoint) -> Result<(), String> {
        CGEvent::new_mouse_event(src.clone(), CGEventType::MouseMoved, pt, CGMouseButton::Left)
            .map_err(|_| failed())?
            .post(CGEventTapLocation::HID);
        sleep(Duration::from_millis(60));
        Ok(())
    }

    pub fn perform(a: &Action) -> Result<(), String> {
        match a.action.as_str() {
            "click" => click(point(a)?, a.button == "right", a.double),
            "type" => type_text(&a.text),
            "key" => {
                let (code, flags) = parse_keys(&a.keys)?;
                key(code, flags)
            }
            "scroll" => scroll(point(a)?, &a.direction, a.amount),
            _ => Err(tr("Unknown screen action", "Unbekannte Bildschirm-Aktion")),
        }
    }

    fn click(pt: CGPoint, right: bool, double: bool) -> Result<(), String> {
        let src = source()?;
        move_to(&src, pt)?;
        let (button, down, up) = if right {
            (CGMouseButton::Right, CGEventType::RightMouseDown, CGEventType::RightMouseUp)
        } else {
            (CGMouseButton::Left, CGEventType::LeftMouseDown, CGEventType::LeftMouseUp)
        };
        let clicks = if double { 2 } else { 1 };
        for n in 1..=clicks {
            for kind in [down, up] {
                let ev = CGEvent::new_mouse_event(src.clone(), kind, pt, button).map_err(|_| failed())?;
                ev.set_integer_value_field(EventField::MOUSE_EVENT_CLICK_STATE, n);
                ev.post(CGEventTapLocation::HID);
                sleep(Duration::from_millis(40));
            }
        }
        Ok(())
    }

    fn key(code: u16, flags: u64) -> Result<(), String> {
        let src = source()?;
        for down in [true, false] {
            let ev = CGEvent::new_keyboard_event(src.clone(), code, down).map_err(|_| failed())?;
            ev.set_flags(CGEventFlags::from_bits_truncate(flags));
            ev.post(CGEventTapLocation::HID);
            sleep(Duration::from_millis(30));
        }
        Ok(())
    }

    /// Type text as Unicode (independent of the keyboard layout), in small pieces; a line break presses Return
    fn type_text(text: &str) -> Result<(), String> {
        let src = source()?;
        let text = text.replace("\r\n", "\n").replace('\r', "\n");
        for (i, line) in text.split('\n').enumerate() {
            if i > 0 {
                key(KeyCode::RETURN, 0)?;
            }
            let mut buf: Vec<u16> = Vec::new();
            let mut chars = line.chars().peekable();
            while let Some(c) = chars.next() {
                let mut units = [0u16; 2];
                buf.extend_from_slice(c.encode_utf16(&mut units));
                if buf.len() >= 16 || chars.peek().is_none() {
                    for down in [true, false] {
                        let ev = CGEvent::new_keyboard_event(src.clone(), 0, down).map_err(|_| failed())?;
                        ev.set_string_from_utf16_unchecked(&buf);
                        ev.post(CGEventTapLocation::HID);
                    }
                    buf.clear();
                    sleep(Duration::from_millis(15));
                }
            }
        }
        Ok(())
    }

    fn scroll(pt: CGPoint, direction: &str, amount: i32) -> Result<(), String> {
        let n = amount.clamp(1, 30);
        let (vertical, horizontal) = match direction {
            "up" => (n, 0),
            "down" => (-n, 0),
            "left" => (0, n),
            "right" => (0, -n),
            _ => return Err(tr("Unknown scroll direction", "Unbekannte Scrollrichtung")),
        };
        let src = source()?;
        move_to(&src, pt)?;
        CGEvent::new_scroll_event(src, ScrollEventUnit::LINE, 2, vertical, horizontal, 0)
            .map_err(|_| failed())?
            .post(CGEventTapLocation::HID);
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_shortcuts() {
        assert_eq!(parse_keys("cmd+shift+t"), Ok((17, FLAG_COMMAND | FLAG_SHIFT)));
        assert_eq!(parse_keys(" Enter "), Ok((36, 0)));
        assert_eq!(parse_keys("ctrl+alt+Down"), Ok((125, FLAG_CONTROL | FLAG_OPTION)));
        assert_eq!(parse_keys("⌘+c"), Ok((8, FLAG_COMMAND)));
        assert!(parse_keys("").is_err());
        assert!(parse_keys("cmd+").is_err());
        assert!(parse_keys("hyper+x").is_err());
        assert!(parse_keys("cmd+c+v").is_err());
    }

    #[test]
    fn maps_screenshot_points_to_the_screen() {
        // 1280×800 screenshot of a 1512×945 point screen
        let (x, y) = map_point(640.0, 400.0, 1280.0, 800.0, 1512.0, 945.0).unwrap();
        assert!((x - 756.0).abs() < 1e-9 && (y - 472.5).abs() < 1e-9);
        assert!(map_point(1300.0, 10.0, 1280.0, 800.0, 1512.0, 945.0).is_err());
        assert!(map_point(-1.0, 10.0, 1280.0, 800.0, 1512.0, 945.0).is_err());
        assert!(map_point(10.0, 10.0, 0.0, 0.0, 1512.0, 945.0).is_err());
        assert!(map_point(f64::NAN, 10.0, 1280.0, 800.0, 1512.0, 945.0).is_err());
    }

    #[test]
    fn reads_the_size_from_sips() {
        let out = "/tmp/x.jpg\n  pixelWidth: 1280\n  pixelHeight: 831\n";
        assert_eq!(parse_sips_size(out), Some((1280, 831)));
        assert_eq!(parse_sips_size("nothing"), None);
    }

    #[test]
    fn validates_requests() {
        let a = |action: &str| Action { action: action.into(), ..Default::default() };
        assert!(validate(&a("view")).is_ok());
        assert!(validate(&a("click")).is_ok());
        assert!(validate(&Action { button: "middle".into(), ..a("click") }).is_err());
        assert!(validate(&a("type")).is_err());
        assert!(validate(&Action { text: "hi".into(), ..a("type") }).is_ok());
        assert!(validate(&Action { text: "x".repeat(MAX_TEXT + 1), ..a("type") }).is_err());
        assert!(validate(&Action { keys: "cmd+q".into(), ..a("key") }).is_ok());
        assert!(validate(&Action { direction: "sideways".into(), ..a("scroll") }).is_err());
        assert!(validate(&a("rm -rf")).is_err());
    }

    #[test]
    fn only_known_modes_reach_the_environment() {
        assert_eq!(env_prefix(Some("share")), "export PIBAR_SCREEN=share; ");
        assert_eq!(env_prefix(Some("control")), "export PIBAR_SCREEN=control; ");
        assert_eq!(env_prefix(Some("off")), "");
        assert_eq!(env_prefix(Some("x; rm -rf ~")), "");
        assert_eq!(env_prefix(None), "");
    }

    #[test]
    fn script_writes_into_the_extensions_folder() {
        assert!(install_script().contains("cat > \"$HOME/.pi/agent/extensions/pibar-screen.ts\""));
    }

    #[test]
    fn extension_has_its_tools_only_with_the_environment() {
        assert!(EXTENSION.contains("process.env.PIBAR_SCREEN"));
        assert!(EXTENSION.contains("registerCommand(\"pibar-screen\""));
        for tool in ["screen_view", "screen_click", "screen_type", "screen_key", "screen_scroll"] {
            assert!(EXTENSION.contains(&format!("name: \"{tool}\"")), "{tool}");
        }
    }
}
