// Attachments of the quick bar: the screenshot (with its OCR modes) and the attached files, plus the rows they
// show in the bar. Extracted from index.ts without changing behaviour; the busy flag keeps the bar open while a
// screenshot is being taken.
import { invoke } from "@tauri-apps/api/core";
import { t } from "../shared/i18n";
import { readAttachment } from "../shared/attach";
import { $, attachRow, input, ocrInfo, showError, thumb } from "./dom";
import { fit } from "./size";
import { S, shot, type Capture } from "./state";

/** Take a screenshot (region, or the whole screen with ⇧) and show its thumbnail */
export async function takeShot(full: boolean) {
  S.busy = true;
  try {
    const c = await invoke<Capture | null>("capture_screen", { mode: full ? "screen" : "region" });
    if (!c) return; // cancelled
    shot.capture = c;
    shot.ocrText = null;
    shot.ocrRunning = null;
    thumb.src = `data:${c.mimeType};base64,${c.data}`;
    attachRow.hidden = false;
    setMode(shot.mode);
  } catch (e) {
    ocrInfo.textContent = String(e);
    attachRow.hidden = false;
  } finally {
    S.busy = false;
    input.focus();
    fit();
  }
}

/** The text of the screenshot, recognised once and then kept */
export function runOcr(): Promise<string | null> {
  if (!shot.capture) return Promise.resolve(null);
  if (shot.ocrText !== null) return Promise.resolve(shot.ocrText);
  if (!shot.ocrRunning) {
    ocrInfo.textContent = t("Recognising text … (takes longer the first time)");
    shot.ocrRunning = invoke<string>("ocr_image", { path: shot.capture.path })
      .then((txt) => {
        shot.ocrText = txt;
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
  return shot.ocrRunning;
}

/** What goes to Pi from the screenshot: the image, its text, or both */
export function setMode(m: typeof shot.mode) {
  shot.mode = m;
  document
    .querySelectorAll<HTMLButtonElement>("#q-mode button")
    .forEach((b) => b.classList.toggle("active", b.dataset.mode === m));
  if (m === "image") ocrInfo.textContent = t("The image goes to Pi (the model must support images).");
  else runOcr();
  input.focus();
  fit();
}

export function clearAttachment() {
  shot.capture = null;
  shot.ocrText = null;
  shot.ocrRunning = null;
  attachRow.hidden = true;
  fit();
}

// ---------- attached files ----------

export function renderFiles() {
  const row = $("q-files");
  row.hidden = !shot.files.length;
  row.replaceChildren(
    ...shot.files.map((f, i) => {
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
        shot.files.splice(i, 1);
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
      shot.files.push(await readAttachment(f));
    } catch (e) {
      showError(`${f.name}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  renderFiles();
  input.focus();
}

/** Are there attachments (a screenshot or files) that make an empty text sendable? */
export function hasAttachment(): boolean {
  return !!shot.capture || shot.files.length > 0;
}

/** Listeners of the attachment buttons and rows */
export function wireAttach() {
  const fileInput = $<HTMLInputElement>("q-file-input");
  $("q-shot").addEventListener("click", (e) => takeShot((e as MouseEvent).shiftKey));
  $("q-file").addEventListener("click", () => {
    S.picking = true; // the open dialog must not close the bar
    fileInput.click();
  });
  fileInput.addEventListener("change", () => {
    S.picking = false;
    if (fileInput.files?.length) addFiles(fileInput.files);
    fileInput.value = "";
  });
  fileInput.addEventListener("cancel", () => {
    S.picking = false;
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
    .forEach((b) => b.addEventListener("click", () => setMode(b.dataset.mode as typeof shot.mode)));
}
