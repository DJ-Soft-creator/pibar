// Sending from the quick bar: collects text, attachments, model/thinking and target into a `quick-submit`. The text is
// not lost when the main window cannot carry the message out (target gone, session not running, …): the bar keeps a
// copy of each send and puts it back when the main window answers with `quick-failed`.
import { invoke } from "@tauri-apps/api/core";
import { emit, listen } from "@tauri-apps/api/event";
import type { QuickSubmit, QuickTarget } from "../shared/api";
import type { Choice, SendBlock } from "../shared/barView";
import { COLLECT_EVENTS, submitAction, type CollectIn } from "../shared/collectRules";
import { targetKey } from "../shared/collector";
import { t } from "../shared/i18n";
import { attachments, clearAttachments, hasAttachments, restoreAttachments, runOcr, type Attachments } from "./attach";
import { collecting, groupFor, sendCollectedNow } from "./collect";
import { currentPreset, modelFields, selectedModel } from "./models";
import { focusNight } from "./night";
import { bar, input, sendBtn, store } from "./state";
import { noteCollected, noteSend, pinnedTarget, prepareSend } from "./targets";
import { fit, showError } from "./window";

const RECENT_MODELS = "pibar.quick.recentModels";
/** How many sends the bar can give back (each holds its attachments) */
const KEEP_DRAFTS = 3;

interface Draft {
  text: string;
  attachments: Attachments;
}
const drafts = new Map<string, Draft>();

const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

/** Say what a send (or the start of a call) waits for */
export function explain(block: SendBlock) {
  if (block === "night") {
    showError(t("Answer the question above first."));
    focusNight();
  } else {
    showError(t("Choose a session first (the list at the bottom left)."));
  }
}

/**
 * Enter ("enter") and ⌘Enter or the send button ("now"). With collecting off both send. With it on, Enter puts the text
 * into the collection of its target, ⌘Enter sends the collection with the text now, and a message with an attachment
 * always goes now with the collection in front (see `submitAction`).
 */
export async function submit(how: "enter" | "now" = "now") {
  const text = input.value.trim();
  const collectOn = collecting();
  if (!text && !hasAttachments() && !(collectOn && how === "now")) return;
  sendBtn.disabled = true;
  try {
    const prep = await prepareSend();
    if ("block" in prep) return explain(prep.block);
    // with collecting on, notes are kept for a fixed session ("Current session" cannot be, it changes)
    const pinned = collectOn ? pinnedTarget(prep.target) : null;
    const group = pinned ? groupFor(targetKey(pinned)) : undefined;
    const action = submitAction({
      enabled: !!pinned,
      now: how === "now",
      hasText: !!text,
      hasAttachments: hasAttachments(),
      hasGroup: !!group,
    });
    if (action === "none") return;
    if (action === "flush" && group) {
      sendCollectedNow(group.key);
      await invoke("quick_hide");
      return;
    }
    if (action === "collect" && pinned) return await collect(text, pinned, prep.choice);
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
    const id = newId();
    const payload: QuickSubmit = {
      id,
      target: pinned ?? prep.target,
      ...(pinned ? { withCollected: true } : {}),
      ...modelFields(),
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

/** Put the text into the collection of its target (the main window keeps it); the bar closes unless it is pinned */
async function collect(text: string, target: QuickTarget, choice: Choice) {
  const id = newId();
  const payload: CollectIn = { id, text, target, send: modelFields() };
  drafts.set(id, { text: input.value, attachments: { ...attachments(), ocr: null } });
  while (drafts.size > KEEP_DRAFTS) drafts.delete(drafts.keys().next().value as string);
  noteCollected(choice);
  await emit(COLLECT_EVENTS.collect, payload);
  input.value = "";
  if (bar.pinned) {
    input.focus();
    fit();
  } else {
    await invoke("quick_hide");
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
