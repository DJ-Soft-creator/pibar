// The bridge between the quick bar's call and the main window (P7, spec 2.4/2.5): the names and payloads of the
// `quick-call-*` events both windows exchange, plus the pure helpers around them – which start error means
// "blocked, no user gesture" (WKWebView) and how a draft joins the input. No DOM, no Tauri: tested in
// quickCall.test.ts. The bar side lives in src/quick/call.ts, the main window side in src/main/quickCall.ts.

import type { QuickSubmit, QuickTarget } from "./api";
import type { ScreenGrant } from "./screenGrant";

/** The event names of the bridge. Bar → main: start, send, end. Main → bar: acked, error, answer, closed, stop. */
export const QuickCallEvent = {
  /** the bar starts a call with this target (frozen at the start); the main window ends a running call of its own */
  start: "quick-call-start",
  /** one utterance of the bar's call: the frozen target plus the text */
  send: "quick-call-send",
  /** the bar hung up (or abandoned a start): the main window releases the call session */
  end: "quick-call-end",
  /** the main window sent the text: the bar's send promise resolves */
  acked: "quick-call-acked",
  /** a step of the call failed; the message shows up in the bar (rule 2b: never an empty fallback) */
  error: "quick-call-error",
  /** Pi's answer of a call utterance: the bar reads it aloud */
  answer: "quick-call-answer",
  /** the call session is released (tab closed, Pi stopped, call ended); `reason` is shown in the bar */
  closed: "quick-call-closed",
  /** the main window starts its own call: the bar's call ends (one call app-wide, spec 2.4) */
  stop: "quick-call-stop",
} as const;

/** The bar asks the main window for a call; the target is the one the picker worked out at the start (rule 2c) */
export interface QuickCallStart {
  /** slot + journal day (and what the bar resolved itself): the main window resolves it there (section 1) */
  target: QuickTarget;
}

/** One utterance of the bar's call. `id` matches the ack or error; `target` is the target frozen at the start */
export interface QuickCallSend {
  id: number;
  target: QuickTarget;
  text: string;
  /** Model, thinking level and preset the bar shows right now (null = the session keeps its own) */
  choice?: Pick<QuickSubmit, "model" | "thinking" | "preset">;
  /** Screen access granted in the bar since the last utterance */
  screen?: ScreenGrant;
}

/** The main window sent the text of `id`; the bar's send promise resolves with true */
export interface QuickCallAck {
  id: number;
}

/** A step of the call failed; `id` ties it to the send it belongs to, `msg` shows up in the bar (rule 2b) */
export interface QuickCallError {
  id?: number;
  msg: string;
}

/** Pi's answer of a call utterance: the bar reads it aloud instead of the session's read-aloud setting */
export interface QuickCallAnswer {
  text: string;
  /** Pi could not answer (the run failed): the bar says so instead of reading */
  failed: boolean;
}

/** The call session is released; `reason` (Pi stopped, the tab closed) is shown in the bar before it hangs up */
export interface QuickCallClosed {
  reason?: string;
}

/**
 * True when a start failed because audio needs a user gesture: WKWebView blocks `AudioContext`/`getUserMedia`
 * when the start came from Rust (spec 2.5). The bar then shows the "Start call" button instead of an error –
 * the same rule the webapp's chatCall.ts uses.
 */
export function audioBlocked(e: unknown): boolean {
  const name = (e as { name?: string } | null | undefined)?.name;
  return name === "NotAllowedError" || name === "SecurityError";
}

/** How a draft joins the input – the same rule as the main window's call: a space between what is there and the
 * words that were heard (the input keeps whatever the user typed) */
export function appendDraft(existing: string, text: string): string {
  const kept = existing.trim();
  return kept ? `${kept} ${text}` : text;
}
