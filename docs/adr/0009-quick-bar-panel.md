# 0009 – Quick bar as a non-activating panel on macOS

Status: accepted
Date: 2026-12-15

## Context

With another app in full screen the quick bar did not show: macOS gives such an app its own Space and does not put the
ordinary windows of a regular app (one with a Dock icon) into it. The bar opened on the desktop instead.

## Decision

- The bar's window becomes an `NSPanel` that does not activate PiBar, joins every Space and may stand next to a
  full-screen window ([`barpanel.rs`](../../src-tauri/src/barpanel.rs), plugin `tauri-nspanel`, macOS only).
- Not chosen: PiBar as a menu bar app (activation policy "accessory"). It would also do it, but costs the Dock icon
  and the app menu of the main window.

## Consequences

- The bar takes the keyboard while the app below stays the active one; closing the bar leaves that app as it was.
- The bar is shown with [`present`](../../src-tauri/src/barpanel.rs), never with Tauri's `set_focus`: that activates
  PiBar and leaves the full-screen Space.
- A pinned bar is there on every Space.
- The plugin changes the class of Tauri's window at run time and uses a private AppKit selector; after an update of
  Tauri or macOS the bar needs a look. If the change fails, the bar stays a normal window.
