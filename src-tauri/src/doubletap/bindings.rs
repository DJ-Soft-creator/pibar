//! The Belegung of the double tap: which of the two bindings (the bar, `Binding::Bar`, or the call that starts
//! with it, `Binding::Call`, spec 2.5) listens for which key. The key state sits behind one lock for both, so a
//! settings change and the keyboard thread can never see or write a half-changed pair (`set_pair`). The detection
//! itself (`Detector`, `TapKey`) lives in `doubletap.rs`.

use std::sync::Mutex;

use super::lock;
use super::TapKey;

/// Which of the two bindings a double tap belongs to
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Binding {
    /// The quick bar itself (toggle)
    Bar,
    /// The double tap that starts or stops a call (spec 2.5)
    Call,
}

impl Binding {
    pub const ALL: [Binding; 2] = [Binding::Bar, Binding::Call];

    pub(crate) fn index(self) -> usize {
        self as usize
    }
}

/// The key each binding listens for. One lock for both, so a change of the settings and a read of the keyboard
/// thread can never see or write a pair that was never set (`set_pair`). Tests use their own instance.
pub struct Keys(Mutex<[TapKey; 2]>);

impl Keys {
    const fn new() -> Self {
        Keys(Mutex::new([TapKey::Off, TapKey::Off]))
    }

    /// Remember the key one binding listens for (a settings change)
    pub fn set(&self, binding: Binding, key: TapKey) {
        lock(&self.0)[binding.index()] = key;
    }

    /// Both bindings at once, as at start-up: written under one lock, so no half-changed pair is ever visible
    pub fn set_pair(&self, bar: TapKey, call: TapKey) {
        let mut keys = lock(&self.0);
        keys[Binding::Bar.index()] = bar;
        keys[Binding::Call.index()] = call;
    }

    /// Both keys as the keyboard thread reads them (one read per event)
    pub fn all(&self) -> [TapKey; 2] {
        *lock(&self.0)
    }
}

static KEYS: Keys = Keys::new();

/// Remember the key one binding listens for (settings change)
pub fn set_key(binding: Binding, key: TapKey) {
    KEYS.set(binding, key);
}

/// Both bindings at once (start-up)
pub fn set_pair(bar: TapKey, call: TapKey) {
    KEYS.set_pair(bar, call);
}

/// Both keys as the keyboard thread reads them (one read per event)
pub fn keys() -> [TapKey; 2] {
    KEYS.all()
}

#[cfg(test)]
mod tests {
    use std::time::{Duration, Instant};

    use super::super::{Detector, MASK_COMMAND, MASK_OPTION};
    use super::*;

    fn ms(base: Instant, n: u64) -> Instant {
        base + Duration::from_millis(n)
    }

    /// Both bindings bound at the same time: one keyboard event feeds both detectors (as the CGEventTap
    /// callback does). 2× ⌘ right fires the bar, 2× ⌥ right the call, and a mix of the two keys fires neither.
    #[test]
    fn two_bindings_fire_only_their_own_key() {
        let t = Instant::now();
        let mut d = [Detector::default(), Detector::default()];
        let (k_bar, k_call) = (TapKey::RightCommand, TapKey::RightOption);
        // One modifier event (press or release), as the keyboard thread sees it: every binding is fed with
        // its own key and the event's keycode and flags. Returns the binding that fired, if any.
        let mut ev = |at: u64, code: i64, mask: u64| -> Option<Binding> {
            let mut hit = None;
            for (i, b) in Binding::ALL.into_iter().enumerate() {
                let bound = if b == Binding::Bar { k_bar } else { k_call };
                if d[i].on_flags(bound, code, mask, ms(t, at)) {
                    hit = Some(b);
                }
            }
            hit
        };
        // 2× ⌘ right → the bar only
        assert_eq!(ev(0, 54, MASK_COMMAND), None);
        assert_eq!(ev(80, 54, 0), None);
        assert_eq!(ev(200, 54, MASK_COMMAND), None);
        assert_eq!(ev(280, 54, 0), Some(Binding::Bar));
        // 2× ⌥ right → the call only (the bar's sequence was cancelled by the other key code in between)
        assert_eq!(ev(400, 61, MASK_OPTION), None);
        assert_eq!(ev(480, 61, 0), None);
        assert_eq!(ev(600, 61, MASK_OPTION), None);
        assert_eq!(ev(680, 61, 0), Some(Binding::Call));
        // a mix: ⌥ right between two ⌘ right taps is no double tap of either
        assert_eq!(ev(1000, 54, MASK_COMMAND), None);
        assert_eq!(ev(1080, 54, 0), None);
        assert_eq!(ev(1150, 61, MASK_OPTION), None);
        assert_eq!(ev(1230, 61, 0), None);
        assert_eq!(ev(1300, 54, MASK_COMMAND), None);
        assert_eq!(ev(1380, 54, 0), None, "⌥ in between is no ⌘ double tap");
    }

    /// A key change on one binding must not touch the other (the settings change one at a time).
    #[test]
    fn one_binding_change_keeps_the_other() {
        let keys = Keys::new();
        keys.set_pair(TapKey::RightCommand, TapKey::RightOption);
        keys.set(Binding::Bar, TapKey::Command);
        let seen = keys.all();
        assert_eq!(seen[Binding::Bar.index()], TapKey::Command);
        assert_eq!(seen[Binding::Call.index()], TapKey::RightOption);
    }

    /// Concurrency: `set_pair` writes both keys under one lock, so a reader never sees a pair that was never
    /// set (half of one change and half of another).
    #[test]
    fn both_keys_are_written_together() {
        use std::sync::atomic::{AtomicBool, Ordering};
        let pairs = [
            (TapKey::RightCommand, TapKey::RightOption),
            (TapKey::Option, TapKey::Command),
            (TapKey::Control, TapKey::Off),
            (TapKey::Off, TapKey::Shift),
        ];
        let keys = Keys::new();
        keys.set_pair(pairs[0].0, pairs[0].1);
        let whole = std::sync::Arc::new(AtomicBool::new(true));
        let pairs = std::sync::Arc::new(pairs);
        let keys_ref = std::sync::Arc::new(keys);
        let threads: Vec<_> = (0..8)
            .map(|i| {
                let pair = pairs[i % pairs.len()];
                let pairs = pairs.clone();
                let whole = whole.clone();
                let keys = keys_ref.clone();
                std::thread::spawn(move || {
                    for _ in 0..200 {
                        keys.set_pair(pair.0, pair.1);
                        let seen = keys.all();
                        if !pairs.iter().any(|p| [p.0, p.1] == seen) {
                            whole.store(false, Ordering::SeqCst);
                        }
                    }
                })
            })
            .collect();
        for th in threads {
            th.join().unwrap();
        }
        assert!(whole.load(Ordering::SeqCst), "a half-changed pair was visible");
    }
}
