// Quick launcher: the floating input bar (window "quick", opened by hotkey from src-tauri/src/quick.rs). This file
// only wires: it creates the picker (pick.ts), draws the bar from its plan (targets.ts, models.ts) and sends.
// The target and the night question are worked out in pick.ts with src/shared/barPick.ts, the elements and the
// hint line live in dom.ts, the sizing in size.ts and the screenshot/OCR/files in attach.ts.
//
// A send carries `kind: "bar"` with the journal day (spec 2.3): the main window knows the open tabs, the
// placeholders and the settings and resolves it there (src/main/quickBridge.ts). The latch in `submit` keeps two
// sends from going out at once, and nothing is cleared before the message is really away (rule 2a/2b).
import "./quick.css";
import { invoke } from "@tauri-apps/api/core";
import { emit, listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { api, type Theme } from "../shared/api";
import type { QuickSent } from "../main/quickBridge";
import { cleanBar } from "../shared/barTarget";
import { errMsg } from "../shared/dom";
import { setLang, t, translateDom } from "../shared/i18n";
import { splitModelKey } from "../shared/presets";
import { applyTheme } from "../shared/theme";
import { normalizeScale } from "../shared/textScale";
import { isRecording, showVoiceButtons, wireVoice } from "../shared/voice";
import { clearAttachment, renderFiles, runOcr, takeShot, wireAttach } from "./attach";
import {
  RECENT_MODELS,
  effortSel,
  input,
  improveBtn,
  micBtn,
  pinBtn,
  readStore,
  sendBtn,
  showError,
  writeStore,
} from "./dom";
import { focusHandler } from "./focus";
import { currentPreset, loadModels, renderPresets, retryModels, selectedModel, wireModels } from "./models";
import { createPicker } from "./pick";
import { createSender, type SendParts } from "./send";
import { state } from "./state";
import { renderNight, renderSend, renderSwitch, renderTarget, wireTargets } from "./targets";
import { fit } from "./size";

/**
 * Draw the whole bar from what the picker says: the theme and text size, the target, the ⇄ switch, the night
 * question, the send button and the model dropdowns.
 */
function redraw() {
  applyLook();
  const plan = picker.plan();
  renderTarget(plan);
  renderSwitch(plan);
  renderNight(plan);
  renderSend(plan);
  renderPresets(plan);
  renderPin(cleanBar(state.config?.ui.bar).pinned);
  loadModels(plan);
  // the night question and the files change the height of the bar, so it is measured again
  fit();
}

/** Theme, text size and the voice buttons of the settings (the bar reads them from the main window) */
function applyLook() {
  const cfg = state.config;
  if (!cfg) return;
  applyTheme(cfg.ui.theme);
  // text size chosen in the main window (see src/shared/textScale.ts)
  document.documentElement.style.setProperty("--fs", String(normalizeScale(cfg.ui.fontScale)));
  showVoiceButtons({ mic: micBtn, improveBtn }, cfg.voice);
}

const picker = createPicker({
  config: () => api.getConfig(),
  list: (hostId) => api.listSessions(hostId),
  redraw,
  note: showError,
  readNight: (night) => readStore(night) ?? "",
  writeNight: (night, answer) => writeStore(night, answer), // strict: a storage that cannot keep it throws
  now: () => new Date(),
});

/** The bar opens: everything of the previous opening is refreshed; a failure is shown and reaches the caller */
async function open() {
  try {
    await picker.open();
  } catch (e) {
    showError(errMsg(e)); // rule 2b: a settings or session list that cannot be read is never a silent "empty"
    throw e;
  }
}

/** Hide the bar; a broken `quick_hide` is shown, not swallowed */
async function hide() {
  try {
    await invoke("quick_hide");
  } catch (e) {
    showError(errMsg(e));
  }
}

// ---------- Send ----------

/**
 * What the bar holds: the typed text, the screenshot (with its OCR when it goes as text), the attached files and
 * the model choice. An OCR that fails throws – the send is then not half-done (rule 2b).
 */
async function gather(): Promise<SendParts> {
  const text = input.value.trim();
  let ocr: string | null = null;
  if (state.capture && state.mode !== "image") ocr = await runOcr();
  const images =
    state.capture && state.mode !== "ocr" ? [{ data: state.capture.data, mimeType: state.capture.mimeType }] : [];
  for (const f of state.files) if (f.kind === "image") images.push({ data: f.data, mimeType: f.mimeType });
  const texts = state.files.flatMap((f) => (f.kind === "text" ? [{ name: f.name, text: f.text }] : []));
  const preset = currentPreset();
  const m = preset ? null : selectedModel();
  if (m) {
    const key = `${m.provider}/${m.id}`;
    const recent = [key, ...(readStore(RECENT_MODELS) ?? "").split("\n").filter((k) => k && k !== key)].slice(0, 5);
    writeStore(RECENT_MODELS, recent.join("\n"));
  }
  return {
    anything: !!text || !!state.capture || state.files.length > 0,
    text: text || (state.capture ? t("Have a look at the screenshot.") : t("Have a look at the attached files.")),
    images,
    files: texts,
    ocr,
    choice: {
      model: preset ? splitModelKey(preset.model) : m ? { provider: m.provider, id: m.id } : null,
      thinking: (preset ? preset.thinking : effortSel.value) || null,
      preset: preset?.id ?? null,
    },
  };
}

/** Once the message is away the bar is cleared; a send that failed leaves everything as it was (rule 2a) */
async function done() {
  input.value = "";
  state.files = [];
  renderFiles();
  clearAttachment();
  fit();
  await hide();
}

const submit = createSender({
  plan: () => picker.plan(),
  gather,
  emit: (payload) => emit("quick-submit", payload),
  done,
  note: showError,
});

/** Send, and keep the send button in step with what the bar can do */
async function send() {
  sendBtn.disabled = true;
  try {
    await submit();
  } catch (e) {
    // send showed the error itself; the log keeps the rejection from becoming an unhandled one
    console.warn("quick send failed", e);
  } finally {
    sendBtn.disabled = !!picker.plan().blocked;
  }
}

// ---------- Wiring ----------

input.addEventListener("input", fit);
input.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    // submit showed the error itself; the log keeps the rejection from becoming an unhandled one
    void send();
  }
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    e.preventDefault();
    void hide();
  } else if ((e.metaKey || e.ctrlKey) && e.shiftKey && (e.key === "2" || e.code === "Digit2")) {
    e.preventDefault();
    void takeShot(false);
  }
});
sendBtn.addEventListener("click", () => void send());

wireVoice({
  input,
  mic: micBtn,
  improveBtn,
  config: async () => (await api.getConfig()).voice,
  onError: showError,
  onText: fit,
});
wireAttach((full) => void takeShot(full));
wireModels(redraw);
wireTargets({
  pick: (value) => {
    picker.setManual(value);
    // rule 2a: text, attachment, preset, model and thinking level stay as they are – only the target changes
    input.focus();
  },
  switchSlot: () => {
    picker.toggleSlot();
    input.focus();
  },
  night: (answer) => {
    try {
      picker.answer(answer);
    } catch (e) {
      // a night answer that cannot be stored changes nothing and says so (rule 2a)
      showError(errMsg(e));
    }
    input.focus();
  },
});

// The call's double tap (spec 2.5): Rust showed the bar and asked for a call. P7 starts or stops the call here –
// its target comes from `picker.plan().send`, the one place that works the target out.
listen("quick-call", () => {
  input.focus();
  console.info("quick-call received – the call itself comes with P7");
});

listen("quick-show", () => {
  state.touched = false;
  retryModels();
  input.focus();
  input.select();
  // open showed the error itself
  open().catch((e) => console.warn("quick bar open failed", e));
  fit();
});

listen<{ hostId: string; path: string | null; title: string } | null>("main-active", (e) => {
  state.activeSession = e.payload;
  redraw();
});

/** Where the message really went: the "last" target of the bar (spec 2.3). Nothing else is touched (rule 2b). */
listen<QuickSent>("quick-sent", (e) => picker.noteSent(e.payload));

/** Draw the 📌 from what Rust has (`ui.bar.pinned`); the bar keeps a copy for drawing only (rule 2c) */
function renderPin(value: boolean) {
  state.pinned = value;
  pinBtn.classList.toggle("on", state.pinned);
  pinBtn.setAttribute("aria-pressed", String(state.pinned));
  pinBtn.title = t(
    state.pinned
      ? "Unpin the bar: it closes when you switch away"
      : "Pin the bar: it stays open when you switch to another window",
  );
}

/**
 * Does the bar have to stay open? A screenshot, the file dialog, an open dropdown or a recording says so –
 * P7 adds "a call or a recording is running" here (spec 2.5).
 */
function stayOpen(): boolean {
  const selectOpen = () => document.activeElement?.tagName === "SELECT";
  return state.busy || state.picking || selectOpen() || isRecording() || micBtn.classList.contains("busy");
}

/** The focus handler of src/quick/focus.ts: a pinned bar stays open, Esc and the shortcut still hide it */
const onFocusChanged = focusHandler({
  hasFocus: () => document.hasFocus(),
  state: () => ({ pinned: state.pinned, stayOpen: stayOpen() }),
  hide: () => invoke("quick_hide"),
  wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
});

getCurrentWindow()
  .onFocusChanged(({ payload: focused }) => {
    if (focused) state.picking = false; // back from the file dialog (also when it was cancelled)
    // a broken `quick_hide` must not stay silent
    void onFocusChanged(focused).catch((e) => console.warn("quick_hide failed", e));
  })
  .catch((e) => console.warn("focus listener failed", e));

pinBtn.addEventListener("click", async () => {
  try {
    renderPin(await api.setBarPinned(!state.pinned));
  } catch (e) {
    showError(errMsg(e));
  }
});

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
  .catch((e) => showError(errMsg(e)))
  .finally(() => {
    // open showed the error itself
    open().catch((e) => console.warn("quick bar open failed", e));
    fit();
  });
