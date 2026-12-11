// Collecting store in the quick bar (spec 2.6): while ui.bar.collect is on, Enter puts the input text in as one
// entry (the bar closes like after a send – except pinned or while a call runs) and ⌘Enter sends this target's
// collection plus the text immediately. The store itself lives in the main window (src/main/collector.ts,
// localStorage); collector-state keeps this discreet line ("◷ 3 collected · sends in 7:12") and its expandable
// list up to date. Dictation ends as one entry too (the onDictated hook of wireVoice).
import { invoke } from "@tauri-apps/api/core";
import { emit, listen } from "@tauri-apps/api/event";
import { cleanBar } from "../shared/barTarget";
import type { CollectorEntry } from "../shared/collector";
import { nextDueAt } from "../shared/collector";
import { t } from "../shared/i18n";
import { isRecording } from "../shared/voice";
import { callRunning } from "./call";
import { $, input, showError } from "./dom";
import { resolveTarget } from "./targets";
import { fit } from "./size";
import { S } from "./state";

const collectRow = $("q-collect");
const collectSum = $("q-collect-sum");
const collectSend = $<HTMLButtonElement>("q-collect-send");
const collectToggle = $<HTMLButtonElement>("q-collect-toggle");
const collectList = $("q-collect-list");

interface CollectState {
  entries: CollectorEntry[];
  minutes: number;
  /** The last send failed: the entries stay and the main window retries every minute */
  failed: boolean;
}
let cs: CollectState = { entries: [], minutes: 10, failed: false };
/** ⌄ unfolded the list of entries */
let listOpen = false;

/** Is collecting on (ui.bar.collect)? Off = today's behaviour: Enter sends like before, no line in the bar */
export function collectEnabled(): boolean {
  return cleanBar(S.config?.ui.bar).collect.enabled;
}

/** m:ss like the spec (7:12); a broken countdown reads 0:00 */
function fmtTime(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

const hhmm = (at: number) => {
  const d = new Date(at);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};

/** Close the bar after a collected entry – like after a send, but pinned or a running call keeps it open */
async function closeAfterCollect() {
  if (S.pinned || callRunning() || isRecording()) return;
  await invoke("quick_hide");
}

/** Enter: the input text becomes one entry (empty input does nothing), the input clears and the bar closes */
export async function collectEntry(): Promise<void> {
  const text = input.value.trim();
  if (!text) return;
  const target = resolveTarget();
  if (!target) return showError(t("Choose a session in the bar first."));
  await emit("quick-collect", { text, target });
  input.value = "";
  fit();
  await closeAfterCollect();
}

/** ⌘Enter (and the "send now" button): this target's collection plus the input text go out immediately */
export async function sendNow(): Promise<void> {
  const target = resolveTarget();
  if (!target) return showError(t("Choose a session in the bar first."));
  const text = input.value.trim();
  await emit("collector-send-now", { text: text || null, target });
  input.value = "";
  fit();
  await closeAfterCollect();
}

/** wireVoice's onDictated hook: after the transcription the whole input (typed + dictated) is one entry */
export function onDictated(): void {
  if (collectEnabled()) void collectEntry();
}

function renderSum() {
  if (!cs.entries.length) return;
  if (cs.failed) {
    collectSum.textContent = t("Send failed – trying again …");
    return;
  }
  const due = nextDueAt(cs.entries, cs.minutes);
  collectSum.textContent = t("{count} collected · sends in {time}", {
    count: cs.entries.length,
    time: due === null ? "0:00" : fmtTime(due - Date.now()),
  });
}

function renderList() {
  collectList.replaceChildren(
    ...cs.entries.map((e) => {
      const time = document.createElement("span");
      time.className = "qcollect-time";
      time.textContent = `[${hhmm(e.at)}]`;
      const text = document.createElement("span");
      text.className = "qcollect-text";
      text.textContent = e.text;
      text.title = e.text;
      const x = document.createElement("button");
      x.className = "qcollect-x";
      x.dataset.i18nTitle = "Remove this entry";
      x.title = t("Remove this entry");
      x.textContent = "×";
      x.addEventListener("click", () => {
        cs.entries = cs.entries.filter((c) => c.id !== e.id); // optimistic; collector-state confirms
        void emit("collector-remove", { id: e.id }).catch(() => {});
        render();
      });
      const row = document.createElement("div");
      row.className = "qcollect-item";
      row.append(time, text, x);
      return row;
    }),
  );
}

/** Everything the bar shows about the collection: the discreet line, only while something is collected */
function render() {
  const on = collectEnabled() && cs.entries.length > 0;
  collectRow.hidden = !on;
  collectList.hidden = !on || !listOpen;
  collectRow.classList.toggle("err", cs.failed);
  if (!on) {
    listOpen = false;
    fit();
    return;
  }
  renderSum();
  if (listOpen) renderList();
  fit();
}

/** Wiring of the collecting store in the bar: collector-state and the line's two buttons */
export function wireCollect() {
  collectSend.addEventListener("click", () => void sendNow());
  collectToggle.addEventListener("click", () => {
    listOpen = !listOpen;
    collectToggle.textContent = listOpen ? "⌃" : "⌄";
    collectToggle.title = t(listOpen ? "Hide the collected notes" : "Show the collected notes");
    render();
    input.focus();
  });
  void listen<CollectState>("collector-state", (e) => {
    cs = e.payload;
    render();
  });
  // the countdown ticks on its own; only the summary changes while the list stays as it is
  window.setInterval(() => {
    if (!collectRow.hidden && !cs.failed) renderSum();
  }, 1000);
}
