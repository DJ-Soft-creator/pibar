//! Marks in the menu bar next to the tray icon: "🎙" while a call is running, "🖥 Pi" while a session may see the
//! screen; both can show at once. The UI reports each source with `indicator_set` (lib.rs); this module only keeps
//! which sources are on and decides the title, so it has no Tauri code and is tested on its own.

use std::sync::Mutex;

/// Which sources currently want a mark in the menu bar
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Marks {
    /// A call (microphone open): "🎙"
    pub call: bool,
    /// A session may see or operate the screen: "🖥 Pi"
    pub screen: bool,
}

impl Marks {
    /// Switch one source on or off ("call" or "screen"); false for a name that is not known
    pub fn set(&mut self, kind: &str, active: bool) -> bool {
        match kind {
            "call" => self.call = active,
            "screen" => self.screen = active,
            _ => return false,
        }
        true
    }

    /// Text next to the tray icon; `None` removes it
    pub fn title(&self) -> Option<&'static str> {
        match (self.call, self.screen) {
            (false, false) => None,
            (true, false) => Some("🎙"),
            (false, true) => Some("🖥 Pi"),
            (true, true) => Some("🎙 🖥 Pi"),
        }
    }
}

static MARKS: Mutex<Marks> = Mutex::new(Marks { call: false, screen: false });

/// Switch a source and return all marks as they are now
pub fn update(kind: &str, active: bool) -> Result<Marks, String> {
    let mut marks = MARKS.lock().unwrap_or_else(|e| e.into_inner());
    if marks.set(kind, active) {
        Ok(*marks)
    } else {
        Err(format!("unknown indicator: {kind}"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn marks(call: bool, screen: bool) -> Marks {
        Marks { call, screen }
    }

    #[test]
    fn nothing_on_means_no_title() {
        assert_eq!(Marks::default().title(), None);
    }

    #[test]
    fn each_source_has_its_own_title() {
        assert_eq!(marks(true, false).title(), Some("🎙"));
        assert_eq!(marks(false, true).title(), Some("🖥 Pi"));
    }

    #[test]
    fn both_sources_show_together() {
        assert_eq!(marks(true, true).title(), Some("🎙 🖥 Pi"));
    }

    #[test]
    fn set_switches_one_source_and_keeps_the_other() {
        let mut m = Marks::default();
        assert!(m.set("screen", true));
        assert!(m.set("call", true));
        assert_eq!(m.title(), Some("🎙 🖥 Pi"));
        assert!(m.set("call", false));
        assert_eq!(m, marks(false, true));
        assert!(m.set("screen", false));
        assert_eq!(m.title(), None);
    }

    #[test]
    fn unknown_source_is_refused_and_changes_nothing() {
        let mut m = marks(true, false);
        assert!(!m.set("mic", true));
        assert_eq!(m, marks(true, false));
    }

    #[test]
    fn update_keeps_the_state_between_calls() {
        // the only test that touches the shared state
        assert_eq!(update("call", true).unwrap(), marks(true, false));
        assert_eq!(update("screen", true).unwrap(), marks(true, true));
        assert_eq!(update("call", false).unwrap(), marks(false, true));
        assert!(update("nope", true).is_err());
        assert_eq!(update("screen", false).unwrap(), Marks::default());
    }
}
