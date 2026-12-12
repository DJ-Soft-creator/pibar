// The bar of a running call (call.ts) above the chat input, in the desktop window and the webapp: what happens now
// (while recording a red dot and the running time), the microphone level, what was heard, auto/push-to-talk, the talk
// button with its lock 🔒, pause ⏸/play ▶, hang up, and the question "recording for 30 min – still there?". Push-to-talk
// also works by holding Space while the focus is not in a text field.
import "./callBar.css";
import type { CallController } from "./call";
import { formatClock } from "./callSegments";
import { h } from "./dom";
import { t } from "./i18n";

function phaseText(c: CallController): string {
  const p = c.phase;
  const ptt = c.mode === "ptt";
  if (c.paused) {
    if (c.answerHeld) return t("Answer ready ▶");
    if (p === "recording") return `${t("Paused")} ${formatClock(c.recordedMs)}`;
    if (p === "listening" || p === "speaking") return t("Paused");
  }
  switch (p) {
    case "starting":
      return t("Connecting …");
    case "listening":
      return ptt ? t("Hold to talk") : t("Listening …");
    case "recording":
      return `${t("Recording")} ${formatClock(c.recordedMs)}`;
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
  private heard = h("span", { class: "cb-heard" });
  private meter = h("span", { class: "cb-meter" }, h("i"));
  private modeBtn = h("button", { type: "button", class: "cb-btn cb-mode" });
  private talkBtn = h("button", { type: "button", class: "cb-btn cb-talk" }, t("Talk"));
  private lockBtn = h(
    "button",
    { type: "button", class: "cb-btn cb-lock", title: t("Lock: record without holding") },
    "🔒",
  );
  private pauseBtn = h("button", { type: "button", class: "cb-btn cb-pause" });
  private hangBtn = h("button", { type: "button", class: "cb-btn cb-hang", title: t("Hang up") }, "✕");
  private askText = h("span", { class: "cb-ask-text" });
  private ask = h(
    "div",
    { class: "cb-ask", hidden: true },
    this.askText,
    h("button", { type: "button", class: "cb-btn", onclick: () => this.ctrl.answerLatch(true) }, t("Continue")),
    h("button", { type: "button", class: "cb-btn", onclick: () => this.ctrl.answerLatch(false) }, t("End")),
  );
  private keys: ["keydown" | "keyup", (e: KeyboardEvent) => void][] = [];
  private clock = window.setInterval(() => this.ctrl.phase === "recording" && this.update(), 1000);

  constructor(
    private ctrl: CallController,
    onHangUp: () => void,
  ) {
    this.el = h(
      "div",
      { class: "call-bar", role: "status", "aria-live": "polite" },
      h("span", { class: "cb-dot" }),
      this.status,
      this.meter,
      this.heard,
      h("span", { class: "cb-acts" }, this.modeBtn, this.talkBtn, this.lockBtn, this.pauseBtn, this.hangBtn),
      this.ask,
    );
    this.modeBtn.addEventListener("click", () => ctrl.setMode(ctrl.mode === "auto" ? "ptt" : "auto"));
    this.lockBtn.addEventListener("click", () => (ctrl.latched ? ctrl.unlatch() : ctrl.latch()));
    this.pauseBtn.addEventListener("click", () => ctrl.togglePause());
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

  update() {
    const c = this.ctrl;
    const ptt = c.mode === "ptt";
    const live = c.phase !== "starting" && c.phase !== "ended";
    this.el.dataset.phase = c.phase;
    this.el.classList.toggle("paused", c.paused);
    this.status.textContent = phaseText(c);
    this.heard.textContent = c.heard ? `„${c.heard}“` : "";
    this.heard.title = c.heard;
    (this.meter.firstChild as HTMLElement).style.width = `${Math.round(c.level * 100)}%`;
    this.modeBtn.textContent = ptt ? t("Push-to-talk") : t("Automatic");
    this.modeBtn.title = t("Switch between automatic listening and push-to-talk");
    this.modeBtn.disabled = c.phase === "recording"; // a recording is not thrown away by a click
    this.talkBtn.hidden = !ptt;
    this.talkBtn.textContent = c.latched ? t("Send") : t("Talk");
    this.talkBtn.title = c.latched ? t("Send") : t("Hold to talk (or hold Space)");
    this.talkBtn.classList.toggle("on", c.phase === "recording");
    this.lockBtn.hidden = !ptt;
    this.lockBtn.classList.toggle("on", c.latched);
    this.lockBtn.disabled = !live || (!c.latched && c.paused);
    this.pauseBtn.textContent = c.paused ? "▶" : "⏸";
    this.pauseBtn.title = c.paused ? t("Go on with the call") : t("Pause the call");
    this.pauseBtn.disabled = !live;
    this.ask.hidden = !c.asking;
    this.askText.textContent = t("Recording for {min} min – still there?", { min: c.askedMin });
  }

  dispose() {
    clearInterval(this.clock);
    for (const [type, fn] of this.keys) document.removeEventListener(type, fn, true);
    this.keys = [];
    this.el.remove();
  }
}
