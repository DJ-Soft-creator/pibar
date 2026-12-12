// The call of the quick bar, main-window side. The bar owns the microphone and the voice (src/quick/call.ts); this file
// does what only the main window can: send what was said to the call's session without showing the window (the target
// is found once, by the first message, and kept until hang-up), hook into that session (`SessionTab.call`) so the
// answer goes to the bar instead of being read here, and tell the bar when the session closes. The slot of the one call
// is shared with the main window's own call (callSlot.ts).
import { emit, listen } from "@tauri-apps/api/event";
import type { QuickSubmit } from "../shared/api";
import { errMsg, toast } from "../shared/dom";
import { t } from "../shared/i18n";
import {
  CALL_EVENTS,
  type CallAck,
  type CallBegin,
  type CallClosed,
  type CallEnd,
  type CallSend,
  type CallAnswer,
  resolvesAtStart,
  sendStep,
} from "../shared/quickCall";
import { claimCall, registerCaller, releaseCall } from "./callSlot";
import { handleQuick } from "./quickBridge";
import type { SessionTab } from "./sessionTab";
import { state } from "./state";

interface BarCall {
  id: string;
  /** The session of the call: found by the first message (the open one right at the start for "active") */
  tab: SessionTab | null;
  hook: NonNullable<SessionTab["call"]> | null;
}

let live: BarCall | null = null;

function ack(id: string, seq: number, error?: string) {
  const body: CallAck = { id, seq, ok: !error, ...(error ? { error } : {}) };
  emit(CALL_EVENTS.ack, body).catch(() => {});
}

/** The call is over on this side: the session stops hooking its answers into it, the slot is free */
function finish(c: BarCall) {
  if (c.tab && c.hook && c.tab.call === c.hook) c.tab.call = null;
  if (live !== c) return;
  live = null;
  releaseCall("bar");
}

/** The session hears the call: its answer goes to the bar (not read here), closing it ends the call */
function attach(c: BarCall, tab: SessionTab) {
  if (c.tab === tab) return;
  if (c.tab && c.hook && c.tab.call === c.hook) c.tab.call = null;
  const hook: NonNullable<SessionTab["call"]> = {
    answered: (answer, failed) => {
      const body: CallAnswer = { id: c.id, answer, failed };
      emit(CALL_EVENTS.answer, body).catch(() => {});
    },
    closed: () => {
      const body: CallClosed = { id: c.id, reason: "session" };
      emit(CALL_EVENTS.closed, body).catch(() => {});
      finish(c);
    },
  };
  c.tab = tab;
  c.hook = hook;
  tab.call = hook;
}

/** A call starts in the bar: a call of this window ends, the open session is pinned if that is the target */
function begin(p: CallBegin) {
  if (live) finish(live); // left over from a bar that was reloaded
  claimCall("bar");
  const c: BarCall = { id: p.id, tab: null, hook: null };
  live = c;
  if (resolvesAtStart(p.target)) {
    const tab = state.active;
    if (!tab) {
      finish(c);
      return ack(p.id, p.seq, t("Open a session first."));
    }
    attach(c, tab);
  }
  ack(p.id, p.seq);
}

/** What was said in the call: to the session of the call, the main window stays where it is */
async function send(p: CallSend) {
  const c = live;
  if (!c || c.id !== p.id) return ack(p.id, p.seq, t("This call has ended."));
  const step = sendStep(p.target, c.tab);
  const q: QuickSubmit = {
    id: `${p.id}-${p.seq}`,
    target: step.act === "resolve" ? step.target : p.target,
    model: p.model,
    thinking: p.thinking,
    preset: p.preset,
    text: p.text,
    images: [],
    files: [],
    ocr: null,
  };
  try {
    await handleQuick(q, {
      showMain: false,
      raiseOnFail: false,
      readAloud: false, // the call reads the answer in the bar, and not at all when it was hung up meanwhile
      tab: step.act === "reuse" ? step.tab : undefined,
      onTab: (tab) => live === c && attach(c, tab),
    });
    ack(p.id, p.seq);
  } catch (e) {
    toast(errMsg(e), "err");
    ack(p.id, p.seq, errMsg(e));
  }
}

function end(p: CallEnd) {
  if (live?.id === p.id) finish(live);
}

/** The call of this window starts: the call of the bar ends and is told so */
function endForMain() {
  const c = live;
  if (!c) return;
  const body: CallClosed = { id: c.id, reason: "other" };
  emit(CALL_EVENTS.closed, body).catch(() => {});
  finish(c);
}

/** Listen to the bar's calls (once, at start) */
export async function wireQuickCall() {
  registerCaller("bar", endForMain);
  await listen<CallBegin>(CALL_EVENTS.begin, (e) => begin(e.payload));
  await listen<CallSend>(CALL_EVENTS.send, (e) => void send(e.payload));
  await listen<CallEnd>(CALL_EVENTS.end, (e) => end(e.payload));
}
