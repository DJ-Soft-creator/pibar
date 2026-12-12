// Attachments of the quick bar: a screenshot (area or whole screen) with optional text recognition (OCR), and files
// (images, text files) picked in a dialog or pasted. The send reads them with `attachments()`; a failed send gives
// them back with `restoreAttachments()`.
import { invoke } from "@tauri-apps/api/core";
import { readAttachment, type FileAttachment } from "../shared/attach";
import { t } from "../shared/i18n";
import { $, bar, input } from "./state";
import { fit, showError } from "./window";

export interface Capture {
  path: string;
  data: string;
  mimeType: string;
}

/** Attachments as a send takes them (and as a failed send hands them back) */
export interface Attachments {
  capture: Capture | null;
  mode: "image" | "ocr" | "both";
  ocr: string | null;
  files: FileAttachment[];
}

const attach = $("q-attach");
const thumb = $("q-thumb") as HTMLImageElement;
const ocrInfo = $("q-ocr");

let capture: Capture | null = null;
let mode: "image" | "ocr" | "both" = "image";
let ocrText: string | null = null;
let ocrRunning: Promise<string | null> | null = null;
let files: FileAttachment[] = [];

export const hasAttachments = () => !!capture || files.length > 0;

/** What the send takes: the screenshot and mode as they are, the files */
export function attachments(): Attachments {
  return { capture, mode, ocr: ocrText, files: [...files] };
}

// ---------- Screenshot & OCR ----------

export async function takeShot(full: boolean) {
  bar.busy = true;
  try {
    const c = await invoke<Capture | null>("capture_screen", { mode: full ? "screen" : "region" });
    if (!c) return; // cancelled
    capture = c;
    ocrText = null;
    ocrRunning = null;
    thumb.src = `data:${c.mimeType};base64,${c.data}`;
    attach.hidden = false;
    setMode(mode);
  } catch (e) {
    ocrInfo.textContent = String(e);
    attach.hidden = false;
  } finally {
    bar.busy = false;
    input.focus();
    fit();
  }
}

export function runOcr(): Promise<string | null> {
  if (!capture) return Promise.resolve(null);
  if (ocrText !== null) return Promise.resolve(ocrText);
  if (!ocrRunning) {
    ocrInfo.textContent = t("Recognising text … (takes longer the first time)");
    ocrRunning = invoke<string>("ocr_image", { path: capture.path })
      .then((txt) => {
        ocrText = txt;
        ocrInfo.textContent = txt
          ? `${t("{n} characters recognised", { n: txt.length })}: ${txt.replace(/\s+/g, " ").slice(0, 120)}`
          : t("No text recognised");
        return txt;
      })
      .catch((e) => {
        ocrInfo.textContent = `${t("OCR failed")}: ${e}`;
        return null;
      });
  }
  return ocrRunning;
}

export function setMode(m: typeof mode) {
  mode = m;
  document
    .querySelectorAll<HTMLButtonElement>("#q-mode button")
    .forEach((b) => b.classList.toggle("active", b.dataset.mode === m));
  if (m === "image") ocrInfo.textContent = t("The image goes to Pi (the model must support images).");
  else runOcr();
  input.focus();
  fit();
}

export function clearAttachment() {
  capture = null;
  ocrText = null;
  ocrRunning = null;
  attach.hidden = true;
  fit();
}

// ---------- Attached files ----------

export function renderFiles() {
  const row = $("q-files");
  row.hidden = !files.length;
  row.replaceChildren(
    ...files.map((f, i) => {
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
        files.splice(i, 1);
        renderFiles();
        input.focus();
      });
      chip.append(name, x);
      return chip;
    }),
  );
  fit();
}

export async function addFiles(list: FileList | File[]) {
  for (const f of Array.from(list)) {
    try {
      files.push(await readAttachment(f));
    } catch (e) {
      showError(`${f.name}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  renderFiles();
  input.focus();
}

/** The send took everything: no screenshot, no files */
export function clearAttachments() {
  files = [];
  renderFiles();
  clearAttachment();
}

/** Give back what a failed send took: the screenshot only when no new one was taken meanwhile, the files in front */
export function restoreAttachments(a: Attachments) {
  if (a.capture && !capture) {
    capture = a.capture;
    ocrText = a.ocr;
    ocrRunning = null;
    mode = a.mode;
    thumb.src = `data:${a.capture.mimeType};base64,${a.capture.data}`;
    attach.hidden = false;
    setMode(mode);
  }
  if (a.files.length) {
    files = [...a.files, ...files];
    renderFiles();
  }
}

/** Click handlers of the screenshot, file and mode buttons */
export function wireAttach() {
  $("q-shot").addEventListener("click", (e) => takeShot((e as MouseEvent).shiftKey));
  const fileInput = $("q-file-input") as HTMLInputElement;
  $("q-file").addEventListener("click", () => {
    bar.picking = true; // the open dialog must not close the bar
    fileInput.click();
  });
  fileInput.addEventListener("change", () => {
    bar.picking = false;
    if (fileInput.files?.length) addFiles(fileInput.files);
    fileInput.value = "";
  });
  fileInput.addEventListener("cancel", () => {
    bar.picking = false;
    input.focus();
  });
  // images pasted into the input (e.g. a copied screenshot)
  input.addEventListener("paste", (e) => {
    const list = Array.from(e.clipboardData?.files ?? []);
    if (!list.length) return;
    e.preventDefault();
    addFiles(list);
  });
  $("q-remove").addEventListener("click", clearAttachment);
  document
    .querySelectorAll<HTMLButtonElement>("#q-mode button")
    .forEach((b) => b.addEventListener("click", () => setMode(b.dataset.mode as typeof mode)));
}
