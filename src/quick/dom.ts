// The bar's window access in one place: the elements of quick.html, the hint line under the input (a short error
// or note – rule 2b: nothing stays silent) and localStorage. Reading never throws (a private mode counts as
// "nothing stored"), writing is strict: a value that cannot be written leaves the previous one alone and tells the
// caller (rule 2a). Everything here touches the DOM at import time, so the pure logic sits in pick.ts instead.

import { translateDom } from "../shared/i18n";

export const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;

export const input = $<HTMLTextAreaElement>("q-input");
export const target = $<HTMLSelectElement>("q-target");
export const sendBtn = $<HTMLButtonElement>("q-send");
export const switchBtn = $<HTMLButtonElement>("q-switch");
export const attach = $("q-attach");
export const thumb = $<HTMLImageElement>("q-thumb");
export const ocrInfo = $("q-ocr");
export const modelSel = $<HTMLSelectElement>("q-model");
export const effortSel = $<HTMLSelectElement>("q-effort");
export const presetSel = $<HTMLSelectElement>("q-preset");
export const micBtn = $<HTMLButtonElement>("q-mic");
export const pinBtn = $<HTMLButtonElement>("q-pin");
export const improveBtn = $<HTMLButtonElement>("q-improve");
/** 📞 call button (spec 2.4/2.5): only shown when dictation is set up (see callUi.ts) */
export const callBtn = $<HTMLButtonElement>("q-call");
/** the "Start call" fallback row: a start WKWebView blocks without a user gesture (spec 2.5) */
export const callStartRow = $("q-call-start");
export const callGoBtn = $<HTMLButtonElement>("q-call-go");
export const filesRow = $("q-files");
/** The collector's row (spec 2.6): the countdown, "Send now" and the unfoldable list of the collected notes */
export const collectRow = $("q-collect");
export const collectLine = $("q-collect-line");
export const collectSendBtn = $("q-collect-send");
export const collectToggle = $("q-collect-toggle");
export const collectList = $("q-collect-list");
/** The night question inline in the bar (spec 2.2): the text plus the two answers */
export const nightRow = $("q-night");
export const nightText = $("q-night-text");
export const nightKeep = $<HTMLButtonElement>("q-night-keep");
export const nightNew = $<HTMLButtonElement>("q-night-new");

/** localStorage keys of the bar; the manual target is deliberately not one of them (spec 2.3: it lasts until the bar closes) */
export const LAST_MODEL = "pibar.quick.model";
export const LAST_EFFORT = "pibar.quick.effort";
export const LAST_PRESET = "pibar.quick.preset";
export const RECENT_MODELS = "pibar.quick.recentModels";

/** A stored value, null when the device keeps nothing (private mode). Writing is the strict half (writeStore). */
export function readStore(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    // a device that keeps nothing has no stored value; that is not a failure of the bar
    return null;
  }
}

/**
 * Store a value. A device that cannot keep it throws – the caller decides what to do, and the value it had before
 * stays as it was (rule 2a: nothing is half-written).
 */
export function writeStore(key: string, value: string): void {
  localStorage.setItem(key, value);
}

let hintTimer = 0;

/** The hint line of quick.html (the keyboard hints when nothing else is in it) */
function hintEl(): HTMLElement {
  return document.querySelector<HTMLElement>(".qhint")!;
}

/** Put `msg` into the hint line and bring the keyboard hints back after 8 s */
function flash(msg: string, err: boolean) {
  const hint = hintEl();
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

/** A short note in the hint line (a host whose session list failed, a target that cannot send) */
export function showHint(msg: string) {
  flash(msg, false);
}

/** A problem in the hint line, in red (rule 2b: an error is shown, never swallowed) */
export function showError(msg: string) {
  flash(msg, true);
}

/**
 * Keep `msg` in the hint line until it is cleared again – the reason a target cannot send (spec 2.3: "pick" waits
 * for a choice). An empty text brings the keyboard hints back.
 */
export function setHint(msg: string) {
  clearTimeout(hintTimer);
  hintTimer = 0;
  const hint = hintEl();
  hint.classList.remove("err");
  if (!msg) {
    hint.textContent = "";
    hint.title = "";
    translateDom(hint.parentElement!);
    return;
  }
  hint.textContent = msg;
  hint.title = msg;
}
