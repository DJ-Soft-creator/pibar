// Call mode in the webapp chat (like src/main/callMode.ts): the phone button starts a spoken conversation with this
// session (src/shared/call.ts) with its bar above the input (src/shared/callBar.ts); answers are read aloud with the
// voice of the shared settings. Ends with the button, the bar or when the chat closes.
import { api } from "@shared/api";
import { CallController } from "@shared/call";
import { CallBar } from "@shared/callBar";
import { errMsg, h, toast } from "@shared/dom";
import { t } from "@shared/i18n";
import { sharedConfig } from "../sharedConfig";
import { canSpeak, pauseSpeaking, resumeSpeaking, speakText, stopSpeaking } from "../voiceInput";

export interface ChatCallHost {
  /** Send what was said like a typed message; false = not sent */
  send(text: string): Promise<boolean>;
  /** Add text to the input field as a draft (nothing is sent) */
  draft(text: string): void;
  /** The element the bar is put in front of (the input area) */
  anchor(): HTMLElement;
  /** The phone button shows whether a call runs */
  setActive(on: boolean): void;
}

export class ChatCall {
  private ctrl: CallController | null = null;
  private bar: CallBar | null = null;
  /** Big start button while an automatic start was refused (iOS wants a tap) */
  private fallback: HTMLElement | null = null;

  constructor(private host: ChatCallHost) {}

  get active(): boolean {
    return !!this.ctrl;
  }

  toggle() {
    if (this.ctrl) return this.end();
    this.begin(false);
  }

  /** Start the call without a tap in the chat (the journal call): if the browser refuses, a big button asks for the tap */
  autoStart() {
    if (!this.ctrl) this.begin(true);
  }

  private begin(auto: boolean) {
    this.dropFallback();
    if (!canSpeak()) toast(t("Reading aloud is not set up – answers are only shown."));
    const ctrl = new CallController(sharedConfig()?.voice?.call, {
      send: (text) => this.host.send(text),
      transcribe: (data, mime) => api.transcribe(data, mime),
      speak: (text) => (canSpeak() ? speakText(text) : Promise.resolve()),
      stopSpeaking,
      pauseSpeaking,
      resumeSpeaking,
      draft: (text, hint) => {
        this.host.draft(text);
        toast(hint);
      },
      onChange: () => this.ctrl === ctrl && this.bar?.update(),
      onError: (msg) => toast(`${t("Call mode")}: ${msg}`, "err"),
    });
    this.ctrl = ctrl;
    this.bar = new CallBar(ctrl, () => this.end());
    this.host.anchor().before(this.bar.el);
    this.host.setActive(true);
    ctrl.start().catch((e: unknown) => {
      if (this.ctrl !== ctrl) return;
      this.end();
      const name = (e as { name?: string }).name;
      if (auto && (name === "NotAllowedError" || name === "SecurityError")) return this.askForTap();
      toast(
        name === "NotAllowedError" || name === "SecurityError"
          ? t("No access to the microphone – allow it for this page in the browser settings.")
          : `${t("Call mode")}: ${errMsg(e)}`,
        "err",
      );
    });
  }

  /** The microphone needs a tap on this page: a large button starts the call */
  private askForTap() {
    this.fallback = h(
      "button",
      {
        type: "button",
        class: "btn primary call-start",
        onclick: () => {
          this.dropFallback();
          this.begin(false);
        },
      },
      `📞 ${t("Start call")}`,
    );
    this.host.anchor().before(this.fallback);
  }

  private dropFallback() {
    this.fallback?.remove();
    this.fallback = null;
  }

  /** Pi's answer is complete */
  answered(text: string) {
    this.ctrl?.answered(text);
  }

  end() {
    this.dropFallback();
    const ctrl = this.ctrl;
    if (!ctrl) return;
    this.ctrl = null;
    ctrl.hangUp();
    this.bar?.dispose();
    this.bar = null;
    this.host.setActive(false);
  }
}
