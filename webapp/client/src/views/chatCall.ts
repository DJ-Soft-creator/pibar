// Call mode in the webapp chat (like src/main/callMode.ts): the phone button starts a spoken conversation with this
// session (src/shared/call.ts) with its bar above the input (src/shared/callBar.ts); answers are read aloud with the
// voice of the shared settings. ⏸/▶, the draft of what was heard and the question after 30 minutes go to the bar.
// Ends with the button, the bar or when the chat closes.
import { api } from "@shared/api";
import { CallController, type AskAnswer } from "@shared/call";
import { CallBar } from "@shared/callBar";
import { errMsg, toast } from "@shared/dom";
import { t } from "@shared/i18n";
import { sharedConfig } from "../sharedConfig";
import { canSpeak, pauseSpeaking, resumeSpeaking, speakText, stopSpeaking, unlockAudio } from "../voiceInput";

export interface ChatCallHost {
  /** Send what was said like a typed message; false = not sent */
  send(text: string): Promise<boolean>;
  /** Put what was heard into the input as a draft (hang up, the recording that ended on its own) */
  draft(text: string): void;
  /** The element the bar is put in front of (the input area) */
  anchor(): HTMLElement;
  /** The phone button shows whether a call runs */
  setActive(on: boolean): void;
  /**
   * iOS only allows audio from a user gesture: a start that was blocked (no microphone permission from a tap,
   * e.g. right after opening the chat) is offered as a big button instead of an error toast; retry starts again
   */
  blocked?(retry: () => void): void;
}

export class ChatCall {
  private ctrl: CallController | null = null;
  private bar: CallBar | null = null;
  /** A hang-up is on its way (the draft comes first) */
  private ending = false;

  constructor(private host: ChatCallHost) {}

  get active(): boolean {
    return !!this.ctrl;
  }

  toggle() {
    if (this.ctrl) return this.end();
    if (!canSpeak()) toast(t("Reading aloud is not set up – answers are only shown."));
    // in the tap of 📞: the answers are read later without a tap, iOS/Safari only allow that once a tap unlocked it
    else unlockAudio();
    let bar: CallBar | null = null;
    const ctrl = new CallController(sharedConfig()?.voice?.call, {
      send: (text) => this.host.send(text),
      transcribe: (data, mime) => api.transcribe(data, mime),
      speak: (text) => (canSpeak() ? speakText(text) : Promise.resolve()),
      stopSpeaking,
      pauseSpeaking,
      resumeSpeaking,
      draft: (text) => this.host.draft(text),
      // no bar (the chat was closed) means no answer: the recording ends and its text becomes a draft
      ask: (text) => (bar ? bar.ask(text) : Promise.resolve("end" as AskAnswer)),
      onChange: () => this.ctrl === ctrl && this.bar?.update(),
      onError: (msg) => toast(`${t("Call mode")}: ${msg}`, "err"),
    });
    this.ctrl = ctrl;
    this.bar = bar = new CallBar(ctrl, () => this.end());
    this.host.anchor().before(this.bar.el);
    this.host.setActive(true);
    ctrl.start().catch((e: unknown) => {
      if (this.ctrl !== ctrl) return;
      this.end();
      const name = (e as { name?: string }).name;
      if ((name === "NotAllowedError" || name === "SecurityError") && this.host.blocked) {
        this.host.blocked(() => this.toggle());
        return;
      }
      toast(
        name === "NotAllowedError" || name === "SecurityError"
          ? t("No access to the microphone – allow it for this page in the browser settings.")
          : `${t("Call mode")}: ${errMsg(e)}`,
        "err",
      );
    });
  }

  /** Pi's answer is complete */
  answered(text: string) {
    this.ctrl?.answered(text);
  }

  /** Hang up: the words that were heard go into the input first, the call and the bar go after that (rule 2a) */
  end() {
    const ctrl = this.ctrl;
    if (!ctrl || this.ending) return;
    this.ending = true;
    void ctrl.hangUp().then((ended) => {
      this.ending = false;
      // the browser refused the draft: the call stays alive (the reason is shown) and can be ended again
      if (!ended) return;
      if (this.ctrl === ctrl) this.ctrl = null;
      this.bar?.dispose();
      this.bar = null;
      this.host.setActive(false);
    });
  }
}