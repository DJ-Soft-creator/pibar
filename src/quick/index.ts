// Quick launcher: the floating input bar (window "quick", opened by hotkey from src-tauri/src/quick.rs). This file
// only wires: it creates the picker (pick.ts), draws the bar from its plan (targets.ts, models.ts) and sends.
// The target and the night question are worked out in pick.ts with src/shared/barPick.ts, the elements and the
// hint line live in dom.ts, the sizing in size.ts and the screenshot/OCR/files in attach.ts. The call in the bar
// (P7, spec 2.4/2.5) and the collector (P8, spec 2.6) are wired in wire.ts (call.ts holds the lifecycle,
// callUi.ts the surfaces); the 📞 button, the quick-call event and the fallback button all lead to callStart there.
//
// A send carries `kind: "bar"` with the journal day (spec 2.3): the main window knows the open tabs, the
// placeholders and the settings and resolves it there (src/main/quickBridge.ts). The latch in `submit` keeps two
// sends from going out at once, and nothing is cleared before the message is really away (rule 2a/2b).
import "@fontsource-variable/inter/wght.css";
import "./quick.css";
import { invoke } from "@tauri-apps/api/core";
import { emit, listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { api, type Theme } from "../shared/api";
import type { QuickSent } from "../main/quickBridge";
import { cleanBar } from "../shared/barTarget";
import { errMsg } from "../shared/dom";
import { setLang, t, translateDom } from "../shared/i18n";
import { appendDraft } from "../shared/quickCall";
import type { CollectorState } from "../shared/collector";
import { applyTheme } from "../shared/theme";
import { applyFont } from "../shared/fonts";
import { normalizeScale } from "../shared/textScale";
import { isRecording, showVoiceButtons, wireVoice } from "../shared/voice";
import { clearAttachment, renderFiles, runOcr, takeShot, wireAttach } from "./attach";
import { renderCallBtn } from "./callUi";
import {
  LAST_PICK,
  effortSel,
  input,
  improveBtn,
  micBtn,
  modelSel,
  pinBtn,
  presetSel,
  readStore,
  sendBtn,
  showError,
  showHint,
  target as targetSel,
  writeStore,
} from "./dom";
import { focusHandler } from "./focus";
import { currentChoice, loadModels, renderPresets, retryModels, wireModels } from "./models";
import { createPicker } from "./pick";
import { requestScreen, takeGrant, wireScreen } from "./screen";
import { createSender, type SendParts } from "./send";
import { state } from "./state";
import { renderNight, renderSend, renderSwitch, renderTarget, wireTargets } from "./targets";
import { fit } from "./size";
import { wireBar } from "./wire";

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
  renderCallBtn(call.running());
  collect.render();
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
  applyFont(cfg.ui.font);
  showVoiceButtons({ mic: micBtn, improveBtn }, cfg.voice);
}

const picker = createPicker({
  config: () => api.getConfig(),
  list: (hostId) => api.listSessions(hostId),
  redraw,
  note: showError,
  readNight: (night) => readStore(night) ?? "",
  writeNight: (night, answer) => writeStore(night, answer), // strict: a storage that cannot keep it throws
  readPick: () => readStore(LAST_PICK) ?? "",
  writePick: (value) => writeStore(LAST_PICK, value),
  now: () => new Date(),
});

/** The bar opens: everything of the previous opening is refreshed; a failure is shown and reaches the caller */
async function doOpen(onReady: () => void): Promise<boolean> {
  try {
    return await picker.open(onReady);
  } catch (e) {
    showError(errMsg(e)); // rule 2b: a settings or session list that cannot be read is never a silent "empty"
    throw e;
  }
}

/** The opening that is on its way (null = none): the quick-call event can arrive while the bar opened by
 * quick-show is still loading the settings – Rust emits quick-show and quick-call together */
let opening: Promise<boolean> | null = null;
/** The target of that opening is known (true); the session lists of slow hosts may still be missing */
let ready: Promise<boolean> = Promise.resolve(true);

/** Open, or wait for the opening that is already on its way */
function open(): Promise<boolean> {
  if (!opening) {
    let onReady = () => {};
    ready = new Promise((resolve) => (onReady = () => resolve(true)));
    opening = doOpen(onReady).finally(() => (opening = null));
  }
  return opening;
}

/** The call start needs the settings and the journal day: wait until the opening knows them, start one when none is
 * due. It does not wait for the session lists of every host. */
async function ensureOpen(): Promise<boolean> {
  if (opening) return Promise.race([opening, ready]);
  if (state.config) return true;
  return open();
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
/** What the bar holds right now, as the parts of a send */
async function gatherParts(): Promise<SendParts> {
  const text = input.value.trim();
  let ocr: string | null = null;
  if (state.capture && state.mode !== "image") ocr = await runOcr();
  const images =
    state.capture && state.mode !== "ocr" ? [{ data: state.capture.data, mimeType: state.capture.mimeType }] : [];
  for (const f of state.files) if (f.kind === "image") images.push({ data: f.data, mimeType: f.mimeType });
  const texts = state.files.flatMap((f) => (f.kind === "text" ? [{ name: f.name, text: f.text }] : []));
  return {
    anything: !!text || !!state.capture || state.files.length > 0,
    text: text || (state.capture ? t("Have a look at the screenshot.") : t("Have a look at the attached files.")),
    images,
    files: texts,
    ocr,
    choice: currentChoice(),
    screen: state.grant ?? undefined,
  };
}

/** Once the message is away the bar is cleared; a send that failed leaves everything as it was (rule 2a) */
async function done() {
  input.value = "";
  state.files = [];
  takeGrant(); // it went along
  renderFiles();
  clearAttachment();
  fit();
  // a pinned bar stays for the next message, and a running call keeps its controls
  if (!state.pinned && !call.running()) return await hide();
  showHint(t("Sent"));
  input.focus();
}

const submit = createSender({
  plan: () => picker.plan(),
  // a message with an attachment or a screenshot goes now and takes this target's collection in front (spec 2.6);
  // the notes' ids travel in the payload – the main window removes them once the message really went out
  // (emit is fire-and-forget, rule 2a/2c), so done() must not remove them here
  gather: async () => collect.withCollected(await gatherParts()),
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

// ---------- Call (P7) and collector (P8) ----------

// The wiring of the call (spec 2.4/2.5) and the collector (spec 2.6) lives in wire.ts (this file stays the
// redraw/send layer): both hang on the picker's plan, the input and the window. The redraw above and stayOpen
// below use their handles; the 📞 button, the quick-call event and the fallback lead to callStart in wire.ts.
const { call, collect } = wireBar({ plan: () => picker.plan(), redraw, ensureOpen, hide });

// ---------- Wiring ----------

input.addEventListener("input", fit);
input.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    // a message that carries an attachment or a screenshot goes now and takes the collection in front
    // (spec 2.6): Enter with one sends, it does not collect – the same rule the sender's withCollected follows
    const attached = !!state.capture || state.files.length > 0;
    if (collect.collecting() && !attached) {
      // Enter puts the text away as a note, ⌘Enter sends this target's collection at once (spec 2.6);
      // collect showed the error itself, the log keeps the rejection from becoming an unhandled one
      void collect.enter(e.metaKey || e.ctrlKey).catch((err) => console.warn("collect failed", err));
      return;
    }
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
  // the dictation ended: the whole input becomes one note of this target (spec 2.6)
  onDictated: () => void collect.dictated().catch((e) => console.warn("collect failed", e)),
});
wireAttach((full) => void takeShot(full));
wireModels(redraw);
wireScreen();
// a dropdown is left alone while it has the focus (dom.ts fillSelect): draw what arrived meanwhile
for (const sel of [targetSel, presetSel, modelSel, effortSel]) sel.addEventListener("blur", redraw);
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

listen("quick-show", () => {
  state.touched = false;
  call.dismissed(); // a leftover "Start call" button from an earlier opening is cleared
  retryModels();
  input.focus();
  input.select();
  // open showed the error itself
  open().catch((e) => console.warn("quick bar open failed", e));
  requestScreen();
  collect.request(); // the main window holds the store: ask it for what is collected
  fit();
});

listen<{ hostId: string; path: string | null; title: string } | null>("main-active", (e) => {
  state.activeSession = e.payload;
  redraw();
});

/** Where the message really went: the "last" target of the bar (spec 2.3). Nothing else is touched (rule 2b). */
listen<QuickSent>("quick-sent", (e) => picker.noteSent(e.payload));

/** A message that did not go out: its text is back in the bar, with the reason */
listen<{ text: string; msg: string }>("quick-failed", (e) => {
  if (e.payload.text && !input.value.includes(e.payload.text)) input.value = appendDraft(input.value, e.payload.text);
  showError(e.payload.msg);
  fit();
});

/** What the main window has collected (spec 2.6): the bar only draws it (rule 2c) */
listen<CollectorState>("collector-state", (e) => collect.state(e.payload));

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
 * Does the bar have to stay open? A screenshot, the file dialog, an open dropdown, a recording or a running call
 * says so – during a call the bar never closes on a lost focus, even pinned (spec 2.5). Esc and the shortcut
 * hide it in any case; the call keeps running and the 🎙 stays (the main window sets it, quickCall.ts).
 */
function stayOpen(): boolean {
  const selectOpen = () => document.activeElement?.tagName === "SELECT";
  return (
    state.busy || state.picking || selectOpen() || isRecording() || micBtn.classList.contains("busy") || call.running()
  );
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
