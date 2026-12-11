// Window height of the quick bar: the text field grows with its content and the window is resized only when its
// height really changes. Extracted from index.ts unchanged; attach.ts and targets.ts call fit() after they show
// or hide a row.
import { invoke } from "@tauri-apps/api/core";
import { input, $ } from "./dom";

let lastHeight = 0;
let lastLen = -1;

/** Grow the text field with its content and resize the window only when its height really changes.
 *  (Resizing on every keystroke made typing stutter and could steal focus on macOS.) */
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
      .catch(() => {});
  });
}
