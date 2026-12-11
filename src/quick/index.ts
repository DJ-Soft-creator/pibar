// Quick launcher: floating input bar (window "quick", opened by hotkey from src-tauri/src/quick.rs). This module
// only wires the bar together and sends: the target and its preselection live in targets.ts, preset/model/thinking
// in models.ts, screenshot/OCR/files in attach.ts, the call in call.ts, the collecting store in collect.ts, the shared values in state.ts and dom.ts,
// the window height in size.ts. 📌 pins the bar (ui.bar.pinned): stayOpen() also keeps it open while a call or a
// recording runs (spec 2.5); Esc and the bar shortcut hide it in any case – and never end a call.
import "./quick.css";
import { invoke } from "@tauri-apps/api/core";
import { emit, listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { api, QuickSubmit, Theme } from "../shared/api";
import { barStaysOpen } from "../shared/barCall";
import { setLang, t, translateDom } from "../shared/i18n";
import { splitModelKey } from "../shared/presets";
import { applyTheme } from "../shared/theme";
import { normalizeScale } from "../shared/textScale";
import { isRecording, showVoiceButtons, wireVoice } from "../shared/voice";
import { clearAttachment, hasAttachment, renderFiles, runOcr, takeShot, wireAttach } from "./attach";
import { barShowing, callRunning, onBarShown, renderCallButton, wireCall } from "./call";
import { collectEnabled, collectEntry, onDictated, sendNow, wireCollect } from "./collect";
import { effortSel, improveBtn, input, micBtn, pinBtn, sendBtn, showError, store } from "./dom";
import {
  currentPreset,
  loadModels,
  renderEffort,
  renderModels,
  renderPresets,
  resetModelErrors,
  selectedModel,
} from "./models";
import { applyBarTarget, renderTargets, resolveTarget, syncSendLock, wireTargets } from "./targets";
import { bar, K, rememberSent, S, shot } from "./state";
import { fit } from "./size";
import type { QuickSentLike } from "../shared/barPick";

/** 📌 pinned (ui.bar.pinned): the bar stays open when the window loses focus – and never while a call or a
 *  recording runs, pinned or not (spec 2.5) */
function stayOpen(): boolean {
  return barStaysOpen({ pinned: S.pinned, callRunning: callRunning(), recording: isRecording() });
}

/** Hide the bar on purpose (Esc, shortcut): pinning does not keep it open */
async function hideBar() {
  await invoke("quick_hide");
}

function renderPin() {
  pinBtn.classList.toggle("on", S.pinned);
  pinBtn.title = S.pinned ? t("Unpin the bar") : t("Pin the bar: it stays open when you switch to another window");
}

/** 📌: remember the pin state in ui.bar.pinned */
async function setPinned(on: boolean) {
  S.pinned = on;
  renderPin();
  try {
    const cfg = await api.getConfig();
    const cfgBar = bar();
    cfg.ui.bar = { ...cfgBar, pinned: on };
    await api.saveConfig(cfg);
  } catch {
    /* the bar keeps its state in memory only */
  }
}

// ---------- Send ----------

async function submit() {
  const text = input.value.trim();
  if (!text && !hasAttachment()) return;
  const target = resolveTarget();
  if (!target) return; // pick mode without a chosen session: sending is locked
  sendBtn.disabled = true;
  try {
    let ocr: string | null = null;
    if (shot.capture && shot.mode !== "image") ocr = await runOcr();
    const images =
      shot.capture && shot.mode !== "ocr" ? [{ data: shot.capture.data, mimeType: shot.capture.mimeType }] : [];
    for (const f of shot.files) if (f.kind === "image") images.push({ data: f.data, mimeType: f.mimeType });
    const texts = shot.files.flatMap((f) => (f.kind === "text" ? [{ name: f.name, text: f.text }] : []));
    const preset = currentPreset();
    const m = preset ? null : selectedModel();
    if (m) {
      const key = `${m.provider}/${m.id}`;
      const recent = [key, ...(store(K.recent) ?? "").split("\n").filter((k) => k && k !== key)].slice(0, 5);
      store(K.recent, recent.join("\n"));
    }
    const payload: QuickSubmit = {
      target,
      model: preset ? splitModelKey(preset.model) : m ? { provider: m.provider, id: m.id } : null,
      thinking: (preset ? preset.thinking : effortSel.value) || null,
      preset: preset?.id ?? null,
      text: text || (shot.capture ? t("Have a look at the screenshot.") : t("Have a look at the attached files.")),
      images,
      files: texts,
      ocr,
    };
    await emit("quick-submit", payload);
    input.value = "";
    shot.files = [];
    renderFiles();
    clearAttachment();
    await hideBar();
  } finally {
    syncSendLock(); // the pick mode locks it again when nothing is chosen
  }
}

// ---------- Wiring ----------

input.addEventListener("input", fit);
input.addEventListener("keydown", (e) => {
  if (e.key !== "Enter" || e.isComposing) return;
  if ((e.metaKey || e.ctrlKey) && !e.shiftKey) {
    // ⌘Enter: this target's collection plus this text go out immediately (spec 2.6)
    e.preventDefault();
    void sendNow();
    return;
  }
  if (e.shiftKey) return; // ⇧Enter: new line
  e.preventDefault();
  // collecting store (spec 2.6): Enter puts the text in as an entry; a message with attachment sends at once
  if (collectEnabled() && !hasAttachment()) void collectEntry();
  else void submit();
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    e.preventDefault();
    void hideBar();
  } else if ((e.metaKey || e.ctrlKey) && e.shiftKey && (e.key === "2" || e.code === "Digit2")) {
    e.preventDefault();
    void takeShot(false);
  }
});
sendBtn.addEventListener("click", submit);

wireVoice({
  input,
  mic: micBtn,
  improveBtn,
  config: async () => (await api.getConfig()).voice,
  onError: showError,
  onText: fit,
  onDictated,
});
pinBtn.addEventListener("click", () => void setPinned(!S.pinned));
wireTargets();
wireAttach();
wireCall();
wireCollect();

/** The target list changed (sessions arrived, the active session, a send): list, presets and models again */
function rerenderTargets() {
  renderTargets();
  renderPresets();
  loadModels();
  renderModels();
}

/** Everything the bar shows when it opens: config, sessions, the configured target and the night question */
async function refresh() {
  const cfg = await api.getConfig();
  S.config = cfg;
  applyTheme(cfg.ui.theme);
  // text size chosen in the main window (see src/shared/textScale.ts)
  document.documentElement.style.setProperty("--fs", String(normalizeScale(cfg.ui.fontScale)));
  showVoiceButtons({ mic: micBtn, improveBtn }, cfg.voice);
  renderCallButton();
  S.pinned = bar().pinned;
  renderPin();
  applyBarTarget();
  renderPresets();
  loadModels();
  renderModels();
  renderEffort();
  // Load sessions in the background (SSH may take a while): they fill the session groups and the night question
  for (const h of cfg.hosts) {
    api
      .listSessions(h.id)
      .then((list) => {
        S.sessions.set(h.id, list);
        rerenderTargets();
      })
      .catch(() => {});
  }
  emit("quick-request-active").catch(() => {});
}

listen("quick-show", () => {
  S.touched = false;
  resetModelErrors();
  input.focus();
  input.select();
  // a call shortcut may arrive while the bar is still loading: it starts once the target list is there
  barShowing();
  refresh().then(onBarShown, onBarShown);
  fit();
});
listen<QuickSentLike | null>("quick-sent", (e) => {
  // the main window tells the bar which session the send went to: its "last" target (spec 2.3)
  rememberSent(e.payload ?? null);
  rerenderTargets();
});
listen<{ hostId: string; path: string | null; title: string } | null>("main-active", (e) => {
  S.active = e.payload;
  rerenderTargets();
});

getCurrentWindow()
  .onFocusChanged(({ payload: focused }) => {
    // An open dropdown (target, model, thinking) briefly takes focus from the window: do not close then
    // …and the microphone permission prompt or a running recording must not close the bar either
    const selectOpen = () => document.activeElement?.tagName === "SELECT";
    if (focused) S.picking = false; // back from the file dialog (also when it was cancelled)
    const stay = () =>
      S.busy || S.picking || selectOpen() || isRecording() || micBtn.classList.contains("busy") || stayOpen();
    if (!focused && !stay()) setTimeout(() => !stay() && !document.hasFocus() && void hideBar(), 120);
  })
  .catch(() => {});

// Colour scheme changed in the main window
listen<Theme>("theme-changed", (e) => applyTheme(e.payload));

// Re-render in the new language when it is changed in the main window
listen("language-changed", () => window.location.reload());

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
