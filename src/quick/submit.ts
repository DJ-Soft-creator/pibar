// Sending from the quick bar: collects text, attachments, model/thinking and target into a `quick-submit`. The text is
// not lost when the main window cannot carry the message out (target gone, session not running, …): the bar keeps a
// copy of each send and puts it back when the main window answers with `quick-failed`.
import { invoke } from "@tauri-apps/api/core";
import { emit, listen } from "@tauri-apps/api/event";
import type { QuickSubmit } from "../shared/api";
import type { SendBlock } from "../shared/barView";
import { t } from "../shared/i18n";
import { splitModelKey } from "../shared/presets";
import { attachments, clearAttachments, hasAttachments, restoreAttachments, runOcr, type Attachments } from "./attach";
import { currentPreset, selectedModel } from "./models";
import { focusNight } from "./night";
import { bar, effortSel, input, sendBtn, store } from "./state";
import { noteSend, prepareSend } from "./targets";
import { fit, showError } from "./window";

const RECENT_MODELS = "pibar.quick.recentModels";
/** How many sends the bar can give back (each holds its attachments) */
const KEEP_DRAFTS = 3;

interface Draft {
  text: string;
  attachments: Attachments;
}
const drafts = new Map<string, Draft>();

/** Say what a send waits for */
function explain(block: SendBlock) {
  if (block === "night") {
    showError(t("Answer the question above first."));
    focusNight();
  } else {
    showError(t("Choose a session first (the list at the bottom left)."));
  }
}

export async function submit() {
  const text = input.value.trim();
  if (!text && !hasAttachments()) return;
  sendBtn.disabled = true;
  try {
    const prep = await prepareSend();
    if ("block" in prep) return explain(prep.block);
    const att = attachments();
    const capture = att.capture;
    let ocr: string | null = null;
    if (capture && att.mode !== "image") ocr = await runOcr();
    const images = capture && att.mode !== "ocr" ? [{ data: capture.data, mimeType: capture.mimeType }] : [];
    for (const f of att.files) if (f.kind === "image") images.push({ data: f.data, mimeType: f.mimeType });
    const texts = att.files.flatMap((f) => (f.kind === "text" ? [{ name: f.name, text: f.text }] : []));
    const preset = currentPreset();
    const m = preset ? null : selectedModel();
    if (m) {
      const key = `${m.provider}/${m.id}`;
      const recent = [key, ...(store(RECENT_MODELS) || "").split("\n").filter((k) => k && k !== key)].slice(0, 5);
      store(RECENT_MODELS, recent.join("\n"));
    }
    const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const payload: QuickSubmit = {
      id,
      target: prep.target,
      model: preset ? splitModelKey(preset.model) : m ? { provider: m.provider, id: m.id } : null,
      thinking: (preset ? preset.thinking : effortSel.value) || null,
      preset: preset?.id ?? null,
      text: text || (capture ? t("Have a look at the screenshot.") : t("Have a look at the attached files.")),
      images,
      files: texts,
      ocr,
    };
    drafts.set(id, { text: input.value, attachments: { ...att, ocr } });
    while (drafts.size > KEEP_DRAFTS) drafts.delete(drafts.keys().next().value as string);
    noteSend(prep.choice);
    await emit("quick-submit", payload);
    input.value = "";
    clearAttachments();
    await invoke("quick_hide");
  } finally {
    sendBtn.disabled = false;
  }
}

/** The main window could not send: put the text and attachments of that send back (in front of what was typed since) */
function restore(id: string) {
  const d = drafts.get(id);
  if (!d) return;
  drafts.delete(id);
  input.value = input.value.trim() ? `${d.text}\n${input.value}` : d.text;
  restoreAttachments(d.attachments);
  bar.restored = true;
  fit();
}

export function wireSubmit() {
  listen<{ id: string }>("quick-failed", (e) => restore(e.payload.id)).catch(() => {});
}
