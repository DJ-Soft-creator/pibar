// Elements of the quick bar window (quick.html) and the two helpers every bar module needs: reading and writing
// localStorage without ever throwing (private mode) and the short message in the bar's hint line. No state here –
// the values live in state.ts, the behaviour in targets.ts, models.ts and attach.ts.
import { t, type Msg } from "../shared/i18n";

export const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

/** The rounded card of the bar: everything the bar shows lives in it and its height decides the window height */
export const qbar = $("qbar");
export const input = $<HTMLTextAreaElement>("q-input");
export const targetSel = $<HTMLSelectElement>("q-target");
export const sendBtn = $<HTMLButtonElement>("q-send");
export const attachRow = $("q-attach");
export const thumb = $<HTMLImageElement>("q-thumb");
export const ocrInfo = $("q-ocr");
export const presetSel = $<HTMLSelectElement>("q-preset");
export const modelSel = $<HTMLSelectElement>("q-model");
export const effortSel = $<HTMLSelectElement>("q-effort");
export const micBtn = $<HTMLButtonElement>("q-mic");
export const improveBtn = $<HTMLButtonElement>("q-improve");
export const callBtn = $<HTMLButtonElement>("q-call");
export const pinBtn = $<HTMLButtonElement>("q-pin");
export const slotWrap = $("q-slot-wrap");
export const slotBtn = $<HTMLButtonElement>("q-slot");
export const nightRow = $("q-night");
export const nightText = $("q-night-text");
export const nightKeep = $<HTMLButtonElement>("q-night-keep");
export const nightNew = $<HTMLButtonElement>("q-night-new");

/** localStorage, but never throws: value given = write, no value = read; null = nothing stored */
export function store(key: string, value?: string): string | null {
  try {
    if (value !== undefined) localStorage.setItem(key, value);
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

const hint = () => document.querySelector<HTMLElement>(".qhint")!;
let hintTimer = 0;

/** Short error in the hint line of the bar; the normal text comes back after a few seconds */
export function showError(msg: string) {
  const el = hint();
  el.textContent = msg;
  el.title = msg;
  el.classList.add("err");
  clearTimeout(hintTimer);
  hintTimer = window.setTimeout(() => {
    el.classList.remove("err");
    el.title = "";
    restoreHint();
  }, 8000);
}

/** Put the hint line back to its translated default text (the data-i18n key of quick.html) */
export function restoreHint() {
  const el = hint();
  el.classList.remove("err");
  el.title = "";
  const key = el.dataset.i18n;
  if (key) el.textContent = t(key as Msg);
}

/** Show a text in the hint line instead of the default (used while sending is locked) */
export function showHint(msg: string) {
  const el = hint();
  clearTimeout(hintTimer);
  el.textContent = msg;
  el.title = msg;
}
