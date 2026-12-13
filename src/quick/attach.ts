// What the bar attaches to a message: the screenshot (⌘⇧2, Rust `capture_screen`), its text via OCR
// (`ocr_image`, Apple Vision or tesseract) and the files or images that were dropped, pasted or picked.
//
// A screenshot that is being taken keeps the bar open (`state.busy`), and a failed capture or OCR shows its error
// in the hint line – an empty result must never hide that something went wrong (rule 2b).

import { invoke } from "@tauri-apps/api/core";
import { errMsg } from "../shared/dom";
import { t } from "../shared/i18n";
import { readAttachment } from "../shared/attach";
import { $, attach, filesRow, input, ocrInfo, showError, thumb } from "./dom";
import type { Capture } from "./state";
import { state } from "./state";
import { fit } from "./size";

/** Take a screenshot (`full` = the whole screen, otherwise the area the user drags) and show it in the bar */
export async function takeShot(full: boolean) {
  state.busy = true;
  try {
    const c = await invoke<Capture | null>("capture_screen", { mode: full ? "screen" : "region" });
    if (!c) return; // cancelled
    state.capture = c;
    state.ocrText = null;
    state.ocrRunning = null;
    thumb.src = `data:${c.mimeType};base64,${c.data}`;
    attach.hidden = false;
    setMode(state.mode);
  } catch (e) {
    showError(errMsg(e));
    ocrInfo.textContent = errMsg(e);
    attach.hidden = false;
  } finally {
    state.busy = false;
    input.focus();
    fit();
  }
}

/** The recognised text of the screenshot, once (a running OCR is reused, a finished one is answered from the cache) */
export function runOcr(): Promise<string | null> {
  if (!state.capture) return Promise.resolve(null);
  if (state.ocrText !== null) return Promise.resolve(state.ocrText);
  if (!state.ocrRunning) {
    ocrInfo.textContent = t("Recognising text … (takes longer the first time)");
    state.ocrRunning = invoke<string>("ocr_image", { path: state.capture.path })
      .then((txt) => {
        state.ocrText = txt;
        ocrInfo.textContent = txt
          ? `${t("{n} characters recognised", { n: txt.length })}: ${txt.replace(/\s+/g, " ").slice(0, 120)}`
          : t("No text recognised");
        return txt;
      })
      .catch((e) => {
        ocrInfo.textContent = `${t("OCR failed")}: ${errMsg(e)}`;
        throw e; // the caller decides what to do with it; nothing pretends the text is empty (rule 2b)
      });
  }
  return state.ocrRunning;
}

/** What a screenshot goes as: as an image, as recognised text, or both */
export function setMode(m: typeof state.mode) {
  state.mode = m;
  document
    .querySelectorAll<HTMLButtonElement>("#q-mode button")
    .forEach((b) => b.classList.toggle("active", b.dataset.mode === m));
  if (m === "image") ocrInfo.textContent = t("The image goes to Pi (the model must support images).");
  else runOcr().catch((e) => showError(`${t("OCR failed")}: ${errMsg(e)}`));
  input.focus();
  fit();
}

/** Drop the screenshot (the ✕ next to it) */
export function clearAttachment() {
  state.capture = null;
  state.ocrText = null;
  state.ocrRunning = null;
  attach.hidden = true;
  fit();
}

/** The attached files as chips under the input, each with its × */
export function renderFiles() {
  filesRow.hidden = !state.files.length;
  filesRow.replaceChildren(
    ...state.files.map((f, i) => {
      const chip = document.createElement("span");
      chip.className = "qchip";
      chip.title = f.name;
      if (f.kind === "image") {
        const img = document.createElement("img");
        img.src = `data:${f.mimeType};base64,${f.data}`;
        img.alt = "";
        chip.append(img);
      }
      const name = document.createElement("span");
      name.className = "qchip-name";
      name.textContent = f.name;
      const x = document.createElement("button");
      x.type = "button";
      x.title = t("Remove");
      x.textContent = "×";
      x.addEventListener("click", () => {
        state.files.splice(i, 1);
        renderFiles();
        input.focus();
      });
      chip.append(name, x);
      return chip;
    }),
  );
  fit();
}

/** Read the picked or dropped files; one that cannot be read is reported, the others still come along */
export async function addFiles(list: FileList | File[]) {
  for (const f of Array.from(list)) {
    try {
      state.files.push(await readAttachment(f));
    } catch (e) {
      showError(`${f.name}: ${errMsg(e)}`);
    }
  }
  renderFiles();
  input.focus();
}

/** Wire the buttons and the file input of quick.html */
export function wireAttach(onShot: (full: boolean) => void) {
  $("q-shot").addEventListener("click", (e) => onShot((e as MouseEvent).shiftKey));
  const fileInput = $("q-file-input") as HTMLInputElement;
  $("q-file").addEventListener("click", () => {
    state.picking = true; // the open dialog must not close the bar
    fileInput.click();
  });
  fileInput.addEventListener("change", () => {
    state.picking = false;
    if (fileInput.files?.length) void addFiles(fileInput.files);
    fileInput.value = "";
  });
  fileInput.addEventListener("cancel", () => {
    state.picking = false;
    input.focus();
  });
  // images pasted into the input (e.g. a copied screenshot)
  input.addEventListener("paste", (e) => {
    const list = Array.from(e.clipboardData?.files ?? []);
    if (!list.length) return;
    e.preventDefault();
    void addFiles(list);
  });
  $("q-remove").addEventListener("click", clearAttachment);
  document
    .querySelectorAll<HTMLButtonElement>("#q-mode button")
    .forEach((b) => b.addEventListener("click", () => setMode(b.dataset.mode as typeof state.mode)));
}
