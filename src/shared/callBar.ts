// The bar of a running call (call.ts) above the chat input, in the desktop window and the webapp: what happens now,
// the recording time, the microphone level, what was heard, auto/push-to-talk, the talk button and 🔒 latch, ⏸/▶
// pause and play, "Answer ready ▶", hang up, and the inline question after 30 minutes of recording. Push-to-talk
// also works by holding Space while the focus is not in a text field.
import "./callBar.css";
import { type CallAsk, type CallController, type CallPhase } from "./call";
import { h } from "./dom";
import { t } from "./i18n";
import { playNotifySound } from "./notifySound";
import { formatDuration } from "./callSegments";

/** Volume of the soft tone that goes with the 30-minute question */
const ASK_VOLUME = 0.5;

function phaseText(p: CallPhase, ptt: boolean): string {
  switch (p) {
    case "starting":
      return t("Connecting …");
    case "listening":
      return ptt ? t("Hold to talk") : t("Listening …");
    case "recording":
      return t("Speaking …");
    case "transcribing":
      return t("Understanding …");
    case "waiting":
      return t("Pi is thinking …");
    case "speaking":
      return t("Pi is speaking");
    default:
      return t("Call ended");
  }
}

function editable(el: EventTarget | null): boolean {
  const e = el as HTMLElement | null;
  return !!e && (e.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(e.tagName));
}

export class CallBar {
  readonly el: HTMLElement;
  private status = h("span", { class: "cb-status" });
  private recTime = h("span", { class: "cb-time", hidden: true }, h("i"), h("span"));
  private heard = h("span", { class: "cb-heard" });
  private meter = h("span", { class: "cb-meter" }, h("i"));
  private modeBtn = h("button", { type: "button", class: "cb-btn cb-mode" });
  private talkBtn = h("button", { type: "button", class: "cb-btn cb-talk" }, t("Talk"));
  private latchBtn = h("button", { type: "button", class: "cb-btn cb-latch" }, "🔒");
  private pauseBtn = h("button", { type: "button", class: "cb-btn cb-pause" });
  private answerBtn = h("button", { type: "button", class: "cb-btn cb-answer" }, t("Answer ready ▶"));
  private hangBtn = h("button", { type: "button", class: "cb-btn cb-hang", title: t("Hang up") }, "✕");
  private note = h("span", { class: "cb-note", hidden: true });
  private askText = h("span", { class: "cb-ask-text" });
  private askRow = h(
    "div",
    { class: "cb-ask", hidden: true },
    this.askText,
    h("button", { type: "button", class: "cb-btn cb-ask-go" }, t("Continue")),
    h("button", { type: "button", class: "cb-btn cb-ask-stop" }, t("End")),
  );
  private askResolve: ((a: CallAsk) => void) | null = null;
  private keys: ["keydown" | "keyup", (e: KeyboardEvent) => void][] = [];

  constructor(
    private ctrl: CallController,
    onHangUp: () => void,
  ) {
    this.el = h(
      "div",
      { class: "call-bar", role: "status", "aria-live": "polite" },
      h("span", { class: "cb-dot" }),
      this.status,
      this.recTime,
      this.meter,
      this.heard,
      h(
        "span",
        { class: "cb-acts" },
        this.modeBtn,
        this.talkBtn,
        this.latchBtn,
        this.pauseBtn,
        this.answerBtn,
        this.hangBtn,
      ),
      this.note,
      this.askRow,
    );
    this.modeBtn.addEventListener("click", () => ctrl.setMode(ctrl.mode === "auto" ? "ptt" : "auto"));
    this.latchBtn.addEventListener("click", () => (ctrl.latched ? ctrl.unlatch() : ctrl.latch()));
    this.pauseBtn.addEventListener("click", () => (ctrl.paused ? ctrl.resume() : ctrl.pause()));
    this.answerBtn.addEventListener("click", () => ctrl.resume());
    this.hangBtn.addEventListener("click", onHangUp);
    const down = (e: Event) => {
      e.preventDefault();
      ctrl.pttDown();
    };
    const up = () => ctrl.pttUp();
    this.talkBtn.addEventListener("pointerdown", down);
    this.talkBtn.addEventListener("pointerup", up);
    this.talkBtn.addEventListener("pointercancel", up);
    this.talkBtn.addEventListener("pointerleave", up);
    this.talkBtn.addEventListener("contextmenu", (e) => e.preventDefault());
    this.askRow.querySelector(".cb-ask-go")?.addEventListener("click", () => this.closeAsk("continue"));
    this.askRow.querySelector(".cb-ask-stop")?.addEventListener("click", () => this.closeAsk("stop"));
    this.on("keydown", (e) => {
      if (e.code !== "Space" || ctrl.mode !== "ptt" || editable(e.target)) return;
      e.preventDefault();
      if (!e.repeat) ctrl.pttDown();
    });
    this.on("keyup", (e) => {
      if (e.code === "Space" && ctrl.mode === "ptt" && !editable(e.target)) ctrl.pttUp();
    });
    this.update();
  }

  private on(type: "keydown" | "keyup", fn: (e: KeyboardEvent) => void) {
    document.addEventListener(type, fn, true);
    this.keys.push([type, fn]);
  }

  /** The question of the call (after 30 minutes): inline with a soft tone, answered with "Continue" or "End" */
  ask(question: string): Promise<CallAsk> {
    this.closeAsk("stop");
    return new Promise((resolve) => {
      this.askResolve = resolve;
      this.askText.textContent = question;
      this.askRow.hidden = false;
      playNotifySound("soft", ASK_VOLUME);
      this.update();
    });
  }

  private closeAsk(answer: CallAsk) {
    const done = this.askResolve;
    this.askResolve = null;
    this.askRow.hidden = true;
    done?.(answer);
  }

  update() {
    const c = this.ctrl;
    const ptt = c.mode === "ptt";
    const rec = c.phase === "recording";
    this.el.dataset.phase = c.paused ? "paused" : c.phase;
    this.status.textContent = c.paused ? t("Paused") : phaseText(c.phase, ptt);
    this.recTime.hidden = !rec;
    if (rec)
      this.recTime.lastElementChild!.textContent = t("Recording {time}", { time: formatDuration(c.runningMs()) });
    this.heard.textContent = c.heard ? `„${c.heard}“` : "";
    this.heard.title = c.heard;
    (this.meter.firstChild as HTMLElement).style.width = `${Math.round(c.level * 100)}%`;
    this.modeBtn.textContent = ptt ? t("Push-to-talk") : t("Automatic");
    this.modeBtn.title = t("Switch between automatic listening and push-to-talk");
    this.talkBtn.hidden = !ptt;
    this.talkBtn.title = t("Hold to talk (or hold Space)");
    this.talkBtn.classList.toggle("on", rec && !c.latched);
    this.latchBtn.hidden = !ptt;
    this.latchBtn.classList.toggle("on", c.latched);
    this.latchBtn.title = c.latched ? t("End recording and send") : t("Keep recording (🔒)");
    this.pauseBtn.textContent = c.paused ? "▶" : "⏸";
    this.pauseBtn.title = c.paused ? t("Continue") : t("Pause");
    this.answerBtn.hidden = !c.answerReady;
    this.note.hidden = !c.note;
    this.note.textContent = c.note;
  }

  dispose() {
    for (const [type, fn] of this.keys) document.removeEventListener(type, fn, true);
    this.keys = [];
    this.closeAsk("stop");
    this.el.remove();
  }
}
