// The call surfaces of the quick bar (P7): the shared call bar (src/shared/callBar.ts) placed in the bar above
// the input row, the "Start call" fallback button for a start WKWebView blocks without a user gesture (spec
// 2.5, Enter/Space starts it) and the 📞 button in the input row – shown only when dictation is set up, like
// showCallButton in the main window. All DOM, no call logic: the lifecycle lives in call.ts.

import { CallBar } from "../shared/callBar";
import type { CallController } from "../shared/call";
import { t } from "../shared/i18n";
import { soundVolume } from "../shared/notifySound";
import type { CallSurface } from "./call";
import { callBtn, callGoBtn, callStartRow } from "./dom";
import { state } from "./state";

/** Is the 📞 button of the bar shown at all? Only with dictation set up – without it no call can run (P2 rule) */
export function callBtnVisible(): boolean {
  const voice = state.config?.voice;
  return !!voice && voice.stt.provider !== "off";
}

/** The 📞 button: hidden without dictation, "on" while a call runs, and it hangs up while one runs */
export function renderCallBtn(running: boolean) {
  callBtn.hidden = !callBtnVisible();
  callBtn.classList.toggle("on", running);
  callBtn.setAttribute("aria-pressed", String(running));
  callBtn.title = running ? t("Hang up") : t("Call: talk with the target session");
}

/** The real call bar surface: the shared CallBar above the bar's input row (like the main window's composer) */
export function createCallSurface(ctrl: CallController, onHangUp: () => void): CallSurface {
  const bar = new CallBar(ctrl, onHangUp, { soundVolume: () => soundVolume(state.config?.ui.notifySoundVolume) });
  return {
    el: bar.el,
    update: () => bar.update(),
    ask: (text) => bar.ask(text),
    dispose: () => bar.dispose(),
  };
}

/** Show or hide the "Start call" fallback button; shown, it gets the focus so Enter and Space start it */
export function renderCallFallback(show: boolean) {
  callStartRow.hidden = !show;
  if (show) callGoBtn.focus();
}

function editable(el: EventTarget | null): boolean {
  const e = el as HTMLElement | null;
  return !!e && (e.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(e.tagName));
}

/**
 * Enter or Space starts the blocked call (spec 2.5) – in front of the input's own handler (capture), so the
 * Enter does not send the message as well. Space only outside a text field, where it would type a character.
 */
export function wireCallKeys(isShown: () => boolean, go: () => void) {
  const onKey = (e: KeyboardEvent) => {
    if (!isShown()) return;
    if (e.key === "Enter" && !e.isComposing) {
      e.preventDefault();
      e.stopPropagation();
      go();
    } else if (e.key === " " && !editable(e.target)) {
      e.preventDefault();
      e.stopPropagation();
      go();
    }
  };
  document.addEventListener("keydown", onKey, true);
}
