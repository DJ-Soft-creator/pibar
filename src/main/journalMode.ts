// Journal mode of a session: the input becomes a large editor for longer texts. Enter makes a new line, ⌘Enter (or the
// send button) sends. Saved per session in SessionMeta.journal, so it survives a restart.
import { $ } from "../shared/dom";
import { t } from "../shared/i18n";
import { metaOf, setMeta } from "./sessionGroups";
import type { SessionTab } from "./sessionTab";
import { state } from "./state";

const elComposer = $("composer");
const elInput = $("input") as HTMLTextAreaElement;
const elBtn = $("btn-journal") as HTMLButtonElement;

/** Share of the window height the editor may grow to in journal mode, before it scrolls */
const MAX_SHARE = 0.7;

let onChange: () => void = () => {};

/** Journal mode of a session (none on screen = off) */
export function isJournal(tab: SessionTab | null | undefined): boolean {
  return !!tab && !!metaOf(tab.key).journal;
}

/** Highest height of the editor in journal mode (px) */
export function journalMaxHeight(): number {
  return Math.round(window.innerHeight * MAX_SHARE);
}

/** Show the mode of the session on screen: composer class, button state and the placeholder */
export function renderJournal(tab: SessionTab | null) {
  const on = isJournal(tab);
  elComposer.classList.toggle("journal", on);
  elBtn.classList.toggle("on", on);
  elBtn.disabled = !tab;
  elBtn.title = on ? t("Journal mode on – click for the normal input (⌘E)") : t("Journal mode: large editor (⌘E)");
  elInput.placeholder = on
    ? t("Journal entry …  (Enter for a new line, ⌘Enter to send)")
    : t("Message to Pi …  (Enter to send, Shift+Enter for a new line)");
}

/** Switch journal mode for the session on screen */
export function toggleJournal() {
  const tab = state.active;
  if (!tab) return;
  setMeta(tab.key, { journal: !isJournal(tab) });
  renderJournal(tab);
  onChange();
  elInput.focus();
}

/** Wire the button; `changed` runs after a switch (the input height is measured again) */
export function wireJournal(changed: () => void) {
  onChange = changed;
  elBtn.addEventListener("click", toggleJournal);
}
