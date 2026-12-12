// The collecting store in the quick bar (spec 2.6). The notes live in the main window (src/main/collector.ts); this file
// shows what is collected as a quiet line per target – "◷ 3 collected · sends in 7:12 [Send now] [⌄]" –, with a list
// to open (time, beginning of the note, ×), and sends the bar's requests (send now, remove a note). The line only exists
// while something is collected. What Enter and ⌘Enter do is decided in submit.ts by `submitAction`.
import { emit, listen } from "@tauri-apps/api/event";
import { cleanBar } from "../shared/barTarget";
import {
  clock,
  COLLECT_EVENTS,
  countdown,
  groupStatus,
  snippet,
  type CollectRemove,
  type CollectSendNow,
  type CollectState,
  type GroupView,
} from "../shared/collectRules";
import { t } from "../shared/i18n";
import { $, bar, sendBtn } from "./state";
import { fit } from "./window";

const holder = $("q-collect");
let groups: GroupView[] = [];
/** The groups whose list of notes is open */
const open = new Set<string>();

/** Is collecting on (settings → PiBar)? */
export const collecting = () => cleanBar(bar.config?.ui.bar).collect.enabled;

/** What is collected for a target (by the key of its QuickTarget) */
export const groupFor = (key: string) => groups.find((g) => g.key === key);

/** Ask the main window what is collected (the bar was opened) */
export function askCollected() {
  emit(COLLECT_EVENTS.request).catch(() => {});
}

/** Send the notes of a target now */
export function sendCollectedNow(key: string) {
  emit(COLLECT_EVENTS.sendNow, { key } satisfies CollectSendNow).catch(() => {});
}

/** The key hints say what Enter does: collecting or sending */
export function showCollectHints() {
  const on = collecting();
  const hint = document.querySelector<HTMLElement>(".qhint")!;
  const keys = on
    ? "Enter collect · ⌘Enter send now · ⇧Enter new line · Esc close · ⌘⇧2 screenshot"
    : "Enter send · ⇧Enter new line · Esc close · ⌘⇧2 screenshot";
  hint.dataset.i18n = keys; // window.ts puts it back after a short message
  hint.textContent = t(keys);
  const title = on ? "Send now (⌘Enter)" : "Send (Enter)";
  sendBtn.dataset.i18nTitle = title;
  sendBtn.title = t(title);
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string) {
  const e = document.createElement(tag);
  e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function row(g: GroupView): HTMLElement {
  const box = el("div", "qc-group");
  box.dataset.key = g.key;
  const line = el("div", "qc-line");
  const status = el("span", "qc-status");
  const now = el("button", "qc-btn", t("Send now"));
  now.type = "button";
  now.dataset.act = "now";
  now.addEventListener("click", () => sendCollectedNow(g.key));
  const more = el("button", "qc-btn qc-more", open.has(g.key) ? "⌃" : "⌄");
  more.type = "button";
  more.title = t("Show the collected notes");
  more.setAttribute("aria-expanded", String(open.has(g.key)));
  more.addEventListener("click", () => {
    if (!open.delete(g.key)) open.add(g.key);
    render();
  });
  line.append(status, now, more);
  box.append(line);
  if (open.has(g.key)) {
    const list = el("ul", "qc-list");
    for (const n of g.entries) {
      const li = el("li", "qc-note");
      const x = el("button", "qc-x", "×");
      x.type = "button";
      x.title = t("Remove this note");
      x.addEventListener("click", () =>
        emit(COLLECT_EVENTS.remove, { id: n.id } satisfies CollectRemove).catch(() => {}),
      );
      const text = el("span", "qc-text", snippet(n.text));
      text.title = n.text;
      li.append(el("span", "qc-time", clock(n.at)), text, x);
      list.append(li);
    }
    box.append(list);
  }
  return box;
}

/** Update the texts that change every second (countdown, status) without rebuilding the buttons */
function tickText() {
  const now = Date.now();
  for (const g of groups) {
    const box = holder.querySelector<HTMLElement>(`[data-key="${CSS.escape(g.key)}"]`);
    if (!box) continue;
    const st = groupStatus(g, now);
    const part =
      st.kind === "sending"
        ? t("Sending …")
        : st.kind === "retry"
          ? t("Sending failed – trying again in {time}", { time: countdown(st.seconds) })
          : t("sends in {time}", { time: countdown(st.seconds) });
    const prefix = groups.length > 1 ? `${g.label} · ` : "";
    const status = box.querySelector<HTMLElement>(".qc-status")!;
    status.textContent = `◷ ${prefix}${t("{n} collected", { n: g.entries.length })} · ${part}`;
    status.classList.toggle("err", st.kind === "retry");
    box.querySelector<HTMLButtonElement>('[data-act="now"]')!.disabled = st.kind === "sending";
  }
}

function render() {
  holder.replaceChildren(...groups.map(row));
  holder.hidden = groups.length === 0;
  tickText();
  fit();
}

/** Listen to the main window (once, at start) */
export function wireCollect() {
  listen<CollectState>(COLLECT_EVENTS.state, (e) => {
    groups = e.payload.groups;
    for (const k of [...open]) if (!groupFor(k)) open.delete(k);
    render();
  }).catch(() => {});
  setInterval(() => groups.length && tickText(), 1000);
}
