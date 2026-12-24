// Collect messages per session on the desktop: the send menu ("Collect this message", "Always collect in this
// session") puts them aside, the bar above the input lists them, "Send now" sends all as one message. The notes stay
// in this window's localStorage over a restart (src/shared/collectBox.ts); nothing is sent by itself.
import { CollectBox, collectedMessage } from "../shared/collectBox";
import { renderCollected } from "../shared/collectView";
import type { CollectorEntry } from "../shared/collector";
import { $, errMsg, toast } from "../shared/dom";
import { t } from "../shared/i18n";
import { enqueueSend } from "./sendQueue";
import type { SessionTab } from "./sessionTab";

const box = new CollectBox(() => localStorage, "pibar.collected");

/** Do Enter and the send button collect in this session? */
export const collecting = (tab: SessionTab | null): boolean => !!tab && box.isOn(tab.key);
export const hasCollected = (tab: SessionTab | null): boolean => !!tab && box.notes(tab.key).length > 0;

/** Put a message aside; throws when the device cannot keep it */
export const collectNote = (tab: SessionTab, text: string): void => box.add(tab.key, text);

export function setCollecting(tab: SessionTab, on: boolean) {
  box.setOn(tab.key, on);
  toast(
    on
      ? t("This session collects: send button and Enter put messages aside.")
      : t("This session sends right away again."),
  );
}

/** A new session got its file: what was collected in it follows (sessions.ts rekey) */
export function moveCollected(from: string, to: string) {
  try {
    box.move(from, to);
  } catch (e) {
    toast(errMsg(e), "err");
  }
}

const sending = new WeakSet<SessionTab>();

/** Send everything collected in the session as one message; the notes go only when it is on its way */
export async function sendCollected(tab: SessionTab, queue = false): Promise<void> {
  const notes = box.notes(tab.key);
  if (!notes.length || sending.has(tab)) return;
  if (!tab.alive || tab.readOnly) return toast(t("This session is not running."), "err");
  const text = collectedMessage(notes, t("Collected messages"));
  sending.add(tab);
  try {
    if (queue) enqueueSend(tab, text);
    else if (tab.background || tab.bg) {
      if (!(await tab.sendToBackground(text))) return;
    } else await tab.send(text);
    box.drop(notes.map((n) => n.id));
  } catch (e) {
    toast(errMsg(e), "err");
  } finally {
    sending.delete(tab);
  }
}

/** The bar above the input; `edit` puts a note back into the input */
export function renderCollectBar(tab: SessionTab | null, changed: () => void, edit: (text: string) => void) {
  const drop = (n: CollectorEntry) => {
    box.drop([n.id]);
    changed();
  };
  renderCollected($("collect-bar"), tab ? box.notes(tab.key) : [], {
    send: () => tab && void sendCollected(tab).finally(changed),
    edit: (n) => {
      drop(n);
      edit(n.text);
    },
    remove: drop,
  });
}
