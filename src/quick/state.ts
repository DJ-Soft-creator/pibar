// Shared by the modules of the quick bar (src/quick/): the elements of quick.html, the few values that live across
// them (settings, pinned, busy, …) and the helper for localStorage.
import type { AppConfig } from "../shared/api";

export const $ = (id: string) => document.getElementById(id)!;

export const input = $("q-input") as HTMLTextAreaElement;
export const target = $("q-target") as HTMLSelectElement;
export const sendBtn = $("q-send") as HTMLButtonElement;
export const modelSel = $("q-model") as HTMLSelectElement;
export const effortSel = $("q-effort") as HTMLSelectElement;
export const presetSel = $("q-preset") as HTMLSelectElement;
export const micBtn = $("q-mic") as HTMLButtonElement;
export const improveBtn = $("q-improve") as HTMLButtonElement;

/** Values that more than one module reads or sets */
export const bar = {
  /** Settings, loaded when the bar opens (see refresh in index.ts) */
  config: null as AppConfig | null,
  /** The user picked a preset, model or thinking level since the bar opened or the target changed */
  touched: false,
  /** A screenshot is being taken: do not close the bar on focus loss */
  busy: false,
  /** The file dialog is open (takes the focus from the bar) */
  picking: false,
  /** ui.bar.pinned: the bar stays open when it loses focus */
  pinned: false,
  /** A failed send put its text back into the field: the next opening keeps it instead of selecting it */
  restored: false,
};

/** Read (or, with a value, write) a localStorage entry; a window without storage gives null */
export function store(key: string, value?: string): string | null {
  try {
    if (value !== undefined) localStorage.setItem(key, value);
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
