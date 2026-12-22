// The send of the quick bar (spec 2.3): one latch so two Enters cannot send the same message twice, the payload
// with the target the picker worked out (`kind: "bar"` plus the journal day), and the cleanup that only happens
// once the message is really away (rule 2a/2b: a send that failed leaves text, attachment and choice as they are).
//
// No DOM here: what the bar holds, the hand-over to the main window and the cleanup are injected, so send.test.ts
// covers the three Pflichtfälle – concurrency, rollback and error propagation – without a window.

import type { QuickSubmit } from "../shared/api";
import type { ScreenGrant } from "../shared/screenGrant";
import { errMsg } from "../shared/dom";
import type { PickPlan } from "./pick";
import { state } from "./state";

/** Model, thinking level and preset the bar sends (null = the session keeps what it has) */
export interface SendChoice {
  model: { provider: string; id: string } | null;
  thinking: string | null;
  preset: string | null;
}

/** What the bar holds right now; `anything` says whether there is something to send at all */
export interface SendParts {
  anything: boolean;
  text: string;
  images: { data: string; mimeType: string }[];
  files: { name: string; text: string }[];
  ocr: string | null;
  choice: SendChoice;
  /** Ids of collected notes that went with the message; the main window drops them once it really went out */
  taken?: string[];
  /** Screen access granted in the bar (src/quick/screen.ts) */
  screen?: ScreenGrant;
}

export interface SendDeps {
  /** What the bar shows and would send right now (targets, journal day, blocked reason) */
  plan(): PickPlan;
  /** Text, screenshot, files and model choice; throws when e.g. the OCR of a screenshot fails (rule 2b) */
  gather(): Promise<SendParts>;
  /** Hand the message to the main window, which resolves the target there (src/main/quickBridge.ts) */
  emit(payload: QuickSubmit): Promise<void>;
  /** Clear the bar and hide it – only once the message is away (rule 2a) */
  done(): Promise<void>;
  /** Short note in the bar's hint line */
  note(msg: string): void;
}

/** True while a send is running (the bar shows this in its send button) */
export function isSending(): boolean {
  return state.sending;
}

/**
 * The bar's send. It reports whether a message went out. A second call while one runs does nothing (the latch), a
 * target that cannot send is reported instead of sent somewhere else (spec 2.3), and every failure is shown in the
 * hint line *and* rethrown to the caller – nothing is cleared and nothing is pretended to have been sent.
 */
export function createSender(deps: SendDeps): () => Promise<boolean> {
  return async () => {
    if (state.sending) return false; // one send at a time (rule 2b)
    state.sending = true;
    try {
      const plan = deps.plan();
      if (plan.blocked) {
        deps.note(plan.blocked); // "pick" waits for a choice and says why (spec 2.3)
        return false;
      }
      const parts = await deps.gather();
      if (!parts.anything) return false;
      await deps.emit({
        target: plan.send,
        model: parts.choice.model,
        thinking: parts.choice.thinking,
        preset: parts.choice.preset,
        text: parts.text,
        images: parts.images,
        files: parts.files,
        ocr: parts.ocr,
        taken: parts.taken,
        screen: parts.screen,
      });
      await deps.done();
      return true;
    } catch (e) {
      deps.note(errMsg(e));
      throw e;
    } finally {
      state.sending = false;
    }
  };
}
