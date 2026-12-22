//! The quick bar as a macOS panel. macOS gives an app in full screen its own Space and keeps the ordinary windows of
//! other apps out of it; a panel that does not activate its app may appear there. So the bar's window becomes an
//! `NSPanel` (plugin tauri-nspanel) that joins every Space and takes the keyboard while the app below stays active.
//! Only the bar changes, the main window and the Dock icon stay as they are. Elsewhere the bar is a normal window.

use tauri::{AppHandle, WebviewWindow};

#[cfg(target_os = "macos")]
mod mac {
    use tauri::{AppHandle, Manager, WebviewWindow};
    use tauri_nspanel::{
        objc2_app_kit::NSApplication, objc2_foundation, tauri_panel, CollectionBehavior, ManagerExt, PanelLevel,
        StyleMask, WebviewWindowExt,
    };

    use crate::quick::QUICK;

    tauri_panel! {
        panel!(BarPanel {
            config: {
                can_become_key_window: true,
                can_become_main_window: false,
                is_floating_panel: true
            }
        })
    }

    pub fn setup(app: &AppHandle) {
        let Some(w) = app.get_webview_window(QUICK) else { return };
        let panel = match w.to_panel::<BarPanel>() {
            Ok(p) => p,
            Err(e) => return eprintln!("Quick bar stays a normal window: {e}"),
        };
        // without this flag showing the bar would activate PiBar and leave the full-screen Space
        if let Err(e) = panel.add_style_mask(StyleMask::empty().nonactivating_panel().into()) {
            eprintln!("Quick bar: {e}");
        }
        panel.set_level(PanelLevel::Floating.value());
        // PiBar is usually not the active app while the bar is open
        panel.set_hides_on_deactivate(false);
        panel.set_collection_behavior(CollectionBehavior::new().can_join_all_spaces().full_screen_auxiliary().into());
    }

    /// Show the windows of PiBar again after `app.hide()` without activating it. Main thread only
    pub fn unhide() {
        if let Some(mtm) = objc2_foundation::MainThreadMarker::new() {
            let ns_app = NSApplication::sharedApplication(mtm);
            if ns_app.isHidden() {
                ns_app.unhideWithoutActivation();
            }
        }
    }

    /// Main thread only
    pub fn present(app: &AppHandle, w: &WebviewWindow) {
        let Ok(panel) = app.get_webview_panel(QUICK) else {
            let _ = w.show();
            let _ = w.set_focus();
            return;
        };
        // after ⌘H no window of PiBar shows until the app is unhidden
        unhide();
        // not Tauri's set_focus: it activates PiBar. The web view stays first responder, so typing works at once
        panel.order_front_regardless();
        panel.make_key_window();
    }
}

/// Turn the bar's window into a panel (once, at the start; main thread)
pub fn setup(app: &AppHandle) {
    #[cfg(target_os = "macos")]
    mac::setup(app);
    #[cfg(not(target_os = "macos"))]
    let _ = app;
}

/// Show the bar and give it the keyboard; callable from any thread
pub fn present(app: &AppHandle, w: &WebviewWindow) {
    #[cfg(target_os = "macos")]
    {
        let (app2, w) = (app.clone(), w.clone());
        let _ = app.run_on_main_thread(move || mac::present(&app2, &w));
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = app;
        let _ = w.show();
        let _ = w.set_focus();
    }
}

/// Show PiBar's windows again after `app.hide()`; the app the user works in stays in front. Callable from any thread
pub fn unhide(app: &AppHandle) {
    #[cfg(target_os = "macos")]
    let _ = app.run_on_main_thread(mac::unhide);
    #[cfg(not(target_os = "macos"))]
    let _ = app;
}
