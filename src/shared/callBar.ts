// The bar of a running call (call.ts) above the chat input, in the desktop window and the webapp: what happens now,
// the microphone level, what was heard, auto/push-to-talk, the talk button, mute and hang up. Push-to-talk also
// works by holding Space while the focus is not in a text field.
import "./callBar.css";
import type { CallController, CallPhase } from "./call";
import { h } from "./dom";
import { t } from "./i18n";

function phaseText(p: CallPhase, ptt: boolean, muted: boolean): string {
  if (muted && (p === "listening" || p === "recording")) return t("Muted");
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
  private heard = h("span", { class: "cb-heard" });
  private meter = h("span", { class: "cb-meter" }, h("i"));
  private modeBtn = h("button", { type: "button", class: "cb-btn cb-mode" });
  private talkBtn = h("button", { type: "button", class: "cb-btn cb-talk" }, t("Talk"));
  private muteBtn = h("button", { type: "button", class: "cb-btn cb-mute" });
  private hangBtn = h("button", { type: "button", class: "cb-btn cb-hang", title: t("Hang up") }, "✕");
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
      this.meter,
      this.heard,
      h("span", { class: "cb-acts" }, this.modeBtn, this.talkBtn, this.muteBtn, this.hangBtn),
    );
    this.modeBtn.addEventListener("click", () => ctrl.setMode(ctrl.mode === "auto" ? "ptt" : "auto"));
    this.muteBtn.addEventListener("click", () => ctrl.toggleMute());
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
    this.el.dataset.phase = c.phase;
    this.el.classList.toggle("muted", c.muted);
    this.status.textContent = phaseText(c.phase, ptt, c.muted);
    this.heard.textContent = c.heard ? `„${c.heard}“` : "";
    this.heard.title = c.heard;
    (this.meter.firstChild as HTMLElement).style.width = `${Math.round(c.level * 100)}%`;
    this.modeBtn.textContent = ptt ? t("Push-to-talk") : t("Automatic");
    this.modeBtn.title = t("Switch between automatic listening and push-to-talk");
    this.talkBtn.hidden = !ptt;
    this.talkBtn.title = t("Hold to talk (or hold Space)");
    this.talkBtn.classList.toggle("on", c.phase === "recording");
    this.muteBtn.textContent = c.muted ? t("Unmute") : t("Mute");
  }

  dispose() {
    for (const [type, fn] of this.keys) document.removeEventListener(type, fn, true);
    this.keys = [];
    this.el.remove();
  }
}
