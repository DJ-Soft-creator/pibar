//! The accessibility interface of macOS (AXUIElement) as a small safe wrapper: attributes, actions, frame and window
//! number of one element of an app. Used by apps/mac.rs (looking) and apps/act.rs (acting).

use super::{one_line, Rect};
use core_foundation::array::{CFArray, CFArrayRef};
use core_foundation::base::{CFType, CFTypeRef, TCFType};
use core_foundation::boolean::CFBoolean;
use core_foundation::dictionary::{CFDictionary, CFDictionaryRef};
use core_foundation::number::CFNumber;
use core_foundation::string::{CFString, CFStringRef};
use core_graphics::geometry::{CGPoint, CGSize};
use std::ffi::c_void;
use std::sync::OnceLock;

type AxRef = *const c_void;
const AX_OK: i32 = 0;
/// The app did not answer in time: typical for a press that opened a dialog, the press itself arrived
const AX_CANNOT_COMPLETE: i32 = -25204;
const AX_POINT: u32 = 1;
const AX_SIZE: u32 = 2;

#[link(name = "ApplicationServices", kind = "framework")]
extern "C" {
    fn AXIsProcessTrustedWithOptions(options: CFDictionaryRef) -> u8;
    fn AXUIElementCreateApplication(pid: i32) -> AxRef;
    fn AXUIElementCreateSystemWide() -> AxRef;
    fn AXUIElementCopyAttributeValue(el: AxRef, attr: CFStringRef, value: *mut CFTypeRef) -> i32;
    fn AXUIElementSetAttributeValue(el: AxRef, attr: CFStringRef, value: CFTypeRef) -> i32;
    fn AXUIElementIsAttributeSettable(el: AxRef, attr: CFStringRef, settable: *mut u8) -> i32;
    fn AXUIElementCopyActionNames(el: AxRef, names: *mut CFArrayRef) -> i32;
    fn AXUIElementPerformAction(el: AxRef, action: CFStringRef) -> i32;
    fn AXUIElementSetMessagingTimeout(el: AxRef, seconds: f32) -> i32;
    fn AXValueGetValue(value: CFTypeRef, kind: u32, out: *mut c_void) -> u8;
}

/// Is PiBar allowed to operate other apps? `prompt` lets macOS ask the user
pub fn trusted(prompt: bool) -> bool {
    let key = CFString::from_static_string("AXTrustedCheckOptionPrompt");
    let options = CFDictionary::from_CFType_pairs(&[(key.as_CFType(), CFBoolean::from(prompt).as_CFType())]);
    // SAFETY: a valid dictionary that lives through the call
    unsafe { AXIsProcessTrustedWithOptions(options.as_concrete_TypeRef()) != 0 }
}

/// One element of an app (window, button, …)
#[derive(Clone)]
pub struct Ax(CFType);

// SAFETY: an AXUIElement is an immutable token (process + identifier); its functions may be called from any thread
unsafe impl Send for Ax {}

impl Ax {
    pub fn app(pid: i32) -> Ax {
        static TIMEOUT: OnceLock<()> = OnceLock::new();
        // SAFETY: both functions return a new element (create rule)
        unsafe {
            // a hanging app must not block PiBar: on the system-wide element the limit counts for all elements
            TIMEOUT.get_or_init(|| {
                let all = Ax(CFType::wrap_under_create_rule(AXUIElementCreateSystemWide()));
                AXUIElementSetMessagingTimeout(all.raw(), 1.5);
            });
            Ax(CFType::wrap_under_create_rule(AXUIElementCreateApplication(pid)))
        }
    }

    fn raw(&self) -> AxRef {
        self.0.as_CFTypeRef()
    }

    pub fn attr(&self, name: &str) -> Option<CFType> {
        let mut out: CFTypeRef = std::ptr::null();
        let key = CFString::new(name);
        // SAFETY: on success `out` holds a value we own (copy rule)
        unsafe {
            let err = AXUIElementCopyAttributeValue(self.raw(), key.as_concrete_TypeRef(), &mut out);
            (err == AX_OK && !out.is_null()).then(|| CFType::wrap_under_create_rule(out))
        }
    }

    pub fn element(&self, name: &str) -> Option<Ax> {
        self.attr(name).map(Ax)
    }

    pub fn text(&self, name: &str) -> String {
        self.attr(name).and_then(|v| v.downcast::<CFString>()).map(|s| s.to_string()).unwrap_or_default()
    }

    pub fn flag(&self, name: &str) -> Option<bool> {
        self.attr(name).and_then(|v| v.downcast::<CFBoolean>()).map(bool::from)
    }

    pub fn number(&self, name: &str) -> Option<f64> {
        self.attr(name).and_then(|v| v.downcast::<CFNumber>()).and_then(|n| n.to_f64())
    }

    pub fn elements(&self, name: &str) -> Vec<Ax> {
        let Some(list) = self.attr(name).and_then(|v| v.downcast::<CFArray>()) else { return vec![] };
        list.get_all_values()
            .into_iter()
            .filter(|p| !p.is_null())
            // SAFETY: the array holds CF objects; each is retained for its own wrapper
            .map(|p| unsafe { Ax(CFType::wrap_under_get_rule(p)) })
            .collect()
    }

    pub fn role(&self) -> String {
        self.text("AXRole")
    }

    pub fn secure(&self) -> bool {
        self.text("AXSubrole") == "AXSecureTextField"
    }

    pub fn frame(&self) -> Option<Rect> {
        let (pos, size) = (self.attr("AXPosition")?, self.attr("AXSize")?);
        let mut p = CGPoint::new(0.0, 0.0);
        let mut s = CGSize::new(0.0, 0.0);
        // SAFETY: the kinds match the structs the values are written to; a value of another kind returns false
        let ok = unsafe {
            AXValueGetValue(pos.as_CFTypeRef(), AX_POINT, (&mut p as *mut CGPoint).cast()) != 0
                && AXValueGetValue(size.as_CFTypeRef(), AX_SIZE, (&mut s as *mut CGSize).cast()) != 0
        };
        ok.then_some(Rect { x: p.x, y: p.y, w: s.width, h: s.height })
    }

    pub fn settable(&self, name: &str) -> bool {
        let mut out = 0u8;
        let key = CFString::new(name);
        // SAFETY: plain out parameter
        unsafe { AXUIElementIsAttributeSettable(self.raw(), key.as_concrete_TypeRef(), &mut out) == AX_OK && out != 0 }
    }

    pub fn set(&self, name: &str, value: &CFType) -> bool {
        let key = CFString::new(name);
        // SAFETY: both arguments live through the call
        unsafe { AXUIElementSetAttributeValue(self.raw(), key.as_concrete_TypeRef(), value.as_CFTypeRef()) == AX_OK }
    }

    pub fn set_true(&self, name: &str) -> bool {
        self.settable(name) && self.set(name, &CFBoolean::true_value().as_CFType())
    }

    pub fn can(&self, action: &str) -> bool {
        let mut out: CFArrayRef = std::ptr::null();
        // SAFETY: on success `out` is an array we own (copy rule) that holds strings
        let names: Vec<String> = unsafe {
            if AXUIElementCopyActionNames(self.raw(), &mut out) != AX_OK || out.is_null() {
                return false;
            }
            CFArray::<CFString>::wrap_under_create_rule(out).iter().map(|s| s.to_string()).collect()
        };
        names.iter().any(|n| n == action)
    }

    /// Perform an action; true = the app took it (also when it did not answer in time, see AX_CANNOT_COMPLETE)
    pub fn perform(&self, action: &str) -> bool {
        let name = CFString::new(action);
        // SAFETY: both arguments live through the call
        let err = unsafe { AXUIElementPerformAction(self.raw(), name.as_concrete_TypeRef()) };
        err == AX_OK || err == AX_CANNOT_COMPLETE
    }

    /// Number of the window for a screenshot. There is no public way from an element to it; the private function is
    /// looked up at runtime, so a missing symbol only means "not found"
    pub fn window_id(&self) -> Option<u32> {
        type GetWindow = unsafe extern "C" fn(AxRef, *mut u32) -> i32;
        static GET: OnceLock<Option<GetWindow>> = OnceLock::new();
        let get = (*GET.get_or_init(|| unsafe {
            let sym = libc::dlsym(libc::RTLD_DEFAULT, c"_AXUIElementGetWindow".as_ptr());
            // SAFETY: the signature is the one macOS has used since 10.x
            (!sym.is_null()).then(|| std::mem::transmute::<*mut c_void, GetWindow>(sym))
        }))?;
        let mut id = 0u32;
        // SAFETY: plain out parameter
        (unsafe { get(self.raw(), &mut id) } == AX_OK && id != 0).then_some(id)
    }

    /// What the element is called: title, description, text, placeholder
    pub fn label(&self, secure: bool) -> String {
        for name in ["AXTitle", "AXDescription", "AXValue", "AXPlaceholderValue", "AXHelp"] {
            if secure && name == "AXValue" {
                continue;
            }
            let s = one_line(&self.text(name), 100);
            if !s.is_empty() {
                return s;
            }
        }
        String::new()
    }

    /// The element or one of its next parents that can be selected (a row, a file)
    pub fn selectable(&self) -> Option<Ax> {
        let mut el = self.clone();
        for _ in 0..4 {
            if el.role() == "AXWindow" {
                return None;
            }
            if el.settable("AXSelected") {
                return Some(el);
            }
            el = el.element("AXParent")?;
        }
        None
    }
}
