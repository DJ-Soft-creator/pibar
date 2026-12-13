#![cfg_attr(not(target_os = "macos"), allow(dead_code))]
//! Double tap on a modifier key (e.g. ⌥ ⌥) as a global hotkey, for two bindings at once: the bar itself
//! (`Binding::Bar`, e.g. 2× ⌘ right) and the one that starts a call (`Binding::Call`, e.g. 2× ⌥ right, spec 2.5).
//! Detection is platform independent and per binding; listening to the keyboard is macOS only (CGEventTap).

use std::sync::Mutex;
use std::time::{Duration, Instant};

const MASK_SHIFT: u64 = 0x0002_0000;
const MASK_CONTROL: u64 = 0x0004_0000;
const MASK_OPTION: u64 = 0x0008_0000;
const MASK_COMMAND: u64 = 0x0010_0000;
const ALL_MODS: u64 = MASK_SHIFT | MASK_CONTROL | MASK_OPTION | MASK_COMMAND;

/// Longest time a key may be held to count as a "tap"
const TAP_MAX: Duration = Duration::from_millis(300);
/// Longest gap between two taps
const GAP_MAX: Duration = Duration::from_millis(450);

#[derive(Clone, Copy, PartialEq, Debug)]
#[repr(u8)]
pub enum TapKey {
    Off = 0,
    Option = 1,
    RightOption = 2,
    Command = 3,
    RightCommand = 4,
    Control = 5,
    Shift = 6,
}

impl TapKey {
    pub fn parse(s: &str) -> TapKey {
        match s {
            "option" => TapKey::Option,
            "rightOption" => TapKey::RightOption,
            "command" => TapKey::Command,
            "rightCommand" => TapKey::RightCommand,
            "control" => TapKey::Control,
            "shift" => TapKey::Shift,
            _ => TapKey::Off,
        }
    }
    /// macOS key codes and flag mask
    fn codes_and_mask(self) -> (&'static [i64], u64) {
        match self {
            TapKey::Off => (&[], 0),
            TapKey::Option => (&[58, 61], MASK_OPTION),
            TapKey::RightOption => (&[61], MASK_OPTION),
            TapKey::Command => (&[55, 54], MASK_COMMAND),
            TapKey::RightCommand => (&[54], MASK_COMMAND),
            TapKey::Control => (&[59, 62], MASK_CONTROL),
            TapKey::Shift => (&[56, 60], MASK_SHIFT),
        }
    }
}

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

    fn index(self) -> usize {
        self as usize
    }
}

static STATUS: Mutex<&'static str> = Mutex::new("off");

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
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

pub fn status() -> &'static str {
    *STATUS.lock().unwrap_or_else(|e| e.into_inner())
}

fn set_status(s: &'static str) {
    *STATUS.lock().unwrap_or_else(|e| e.into_inner()) = s;
}

/// Pure detection logic (testable without a keyboard)
#[derive(Default)]
pub struct Detector {
    down_at: Option<Instant>,
    last_tap: Option<Instant>,
    dirty: bool,
}

impl Detector {
    /// A modifier changed. Returns true when a double tap was detected.
    pub fn on_flags(&mut self, key: TapKey, keycode: i64, flags: u64, now: Instant) -> bool {
        let (codes, mask) = key.codes_and_mask();
        if codes.is_empty() {
            return false;
        }
        if !codes.contains(&keycode) {
            // another modifier key: cancel the sequence
            self.reset();
            return false;
        }
        let pressed = flags & mask != 0;
        let others = flags & (ALL_MODS & !mask) != 0;
        if pressed {
            if others {
                self.reset();
            } else {
                self.down_at = Some(now);
                self.dirty = false;
            }
            return false;
        }
        // released
        let was_tap = matches!(self.down_at, Some(d) if !self.dirty && now.duration_since(d) <= TAP_MAX);
        self.down_at = None;
        if !was_tap {
            self.last_tap = None;
            return false;
        }
        match self.last_tap {
            Some(t) if now.duration_since(t) <= GAP_MAX => {
                self.last_tap = None;
                true
            }
            _ => {
                self.last_tap = Some(now);
                false
            }
        }
    }

    /// A normal key was pressed: no double tap
    pub fn on_key(&mut self) {
        self.reset();
    }

    fn reset(&mut self) {
        self.down_at = None;
        self.last_tap = None;
        self.dirty = true;
    }
}

#[cfg(target_os = "macos")]
mod mac {
    use super::*;
    use core_foundation::runloop::{kCFRunLoopCommonModes, CFRunLoop};
    use core_graphics::event::{
        CGEventTap, CGEventTapLocation, CGEventTapOptions, CGEventTapPlacement, CGEventType, EventField,
    };

    #[link(name = "CoreGraphics", kind = "framework")]
    extern "C" {
        fn CGPreflightListenEventAccess() -> bool;
        fn CGRequestListenEventAccess() -> bool;
    }

    pub fn start<F: Fn(Binding) + Send + 'static>(on_double_tap: F) {
        std::thread::spawn(move || {
            // one detector per binding: a half-done sequence on one key must not count on the other
            let detectors = [Mutex::new(Detector::default()), Mutex::new(Detector::default())];
            let mut asked = false;
            loop {
                // without "Input Monitoring" macOS delivers no keyboard events
                if !unsafe { CGPreflightListenEventAccess() } {
                    set_status("permission");
                    if !asked {
                        asked = true;
                        unsafe { CGRequestListenEventAccess() };
                    }
                    std::thread::sleep(Duration::from_secs(3));
                    continue;
                }
                let tap = CGEventTap::new(
                    CGEventTapLocation::Session,
                    CGEventTapPlacement::TailAppendEventTap,
                    CGEventTapOptions::ListenOnly,
                    vec![CGEventType::FlagsChanged, CGEventType::KeyDown],
                    |_proxy, etype, event| {
                        let bound = super::keys();
                        match etype {
                            CGEventType::FlagsChanged => {
                                let code = event.get_integer_value_field(EventField::KEYBOARD_EVENT_KEYCODE);
                                let flags = event.get_flags().bits();
                                for binding in Binding::ALL {
                                    let mut d = detectors[binding.index()].lock().unwrap_or_else(|e| e.into_inner());
                                    if d.on_flags(bound[binding.index()], code, flags, Instant::now()) {
                                        on_double_tap(binding);
                                    }
                                }
                            }
                            CGEventType::KeyDown => {
                                for d in detectors.iter() {
                                    d.lock().unwrap_or_else(|e| e.into_inner()).on_key();
                                }
                            }
                            _ => {}
                        }
                        None
                    },
                );
                match tap {
                    Ok(tap) => unsafe {
                        let Ok(source) = tap.mach_port.create_runloop_source(0) else {
                            set_status("error");
                            return;
                        };
                        CFRunLoop::get_current().add_source(&source, kCFRunLoopCommonModes);
                        tap.enable();
                        set_status("active");
                        CFRunLoop::run_current();
                        return;
                    },
                    Err(_) => {
                        set_status("permission");
                        std::thread::sleep(Duration::from_secs(3));
                    }
                }
            }
        });
    }
}

/// Start listening (macOS only). The callback runs on the keyboard thread and says which binding fired.
pub fn start<F: Fn(Binding) + Send + 'static>(on_double_tap: F) {
    #[cfg(target_os = "macos")]
    mac::start(on_double_tap);
    #[cfg(not(target_os = "macos"))]
    {
        let _ = on_double_tap;
        set_status("unsupported");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ms(base: Instant, n: u64) -> Instant {
        base + Duration::from_millis(n)
    }

    #[test]
    fn double_tap_option() {
        let mut d = Detector::default();
        let t = Instant::now();
        let k = TapKey::Option;
        assert!(!d.on_flags(k, 58, MASK_OPTION, ms(t, 0)));
        assert!(!d.on_flags(k, 58, 0, ms(t, 80)));
        assert!(!d.on_flags(k, 58, MASK_OPTION, ms(t, 200)));
        assert!(d.on_flags(k, 58, 0, ms(t, 280)));
    }

    #[test]
    fn too_slow() {
        let mut d = Detector::default();
        let t = Instant::now();
        let k = TapKey::Option;
        d.on_flags(k, 58, MASK_OPTION, ms(t, 0));
        d.on_flags(k, 58, 0, ms(t, 80));
        d.on_flags(k, 58, MASK_OPTION, ms(t, 700));
        assert!(!d.on_flags(k, 58, 0, ms(t, 780)));
    }

    #[test]
    fn held_too_long() {
        let mut d = Detector::default();
        let t = Instant::now();
        let k = TapKey::Option;
        d.on_flags(k, 58, MASK_OPTION, ms(t, 0));
        d.on_flags(k, 58, 0, ms(t, 500));
        d.on_flags(k, 58, MASK_OPTION, ms(t, 600));
        assert!(!d.on_flags(k, 58, 0, ms(t, 650)));
    }

    #[test]
    fn key_in_between_cancels() {
        let mut d = Detector::default();
        let t = Instant::now();
        let k = TapKey::Option;
        d.on_flags(k, 58, MASK_OPTION, ms(t, 0));
        d.on_flags(k, 58, 0, ms(t, 80));
        d.on_key(); // e.g. ⌥ used to type a character
        d.on_flags(k, 58, MASK_OPTION, ms(t, 200));
        assert!(!d.on_flags(k, 58, 0, ms(t, 260)));
    }

    #[test]
    fn combo_with_other_modifier_cancels() {
        let mut d = Detector::default();
        let t = Instant::now();
        let k = TapKey::Option;
        d.on_flags(k, 58, MASK_OPTION, ms(t, 0));
        d.on_flags(k, 58, 0, ms(t, 80));
        d.on_flags(k, 58, MASK_OPTION | MASK_COMMAND, ms(t, 200));
        assert!(!d.on_flags(k, 58, MASK_COMMAND, ms(t, 260)));
    }

    #[test]
    fn right_option_only() {
        let mut d = Detector::default();
        let t = Instant::now();
        let k = TapKey::RightOption;
        d.on_flags(k, 58, MASK_OPTION, ms(t, 0));
        d.on_flags(k, 58, 0, ms(t, 80));
        d.on_flags(k, 61, MASK_OPTION, ms(t, 150));
        assert!(!d.on_flags(k, 61, 0, ms(t, 200)), "left + right is not a right double tap");
        d.on_flags(k, 61, MASK_OPTION, ms(t, 300));
        assert!(d.on_flags(k, 61, 0, ms(t, 350)));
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
