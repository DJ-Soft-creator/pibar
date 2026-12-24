//! Acting in an app for apps/mac.rs: click, type, key, scroll and menu bar. Accessibility first; where an element does
//! not take that, the input event goes to the app's process only (CGEventPostToPid) – never to the app in front, and
//! the pointer does not move. What would open a menu on the screen is refused with a hint for Pi.

use super::ax::Ax;
use super::mac::{pick_window, Elem, Seen, TEXT_ROLES};
use super::{one_line, role_name, same_title, scroll_to, Action, Rect};
use crate::i18n::tr;
use core_foundation::base::TCFType;
use core_foundation::number::CFNumber;
use core_foundation::string::CFString;
use core_graphics::event::{CGEvent, CGEventFlags, CGEventType, CGMouseButton, EventField, KeyCode, ScrollEventUnit};
use core_graphics::event_source::{CGEventSource, CGEventSourceStateID};
use core_graphics::geometry::CGPoint;
use std::ffi::c_void;
use std::thread::sleep;
use std::time::Duration;

#[link(name = "CoreGraphics", kind = "framework")]
extern "C" {
    fn CGEventSetLocation(event: *const c_void, location: CGPoint);
}

/// What an action did: name of the element, where on the screen, a hint for Pi
#[derive(Default)]
pub struct Done {
    pub target: String,
    pub at: Option<(f64, f64)>,
    pub note: String,
}

const UNSURE: &str = "The input went to the app without a confirmation: check in the picture whether it worked.";

fn look_first() -> String {
    tr("Call app_look for this app first", "Zuerst app_look für diese App aufrufen")
}

fn numbered(seen: Option<&Seen>, n: usize) -> Result<Elem, String> {
    let s = seen.ok_or_else(look_first)?;
    n.checked_sub(1).and_then(|i| s.elems.get(i)).cloned().ok_or_else(|| {
        tr(format!("There is no element [{n}] in the latest answer"), format!("Element [{n}] gibt es nicht"))
    })
}

pub fn click(a: &Action, pid: i32, seen: Option<&Seen>) -> Result<Done, String> {
    let s = seen.ok_or_else(look_first)?;
    let win = s.window.frame().ok_or_else(|| tr("The window is gone", "Das Fenster gibt es nicht mehr"))?;
    let (elem, at) = if let Some(n) = a.element {
        let e = numbered(seen, n)?;
        // the element may have moved since
        let frame = e.ax.frame().ok_or_else(|| {
            tr(format!("Element [{n}] is gone, look again"), format!("Element [{n}] ist weg, bitte neu ansehen"))
        })?;
        (Some(e), frame.center())
    } else {
        let (x, y) = (a.x.unwrap_or(-1.0), a.y.unwrap_or(-1.0));
        let (w, h) = (f64::from(s.img.0), f64::from(s.img.1));
        let (px, py) = crate::screen::map_point(x, y, w, h, win.w, win.h)?;
        let at = (win.x + px, win.y + py);
        // the smallest known element below the point
        let area = |e: &&Elem| (e.frame.w * e.frame.h) as i64;
        (s.elems.iter().filter(|e| e.frame.has(at.0, at.1)).min_by_key(area).cloned(), at)
    };
    let mut done = Done { at: Some(at), ..Default::default() };
    if let Some(e) = &elem {
        done.target = e.label.clone();
        if e.ax.flag("AXEnabled") == Some(false) {
            return Err(tr(format!("\"{}\" is disabled", e.label), format!("„{}“ ist deaktiviert", e.label)));
        }
        if matches!(e.role.as_str(), "AXPopUpButton" | "AXMenuButton") {
            return Err(
                "This opens a menu on the screen, which is not possible in the background. Use app_menu for the \
                        same command, or ask the user to choose it."
                    .into(),
            );
        }
        if a.double && e.ax.can("AXOpen") && e.ax.perform("AXOpen") {
            return Ok(done);
        }
        if !a.double {
            if e.ax.can("AXPress") && e.ax.perform("AXPress") {
                return Ok(done);
            }
            // a name inside a row or file: select that instead of putting the cursor into the name
            if e.ax.selectable().is_some_and(|r| r.set_true("AXSelected")) {
                return Ok(done);
            }
            if TEXT_ROLES.contains(&e.role.as_str()) && e.ax.set_true("AXFocused") {
                return Ok(done);
            }
        }
    }
    let id = s.window.window_id().unwrap_or(0);
    mouse(pid, id, at, a.double)?;
    done.note = UNSURE.into();
    Ok(done)
}

fn failed() -> String {
    tr("Input event could not be created", "Eingabe-Ereignis konnte nicht erzeugt werden")
}

fn source() -> Result<CGEventSource, String> {
    // a private state: keys the user holds down right now do not mix in
    CGEventSource::new(CGEventSourceStateID::Private).map_err(|_| failed())
}

/// Click for one process only; the pointer on the screen stays where it is
fn mouse(pid: i32, window: u32, at: (f64, f64), double: bool) -> Result<(), String> {
    let src = source()?;
    let pt = CGPoint::new(at.0, at.1);
    for n in 1..=if double { 2 } else { 1 } {
        for kind in [CGEventType::LeftMouseDown, CGEventType::LeftMouseUp] {
            let ev = CGEvent::new_mouse_event(src.clone(), kind, pt, CGMouseButton::Left).map_err(|_| failed())?;
            ev.set_integer_value_field(EventField::MOUSE_EVENT_CLICK_STATE, n);
            for field in [
                EventField::MOUSE_EVENT_WINDOW_UNDER_MOUSE_POINTER,
                EventField::MOUSE_EVENT_WINDOW_UNDER_MOUSE_POINTER_THAT_CAN_HANDLE_THIS_EVENT,
            ] {
                ev.set_integer_value_field(field, i64::from(window));
            }
            ev.post_to_pid(pid);
            sleep(Duration::from_millis(40));
        }
    }
    Ok(())
}

fn press(pid: i32, code: u16, flags: u64) -> Result<(), String> {
    let src = source()?;
    for down in [true, false] {
        let ev = CGEvent::new_keyboard_event(src.clone(), code, down).map_err(|_| failed())?;
        ev.set_flags(CGEventFlags::from_bits_truncate(flags));
        ev.post_to_pid(pid);
        sleep(Duration::from_millis(30));
    }
    Ok(())
}

pub fn type_text(a: &Action, app: &Ax, pid: i32, seen: Option<&Seen>) -> Result<Done, String> {
    let el = match a.element {
        Some(n) => numbered(seen, n)?.ax,
        None => app
            .element("AXFocusedUIElement")
            .ok_or_else(|| tr("No field has the focus: name an element", "Kein Feld hat den Fokus: Element angeben"))?,
    };
    let secure = el.secure();
    if secure {
        return Err("This is a password field: ask the user to fill it in themselves.".into());
    }
    let mut done = Done { target: el.label(true), at: el.frame().map(|f| f.center()), ..Default::default() };
    let role = el.role();
    if a.element.is_some() && !TEXT_ROLES.contains(&role.as_str()) && !el.settable("AXSelectedText") {
        return Err(format!("[{}] is no text field ({}).", a.element.unwrap_or(0), role_name(&role)));
    }
    el.set_true("AXFocused");
    let text = CFString::new(&a.text).as_CFType();
    if a.replace && el.settable("AXValue") && el.set("AXValue", &text) {
        return Ok(done);
    }
    if a.replace {
        return Err("This field cannot be replaced in the background. Type without replace, or ask the user.".into());
    }
    if el.settable("AXSelectedText") && el.set("AXSelectedText", &text) {
        // some apps accept the text and drop it; typing it again could double it, so Pi checks
        let first = a.text.lines().next().unwrap_or("");
        if !el.text("AXValue").contains(first) {
            done.note = UNSURE.into();
        }
        return Ok(done);
    }
    let src = source()?;
    let text = a.text.replace("\r\n", "\n").replace('\r', "\n");
    for (i, line) in text.split('\n').enumerate() {
        if i > 0 {
            press(pid, KeyCode::RETURN, 0)?;
        }
        let chars: Vec<char> = line.chars().collect();
        for part in chars.chunks(12) {
            let units: Vec<u16> = part.iter().collect::<String>().encode_utf16().collect();
            for down in [true, false] {
                let ev = CGEvent::new_keyboard_event(src.clone(), 0, down).map_err(|_| failed())?;
                ev.set_string_from_utf16_unchecked(&units);
                ev.post_to_pid(pid);
            }
            sleep(Duration::from_millis(15));
        }
    }
    done.note = UNSURE.into();
    Ok(done)
}

pub fn key(a: &Action, app: &Ax, pid: i32) -> Result<Done, String> {
    let (code, flags) = crate::screen::parse_keys(&a.keys)?;
    let mut done = Done::default();
    // Return and Escape: what they stand for in a field or dialog, where the app offers it
    let meaning = match (code, flags) {
        (KeyCode::RETURN, 0) => Some(("AXConfirm", "AXDefaultButton")),
        (KeyCode::ESCAPE, 0) => Some(("AXCancel", "AXCancelButton")),
        _ => None,
    };
    if let Some((action, button)) = meaning {
        let focus = app.element("AXFocusedUIElement");
        // in a text area Return is a new line
        let area = focus.as_ref().is_some_and(|f| f.role() == "AXTextArea");
        if focus.is_some_and(|f| f.can(action) && f.perform(action)) {
            return Ok(done);
        }
        let default = if area { None } else { pick_window(app, None)?.and_then(|(_, w)| w.element(button)) };
        if let Some(b) = default {
            if b.perform("AXPress") {
                done.target = b.label(false);
                done.at = b.frame().map(|f| f.center());
                return Ok(done);
            }
        }
    }
    press(pid, code, flags)?;
    done.note = UNSURE.into();
    if flags & crate::screen::FLAG_COMMAND != 0 {
        done.note.push_str(" Shortcuts often need the app in front: app_menu does the same reliably.");
    }
    Ok(done)
}

pub fn scroll(a: &Action, pid: i32, seen: Option<&Seen>) -> Result<Done, String> {
    let s = seen.ok_or_else(look_first)?;
    let pages = if a.pages.is_finite() && a.pages > 0.0 { a.pages.min(20.0) } else { 1.0 };
    let back = matches!(a.direction.as_str(), "up" | "left");
    let vertical = matches!(a.direction.as_str(), "up" | "down");
    let at = match (a.element, a.x, a.y) {
        (Some(n), ..) => Some(numbered(seen, n)?.frame.center()),
        (None, Some(x), Some(y)) => {
            let w = s.window.frame().ok_or_else(look_first)?;
            let p = crate::screen::map_point(x, y, f64::from(s.img.0), f64::from(s.img.1), w.w, w.h)?;
            Some((w.x + p.0, w.y + p.1))
        }
        _ => None,
    };
    let size = |e: &&Elem| (e.frame.w * e.frame.h) as i64;
    // the innermost area at the place, else the biggest of the window
    let area = match at {
        Some((x, y)) => s.areas.iter().filter(|e| e.frame.has(x, y)).min_by_key(size),
        None => s.areas.iter().max_by_key(size),
    };
    let len = |r: Rect| if vertical { r.h } else { r.w };
    if let Some(e) = area {
        let bar = e.ax.element(if vertical { "AXVerticalScrollBar" } else { "AXHorizontalScrollBar" });
        let inside = e.ax.elements("AXChildren");
        let content = inside.iter().filter(|c| c.role() != "AXScrollBar").filter_map(Ax::frame);
        let content = content.map(len).fold(0.0, f64::max);
        if let Some(bar) = bar {
            let now = bar.number("AXValue").unwrap_or(0.0);
            if let Some(to) = scroll_to(now, if back { -pages } else { pages }, len(e.frame), content) {
                if bar.set("AXValue", &CFNumber::from(to).as_CFType()) {
                    let note = if (to - now).abs() < 1e-6 { "Already at the end." } else { "" };
                    return Ok(Done { at: Some(e.frame.center()), note: note.into(), ..Default::default() });
                }
            }
        }
    }
    let at = at.or(area.map(|e| e.frame.center())).or(s.window.frame().map(|f| f.center())).ok_or_else(look_first)?;
    let lines = (pages * 20.0) as i32 * if back { 1 } else { -1 };
    let (v, h) = if vertical { (lines, 0) } else { (0, lines) };
    let ev = CGEvent::new_scroll_event(source()?, ScrollEventUnit::LINE, 2, v, h, 0).map_err(|_| failed())?;
    // SAFETY: CGEvent is nothing but the pointer to the event, which lives through the call
    unsafe { CGEventSetLocation(std::mem::transmute_copy::<CGEvent, *const c_void>(&ev), CGPoint::new(at.0, at.1)) };
    ev.post_to_pid(pid);
    Ok(Done { at: Some(at), note: UNSURE.into(), ..Default::default() })
}

// ---------- Menu bar ----------

/// Entries of the menu bar without the Apple menu (shut down, force quit …)
fn menu_bar(app: &Ax) -> Result<Vec<Ax>, String> {
    let bar = app.element("AXMenuBar").ok_or_else(|| tr("The app has no menu bar", "Die App hat keine Menüleiste"))?;
    Ok(bar.elements("AXChildren").into_iter().skip(1).collect())
}

fn submenu(item: &Ax) -> Vec<Ax> {
    item.elements("AXChildren").iter().flat_map(|m| m.elements("AXChildren")).collect()
}

/// The entry at `path` and the entries below it
fn menu_at(app: &Ax, path: &[String]) -> Result<(Option<Ax>, Vec<Ax>), String> {
    let mut items = menu_bar(app)?;
    let mut at = None;
    for title in path {
        let Some(item) = items.iter().find(|i| same_title(&i.text("AXTitle"), title)).cloned() else {
            let have: Vec<String> = items.iter().map(|i| i.text("AXTitle")).filter(|t| !t.is_empty()).collect();
            return Err(format!("No menu entry \"{}\". There is: {}", one_line(title, 80), have.join(", ")));
        };
        items = submenu(&item);
        at = Some(item);
    }
    Ok((at, items))
}

pub fn menu_titles(app: &Ax, path: &[String]) -> Result<Vec<String>, String> {
    let (_, items) = menu_at(app, path)?;
    Ok(items
        .iter()
        .filter_map(|i| {
            let title = one_line(&i.text("AXTitle"), 100);
            if title.is_empty() {
                return None; // separator
            }
            let more = if !path.is_empty() && !submenu(i).is_empty() { " ▸" } else { "" };
            let off = if i.flag("AXEnabled") == Some(false) { " (disabled)" } else { "" };
            Some(format!("{title}{more}{off}"))
        })
        .collect())
}

pub fn menu(app: &Ax, path: &[String]) -> Result<Done, String> {
    let (item, below) = menu_at(app, path)?;
    let name = path.join(" → ");
    let Some(item) = item.filter(|_| path.len() > 1 && below.is_empty()) else {
        return Err(format!("\"{name}\" is a menu, not a command: list it with list: true, then name the entry."));
    };
    if item.flag("AXEnabled") == Some(false) {
        return Err(tr(format!("\"{name}\" is disabled"), format!("„{name}“ ist deaktiviert")));
    }
    if !item.perform("AXPress") {
        return Err(tr(format!("\"{name}\" could not be chosen"), format!("„{name}“ ließ sich nicht wählen")));
    }
    Ok(Done { target: name, ..Default::default() })
}
