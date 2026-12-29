//! Red frame around the main display while Pi looks at or operates the screen, so nobody has to guess (shown and
//! hidden by src/main/screenControl.ts). A window of its own that lets every click through, stays on top on all
//! Spaces and also stays when PiBar hides itself for Pi (`screen::act`). macOS leaves it out of screenshots where it
//! can; the page is glow.html. A red pointer in it shows where Pi clicks or scrolls ([`point`]).

use tauri::{AppHandle, Manager, WebviewWindow};

/// Label of the window (tauri.conf.json)
pub const GLOW: &str = "glow";

#[cfg(target_os = "macos")]
mod mac {
    use tauri::{AppHandle, WebviewWindow};
    use tauri_nspanel::{tauri_panel, CollectionBehavior, ManagerExt, PanelLevel, StyleMask, WebviewWindowExt};

    use super::GLOW;

    tauri_panel! {
        panel!(GlowPanel {
            config: {
                can_become_key_window: false,
                can_become_main_window: false,
                is_floating_panel: true
            }
        })
    }

    pub fn setup(w: &WebviewWindow) {
        let panel = match w.to_panel::<GlowPanel>() {
            Ok(p) => p,
            Err(e) => return eprintln!("Glow stays a normal window: {e}"),
        };
        if let Err(e) = panel.add_style_mask(StyleMask::empty().nonactivating_panel().into()) {
            eprintln!("Glow: {e}");
        }
        // above the menu bar and the Dock
        panel.set_level(PanelLevel::ScreenSaver.value());
        panel.set_hides_on_deactivate(false);
        panel.set_ignores_mouse_events(true);
        panel.set_collection_behavior(
            CollectionBehavior::new().can_join_all_spaces().stationary().full_screen_auxiliary().into(),
        );
        // PiBar hides its windows while Pi works, this one has to stay
        panel.as_panel().setCanHide(false);
    }

    /// Main thread only
    pub fn show(app: &AppHandle, on: bool) {
        match app.get_webview_panel(GLOW) {
            Ok(panel) if on => panel.order_front_regardless(),
            Ok(panel) => panel.hide(),
            Err(_) => super::plain(app, on),
        }
    }
}

/// Without a panel: the ordinary window
fn plain(app: &AppHandle, on: bool) {
    if let Some(w) = app.get_webview_window(GLOW) {
        let _ = if on { w.show() } else { w.hide() };
    }
}

/// Prepare the window (once, at the start; main thread)
pub fn setup(app: &AppHandle) {
    let Some(w) = app.get_webview_window(GLOW) else { return };
    let _ = w.set_ignore_cursor_events(true);
    let _ = w.set_content_protected(true);
    #[cfg(target_os = "macos")]
    mac::setup(&w);
}

/// Cover the main display; it may have changed since the last time
fn fit(w: &WebviewWindow) {
    if let Ok(Some(m)) = w.primary_monitor() {
        let _ = w.set_position(*m.position());
        let _ = w.set_size(*m.size());
    }
}

/// Show the red pointer at a point of the main display (macOS points from its top left) before Pi clicks (`click`) or
/// scrolls there; callable from any thread
#[cfg(target_os = "macos")]
pub fn point(app: &AppHandle, x: f64, y: f64, click: bool) {
    if let Some(w) = app.get_webview_window(GLOW) {
        let _ = w.eval(format!("window.pibarPointer?.({x:.1}, {y:.1}, {click})"));
    }
}

/// Show or hide the frame; callable from any thread
pub fn show(app: &AppHandle, on: bool) {
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        if let Some(w) = handle.get_webview_window(GLOW) {
            // a pointer from the last time says nothing about this one
            let _ = w.eval("window.pibarPointer?.(null)");
            if on {
                fit(&w);
            }
        }
        #[cfg(target_os = "macos")]
        mac::show(&handle, on);
        #[cfg(not(target_os = "macos"))]
        plain(&handle, on);
    });
}
