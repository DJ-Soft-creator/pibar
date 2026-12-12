// Size and hint line of the quick bar: grows the text field with its content and resizes the window only when the
// height really changes; short errors and notes in the hint line.
import { invoke } from "@tauri-apps/api/core";
import { translateDom } from "../shared/i18n";
import { $, input } from "./state";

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

/** Short message in the hint line of the bar (red for an error); it goes back to the usual hint after a while */
let hintTimer = 0;
function showHint(msg: string, err: boolean) {
  const hint = document.querySelector<HTMLElement>(".qhint")!;
  hint.textContent = msg;
  hint.title = msg;
  hint.classList.toggle("err", err);
  clearTimeout(hintTimer);
  hintTimer = window.setTimeout(() => {
    hint.classList.remove("err");
    hint.title = "";
    translateDom(hint.parentElement!);
  }, 8000);
}

export const showError = (msg: string) => showHint(msg, true);
export const showNote = (msg: string) => showHint(msg, false);
