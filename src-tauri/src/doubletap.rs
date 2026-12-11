#![cfg_attr(not(target_os = "macos"), allow(dead_code))]
//! Double tap on a modifier key (e.g. ⌥ ⌥) as a global hotkey, in two independent bindings:
//! the quick bar (ui.doubleTap) and the call shortcut (ui.bar.callTap). Detection is platform independent;
//! listening to the keyboard is macOS only (CGEventTap).

use std::sync::atomic::{AtomicU8, Ordering};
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
    #[cfg_attr(not(target_os = "macos"), allow(dead_code))]
    fn from_u8(v: u8) -> TapKey {
        match v {
            1 => TapKey::Option,
            2 => TapKey::RightOption,
            3 => TapKey::Command,
            4 => TapKey::RightCommand,
            5 => TapKey::Control,
            6 => TapKey::Shift,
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

/// Which of the two bindings was tapped
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Binding {
    /// ui.doubleTap: show or hide the quick bar
    Bar,
    /// ui.bar.callTap: the call shortcut of the quick bar
    Call,
}

static CURRENT: AtomicU8 = AtomicU8::new(0);
static CALL: AtomicU8 = AtomicU8::new(0);
static STATUS: Mutex<&'static str> = Mutex::new("off");

/// Key of the bar binding (ui.doubleTap)
pub fn set_key(key: TapKey) {
    CURRENT.store(key as u8, Ordering::SeqCst);
}

/// Key of the call binding (ui.bar.callTap); "off" = TapKey::Off
pub fn set_call_key(key: TapKey) {
    CALL.store(key as u8, Ordering::SeqCst);
}

/// The keys of both bindings, read on the keyboard thread
#[cfg(target_os = "macos")]
fn keys() -> (TapKey, TapKey) {
    (TapKey::from_u8(CURRENT.load(Ordering::SeqCst)), TapKey::from_u8(CALL.load(Ordering::SeqCst)))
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
            // one detector per binding: both see every event and only the tapped key is their own
            let bar = Mutex::new(Detector::default());
            let call = Mutex::new(Detector::default());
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
                        let (bar_key, call_key) = keys();
                        match etype {
                            CGEventType::FlagsChanged => {
                                let code = event.get_integer_value_field(EventField::KEYBOARD_EVENT_KEYCODE);
                                let flags = event.get_flags().bits();
                                let now = Instant::now();
                                let bar_hit =
                                    bar.lock().unwrap_or_else(|e| e.into_inner()).on_flags(bar_key, code, flags, now);
                                let call_hit =
                                    call.lock().unwrap_or_else(|e| e.into_inner()).on_flags(call_key, code, flags, now);
                                if bar_hit {
                                    on_double_tap(Binding::Bar);
                                }
                                if call_hit {
                                    on_double_tap(Binding::Call);
                                }
                            }
                            CGEventType::KeyDown => {
                                bar.lock().unwrap_or_else(|e| e.into_inner()).on_key();
                                call.lock().unwrap_or_else(|e| e.into_inner()).on_key();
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

/// Start listening (macOS only). The callback runs on the keyboard thread and names the binding that fired.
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

    /// Both bindings run side by side on the same event stream (mac thread): each detector sees every event.
    fn feed(bar: &mut Detector, call: &mut Detector, code: i64, flags: u64, at: Duration) -> (bool, bool) {
        let t = Instant::now();
        let now = ms(t, at.as_millis() as u64);
        let b = bar.on_flags(TapKey::RightCommand, code, flags, now);
        let c = call.on_flags(TapKey::RightOption, code, flags, now);
        (b, c)
    }

    #[test]
    fn double_right_command_only_opens_the_bar() {
        let (mut bar, mut call) = (Detector::default(), Detector::default());
        assert!(!feed(&mut bar, &mut call, 54, MASK_COMMAND, Duration::from_millis(0)).1);
        assert!(!feed(&mut bar, &mut call, 54, 0, Duration::from_millis(80)).1);
        assert!(!feed(&mut bar, &mut call, 54, MASK_COMMAND, Duration::from_millis(200)).1);
        let (b, c) = feed(&mut bar, &mut call, 54, 0, Duration::from_millis(280));
        assert!(b, "2× right ⌘ opens the bar");
        assert!(!c, "the call binding stays quiet");
    }

    #[test]
    fn double_right_option_only_calls() {
        let (mut bar, mut call) = (Detector::default(), Detector::default());
        assert!(!feed(&mut bar, &mut call, 61, MASK_OPTION, Duration::from_millis(0)).0);
        assert!(!feed(&mut bar, &mut call, 61, 0, Duration::from_millis(80)).0);
        assert!(!feed(&mut bar, &mut call, 61, MASK_OPTION, Duration::from_millis(200)).0);
        let (b, c) = feed(&mut bar, &mut call, 61, 0, Duration::from_millis(280));
        assert!(!b, "the bar binding stays quiet");
        assert!(c, "2× right ⌥ is the call");
    }

    #[test]
    fn mixed_keys_do_not_complete_a_tap() {
        let (mut bar, mut call) = (Detector::default(), Detector::default());
        // ⌘ ⌥ ⌘ ⌥ in between: no binding may fire
        for (i, (code, flags)) in
            [(54, MASK_COMMAND), (54, 0), (61, MASK_OPTION), (61, 0), (54, MASK_COMMAND), (54, 0)].iter().enumerate()
        {
            let (b, c) = feed(&mut bar, &mut call, *code, *flags, Duration::from_millis(60 * i as u64));
            assert!(!b && !c);
        }
    }
}
