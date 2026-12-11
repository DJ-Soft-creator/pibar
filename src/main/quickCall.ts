// The call of the quick bar on the main window side (spec 2.4/2.5): the bar starts a call with the target it
// resolved when the call started (quick-call-start), sends what it heard here (quick-call-send) and hangs up with
// quick-call-stop. The session of that target is found or created once – at the first message of the call – and the
// text goes to it without this window coming forward; Pi's answer travels back as quick-call-answer so the bar can
// read it aloud, and closing the session ends the call (quick-call-closed). Only one call at a time (spec 1): a
// call in the bar ends the call of this window and the other way round.
import { emit, listen } from "@tauri-apps/api/event";
import { QuickTarget } from "../shared/api";
import { errMsg, toast } from "../shared/dom";
import { t } from "../shared/i18n";
import { hangUp, inCall, setCallStartGuard } from "./callMode";
import { openQuickTarget } from "./quickBridge";
import type { SessionTab } from "./sessionTab";

/** The call running in the bar: its target (resolved once when the call started) and its session, found at the
 *  first message – a day session is only created when something really goes into it (spec 2.3) */
interface BarCall {
  id: number;
  target: QuickTarget;
  tab: SessionTab | null;
}
let call: BarCall | null = null;
/** The messages of a call are handled one after another: the target is opened once and cannot be raced */
let sending: Promise<unknown> = Promise.resolve();

/** The bar's call is over: forget it and drop the hooks on its session (if it has one) */
function forget(c: BarCall) {
  if (call === c) call = null;
  if (c.tab?.call) c.tab.call = null;
}

/** Tell the bar that its call ended here: the session is closed, another call took the microphone, or something
 *  went wrong – `note` is what the bar shows then (the main window is in the background) */
function closeBar(c: BarCall, reason: "closed" | "taken" | "error", note?: string) {
  forget(c);
  void emit("quick-call-closed", { id: c.id, reason, note }).catch(() => {});
}

/** The bar started a call: the call of this window ends (one microphone, spec 1) and the target is remembered */
function startBarCall(m: { id: number; target: QuickTarget }) {
  if (call) forget(call); // the bar hung up without telling us: its session is free again
  if (inCall()) {
    hangUp(true); // the call goes on in the bar: "🎙" stays, the bar shows it for itself
    toast(t("Another call ended"));
  }
  call = { id: m.id, target: m.target, tab: null };
}

/** The bar hung up: its session does not belong to a call any more */
function stopBarCall(m: { id: number }) {
  const c = call;
  if (c && c.id === m.id) forget(c);
}

/** What the bar heard: send it to the session of the call's target – this window stays in the background */
async function sendBarCall(m: { id: number; text: string }) {
  const c = call;
  if (!c || c.id !== m.id) return;
  let tab = c.tab;
  if (!tab || !tab.alive) {
    try {
      tab = (await openQuickTarget(c.target)).tab;
    } catch (e) {
      const note = `${t("Call mode")}: ${errMsg(e)}`;
      toast(note, "err", 8000);
      closeBar(c, "error", note);
      return;
    }
    if (!tab.alive || tab.detached) {
      // Pi is not running here, or a run in the background answers without this window: nothing to hear
      const note = t("A call needs the session open – it runs in the background.");
      toast(note, "err", 8000);
      closeBar(c, "error", note);
      return;
    }
    c.tab = tab;
    // the answer goes back to the bar instead of being read aloud here; closing the session ends the call
    tab.call = {
      answered: (answer, failed) => void emit("quick-call-answer", { id: c.id, text: answer, failed }).catch(() => {}),
      closed: () => closeBar(c, "closed"),
    };
  }
  await tab.send(m.text);
}

/** Wiring of the main window side (index.ts): the events of the bar's call and the rule that only one runs */
export function wireQuickCall() {
  // a call here ends the call in the bar first (spec 1); callMode does not import this module (no circular import)
  setCallStartGuard(() => {
    const c = call;
    if (c) closeBar(c, "taken");
  });
  void listen<{ id: number; target: QuickTarget }>("quick-call-start", (e) => startBarCall(e.payload));
  void listen<{ id: number }>("quick-call-stop", (e) => stopBarCall(e.payload));
  void listen<{ id: number; text: string }>("quick-call-send", (e) => {
    sending = sending
      .then(() => sendBarCall(e.payload))
      .catch((err: unknown) => {
        const note = `${t("Call mode")}: ${errMsg(err)}`;
        toast(note, "err", 8000);
        const c = call;
        if (c) closeBar(c, "error", note);
      });
  });
}
