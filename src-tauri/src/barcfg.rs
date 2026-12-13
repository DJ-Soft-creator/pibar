// The quick bar's own settings in the Rust config (`ui.bar.pinned`, `ui.bar.call_tap`, spec 2.5): they are
// changed only here – validated, saved behind one lock and, for the call tap, armed in doubletap.rs. A refused
// value writes nothing and an error reaches the caller instead of falling back to a default (rules 2a/2b/2c).

use tauri::AppHandle;

use crate::{config::AppConfig, doubletap, i18n::tr};

/// One lock for everything that reads or writes the bar's settings and position: a change from the settings
/// dialog or from the bar can then never interleave with another one and leave a mix of two values behind.
static BAR_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

/// Take the lock (also used by quick.rs, which remembers the bar's position under it)
pub fn lock() -> std::sync::MutexGuard<'static, ()> {
    BAR_LOCK.lock().unwrap_or_else(|e| e.into_inner())
}

/// The bar's read-modify-write behind that lock: `change` may refuse (then nothing is written at all and the
/// error reaches the caller), `put` saves and `after` runs once the new value is on disk. Takes the config
/// access as closures so the order, the rollback and the serialisation are testable without a window.
fn bar_edit<R>(
    get: impl Fn() -> AppConfig,
    change: impl FnOnce(&mut AppConfig) -> Result<R, String>,
    put: impl FnOnce(&AppConfig) -> Result<(), String>,
    after: impl FnOnce(&R),
) -> Result<R, String> {
    let _guard = lock();
    let mut cfg = get();
    let out = change(&mut cfg)?;
    put(&cfg)?;
    after(&out);
    Ok(out)
}

/// Keys the settings offer (the names [`doubletap::TapKey::parse`] knows); anything else is refused
const TAP_KEYS: [&str; 7] = ["off", "option", "rightOption", "command", "rightCommand", "control", "shift"];

/// "option" and "rightOption" (and "command"/"rightCommand") are the same key under either hand, so both
/// bindings may not use them; unknown names count as "off" (as in [`doubletap::TapKey::parse`]).
fn tap_group(key: &str) -> String {
    let k = key.trim();
    if !TAP_KEYS.contains(&k) {
        return "off".to_string();
    }
    k.trim_start_matches("right").to_lowercase()
}

/// The value `ui.bar.call_tap` may take: an unknown key or a key the bar already uses for its double tap is
/// refused, and then nothing is written (the settings dialog also checks this before it sends anything).
pub fn clean_call_tap(bar_tap: &str, requested: &str) -> Result<String, String> {
    let k = requested.trim();
    if !TAP_KEYS.contains(&k) {
        return Err(tr(format!("Unknown double tap: {k}"), format!("Unbekannter Doppeltipp: {k}")));
    }
    if tap_group(bar_tap) != "off" && tap_group(bar_tap) == tap_group(k) {
        return Err(tr(
            "The bar already uses this key for its double tap. Choose another one.",
            "Die Bar belegt diese Taste bereits für ihren Doppeltipp. Bitte eine andere wählen.",
        ));
    }
    Ok(k.to_string())
}

/// Remember the call's double tap: validated against the bar's key, saved into `ui.bar.callTap` and armed.
/// Two calls at the same time run one after the other (one lock), and an error reaches the caller.
pub fn set_call_tap(app: &AppHandle, key: &str) -> Result<String, String> {
    let value = bar_edit(
        || crate::config::load(app),
        |cfg| {
            let value = clean_call_tap(&cfg.ui.double_tap, key)?;
            cfg.ui.bar.call_tap = value.clone();
            Ok(value)
        },
        |cfg| crate::config::save(app, cfg),
        |value: &String| doubletap::set_key(doubletap::Binding::Call, doubletap::TapKey::parse(value)),
    )?;
    Ok(value)
}

/// The 📌 of the bar: pinned means it stays open when it loses the focus (Esc and its shortcut still hide it)
pub fn set_bar_pinned(app: &AppHandle, pinned: bool) -> Result<bool, String> {
    bar_edit(
        || crate::config::load(app),
        |cfg| {
            cfg.ui.bar.pinned = pinned;
            Ok(pinned)
        },
        |cfg| crate::config::save(app, cfg),
        |_| {},
    )
}

/// Owner protection for full saves (rule 2c): the quick bar's position (`ui.quick_pos`, quick.rs) and the bar's
/// own settings (`ui.bar.pinned`, `ui.bar.call_tap`, changed only here) live in the Rust core. A full
/// `save_config` from a window that holds a stale copy must therefore not overwrite them: the caller takes the
/// lock, loads the stored settings and applies this to the incoming config before writing (lib.rs save_config).
pub fn keep_owned(stored: &AppConfig, cfg: &mut AppConfig) {
    cfg.ui.quick_pos = stored.ui.quick_pos;
    cfg.ui.bar.pinned = stored.ui.bar.pinned;
    cfg.ui.bar.call_tap = stored.ui.bar.call_tap.clone();
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{Arc, Mutex};

    /// An in-memory settings file for the tests below
    fn store() -> Arc<Mutex<AppConfig>> {
        Arc::new(Mutex::new(AppConfig::default()))
    }

    /// Concurrency: a second change while the first one is still running waits. Every thread counts itself
    /// into the read-modify-write: the count never reaches 2, so no two changes overlapped.
    #[test]
    fn two_setting_changes_run_one_after_the_other() {
        use std::sync::atomic::{AtomicUsize, Ordering};
        let s = store();
        let inside = Arc::new(AtomicUsize::new(0));
        let overlap = Arc::new(AtomicUsize::new(0));
        let threads: Vec<_> = (0..8)
            .map(|i| {
                let s = s.clone();
                let inside = inside.clone();
                let overlap = overlap.clone();
                std::thread::spawn(move || {
                    let key = if i % 2 == 0 { "rightOption" } else { "rightCommand" };
                    for _ in 0..50 {
                        let res = bar_edit(
                            || {
                                inside.fetch_add(1, Ordering::SeqCst);
                                s.lock().unwrap().clone()
                            },
                            |cfg| {
                                cfg.ui.bar.call_tap = key.to_string();
                                Ok(key.to_string())
                            },
                            |cfg| {
                                if inside.fetch_sub(1, Ordering::SeqCst) != 1 {
                                    overlap.fetch_add(1, Ordering::SeqCst);
                                }
                                *s.lock().unwrap() = cfg.clone();
                                Ok(())
                            },
                            |_| {},
                        );
                        assert!(res.is_ok());
                    }
                })
            })
            .collect();
        for t in threads {
            t.join().unwrap();
        }
        assert_eq!(overlap.load(Ordering::SeqCst), 0, "two changes ran at the same time");
        assert_eq!(inside.load(Ordering::SeqCst), 0);
        let stored = s.lock().unwrap().ui.bar.call_tap.clone();
        assert!(["rightOption", "rightCommand"].contains(&stored.as_str()), "mixed value: {stored}");
    }

    /// Owner protection (rule 2c): a full save from a window with a stale copy keeps the Rust-owned fields
    /// (quick bar position, `ui.bar.pinned`, `ui.bar.call_tap`) and the window's own changes stay.
    #[test]
    fn a_full_save_keeps_the_owner_fields() {
        let mut stored = AppConfig::default();
        stored.ui.quick_pos = Some([10, 20]);
        stored.ui.bar.pinned = true;
        stored.ui.bar.call_tap = "rightOption".to_string();
        let mut incoming = AppConfig::default(); // the stale window knows nothing about the bar's settings
        incoming.ui.show_tools = true;
        keep_owned(&stored, &mut incoming);
        assert_eq!(incoming.ui.quick_pos, Some([10, 20]));
        assert!(incoming.ui.bar.pinned, "a stale save must not unpin the bar");
        assert_eq!(incoming.ui.bar.call_tap, "rightOption", "a stale save must not drop the call tap");
        assert!(incoming.ui.show_tools, "the window's own change stays");
    }

    /// Rollback: a refused change leaves the configuration as it was.
    #[test]
    fn a_refused_change_writes_nothing() {
        let s = store();
        s.lock().unwrap().ui.bar.call_tap = "off".to_string();
        let res = bar_edit(
            || s.lock().unwrap().clone(),
            |cfg| {
                cfg.ui.bar.call_tap = "shift".to_string();
                Err("refused".to_string())
            },
            |cfg| {
                *s.lock().unwrap() = cfg.clone();
                Ok(())
            },
            |_: &String| panic!("after must not run when the change was refused"),
        );
        assert_eq!(res, Err("refused".to_string()));
        assert_eq!(s.lock().unwrap().ui.bar.call_tap, "off");
    }

    /// Error propagation: a failed write reaches the caller, and the "after" step (arming the detector) does
    /// not run for a value that never reached the disk.
    #[test]
    fn a_failed_write_reaches_the_caller() {
        let s = store();
        let mut armed = false;
        let res = bar_edit(
            || s.lock().unwrap().clone(),
            |cfg| {
                cfg.ui.bar.call_tap = "shift".to_string();
                Ok("shift".to_string())
            },
            |_| Err("disk full".to_string()),
            |_| armed = true,
        );
        assert_eq!(res, Err("disk full".to_string()));
        assert!(!armed);
        assert_eq!(s.lock().unwrap().ui.bar.call_tap, "off");
    }

    /// The call tap may only take a key the settings know and that the bar does not use already.
    #[test]
    fn the_call_tap_may_not_use_the_bars_key() {
        assert_eq!(clean_call_tap("rightCommand", "rightOption").unwrap(), "rightOption");
        assert_eq!(clean_call_tap("off", "off").unwrap(), "off");
        // "option" and "rightOption" are the same key under either hand
        assert!(clean_call_tap("option", "rightOption").is_err());
        assert!(clean_call_tap("rightCommand", "command").is_err());
        // a broken name is refused instead of silently becoming "off"
        assert!(clean_call_tap("off", "F1").is_err());
    }
}
