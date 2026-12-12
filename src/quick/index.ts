// Quick launcher: floating input bar (window "quick", opened by hotkey from src-tauri/src/quick.rs). This file wires the
// modules: targets.ts (where the message goes), models.ts (preset, model, thinking), attach.ts (screenshot, OCR, files),
// night.ts (night question), submit.ts (send, give back on failure), call.ts (phone), window.ts (size, hint line).
import "./quick.css";
import { invoke } from "@tauri-apps/api/core";
import { emit, listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { api, type Theme } from "../shared/api";
import { setLang, t, translateDom } from "../shared/i18n";
import { applyTheme } from "../shared/theme";
import { normalizeScale } from "../shared/textScale";
import { isRecording, showVoiceButtons, wireVoice } from "../shared/voice";
import { hasAttachments, takeShot, wireAttach } from "./attach";
import { askCollected, collecting, showCollectHints, wireCollect } from "./collect";
import { callActive, cancelCallPrompt, hangUpCall, onCallShortcut, showCallButton, wireCall } from "./call";
import { forgetModelErrors, loadModels, renderPresets } from "./models";
import { $, bar, improveBtn, input, micBtn, sendBtn } from "./state";
import { submit, wireSubmit } from "./submit";
import { loadSessions } from "./lists";
import { onTargetChange, renderTargets, setActiveSession, targetsOpened, tick, wireTargets } from "./targets";
import { fit, showError } from "./window";

// the target decides the preset and the models: whenever it changes, they follow
onTargetChange(() => {
  renderPresets();
  loadModels();
});

async function refresh() {
  const config = await api.getConfig();
  bar.config = config;
  showPinned(config.ui.bar?.pinned === true);
  applyTheme(config.ui.theme);
  // text size chosen in the main window (see src/shared/textScale.ts)
  document.documentElement.style.setProperty("--fs", String(normalizeScale(config.ui.fontScale)));
  showVoiceButtons({ mic: micBtn, improveBtn }, config.voice);
  showCallButton(config.voice);
  showCollectHints();
  askCollected();
  renderTargets();
  // Load sessions in the background (SSH may take a while)
  for (const h of config.hosts) loadSessions(h.id).catch(() => {});
  emit("quick-request-active").catch(() => {});
}

// ---------- Wiring ----------

input.addEventListener("input", fit);
input.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    submit(e.metaKey || e.ctrlKey ? "now" : "enter");
  }
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    e.preventDefault();
    invoke("quick_hide");
  } else if ((e.metaKey || e.ctrlKey) && e.shiftKey && (e.key === "2" || e.code === "Digit2")) {
    e.preventDefault();
    takeShot(false);
  }
});
sendBtn.addEventListener("click", () => submit("now"));

wireVoice({
  input,
  mic: micBtn,
  improveBtn,
  config: async () => (await api.getConfig()).voice,
  onError: showError,
  onText: fit,
  // collecting: what was dictated (with what was typed) becomes a note at once; with an attachment it waits for Send
  onDictated: () => collecting() && !hasAttachments() && void submit("enter"),
});
wireAttach();
wireTargets();
wireSubmit();
wireCollect();
wireCall();

// ---------- Pin ----------

const pinBtn = $("q-pin") as HTMLButtonElement;

function showPinned(on: boolean) {
  bar.pinned = on;
  pinBtn.classList.toggle("pinned", on);
  pinBtn.setAttribute("aria-pressed", String(on));
  pinBtn.title = on
    ? t("Unpin the bar")
    : t("Pin the bar: it stays open when you click elsewhere (Esc or the shortcut still close it)");
}

pinBtn.addEventListener("click", () => {
  showPinned(!bar.pinned);
  api.setBarPinned(bar.pinned).catch((e) => showError(e instanceof Error ? e.message : String(e)));
  input.focus();
});

/** Must the bar stay open although it lost the focus? Pinned, or a call is starting or running (a recording and the
 *  microphone prompt are checked where it is used). Hiding it by hand (Esc, the shortcut) does not end a call. */
function stayOpen(): boolean {
  return bar.pinned || callActive();
}

/** The bar is being opened: settings and lists are loaded again; the call shortcut waits for that */
let opening: Promise<void> = Promise.resolve();

// The call shortcut (double tap, src-tauri/src/doubletap.rs) shows the bar and sends this: hang up or start a call
listen("quick-call", () => void opening.then(onCallShortcut));

listen("quick-show", () => {
  cancelCallPrompt();
  bar.touched = false;
  targetsOpened();
  forgetModelErrors();
  input.focus();
  // a text that a failed send gave back stays as it is; anything else is selected, so typing replaces it
  if (bar.restored) bar.restored = false;
  else input.select();
  opening = refresh().catch(() => {});
  fit();
});
listen<{ hostId: string; path: string | null; title: string } | null>("main-active", (e) =>
  setActiveSession(e.payload),
);

getCurrentWindow()
  .onFocusChanged(({ payload: focused }) => {
    // An open dropdown (target, model, thinking) briefly takes focus from the window: do not close then
    // …and the microphone permission prompt or a running recording must not close the bar either
    const selectOpen = () => document.activeElement?.tagName === "SELECT";
    if (focused) bar.picking = false; // back from the file dialog (also when it was cancelled)
    const stay = () =>
      bar.busy || bar.picking || selectOpen() || isRecording() || micBtn.classList.contains("busy") || stayOpen();
    if (!focused && !stay()) setTimeout(() => !stay() && !document.hasFocus() && invoke("quick_hide"), 120);
  })
  .catch(() => {});

// Colour scheme changed in the main window
listen<Theme>("theme-changed", (e) => applyTheme(e.payload));

// Re-render in the new language when it is changed in the main window
listen("language-changed", () => {
  hangUpCall();
  window.location.reload();
});

// The day or the switch time passes while the bar stays open (pinned): redraw what depends on it
setInterval(tick, 30_000);

api
  .getConfig()
  .then((cfg) => {
    applyTheme(cfg.ui.theme);
    setLang(cfg.ui.language);
    translateDom();
  })
  .finally(() => {
    refresh().catch(() => {});
    fit();
  });
