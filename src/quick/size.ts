// Growing the bar's text field with its content and asking Rust for the new window height (quick_resize).
// The window is only resized when its height really changes: resizing on every keystroke made typing stutter and
// could steal the focus on macOS. The last measured height and length are kept here, nothing else.

import { invoke } from "@tauri-apps/api/core";
import { $, input } from "./dom";

let lastHeight = 0;
let lastLen = -1;

/**
 * Grow the text field with its content and resize the window only when its height really changes. A broken
 * `quick_resize` is reported, not swallowed (rule 2b).
 */
export function fit() {
  const len = input.value.length;
  if (len < lastLen || len === 0) {
    // text got shorter: measure from scratch so the field can shrink again
    input.style.height = "auto";
    input.style.height = `${Math.min(input.scrollHeight, 160)}px`;
  } else if (input.scrollHeight > input.clientHeight + 1) {
    // text overflows: grow (no collapse in between, so no jumping)
    input.style.height = `${Math.min(input.scrollHeight, 160)}px`;
  }
  lastLen = len;
  requestAnimationFrame(() => {
    const height = Math.ceil($("qbar").getBoundingClientRect().bottom + 18);
    if (Math.abs(height - lastHeight) < 2) return;
    lastHeight = height;
    const hadFocus = document.activeElement === input;
    invoke("quick_resize", { height })
      .then(() => hadFocus && document.activeElement !== input && input.focus())
      .catch((e) => console.warn("quick_resize failed", e));
  });
}
