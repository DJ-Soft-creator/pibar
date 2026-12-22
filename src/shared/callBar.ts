// The bar of a running call (call.ts) above the chat input, in the desktop window and the webapp: what happens now,
// how long the recording runs, the microphone level, what was heard, auto/push-to-talk, the talk button with 🔒, ⏸/▶
// (it replaced "mute") and hang up. Push-to-talk also works by holding Space while the focus is not in a text field.
// The question after 30 minutes comes here as an inline row with [Continue] and [End] (ask()).
import "./callBar.css";
import { mmss } from "./callTiming";
import { icon } from "./icons";
import type { AskAnswer, CallController, CallPhase } from "./call";
import { h } from "./dom";
import { t } from "./i18n";
import { playNotifySound, soundVolume } from "./notifySound";

/** A promise whose answer comes later: the buttons of the question resolve it */
interface AskRow {
  promise: Promise<AskAnswer>;
  resolve: (a: AskAnswer) => void;
}

function askRow(): AskRow {
  let resolve!: (a: AskAnswer) => void;
  const promise = new Promise<AskAnswer>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

/** The settings of the quiet tone of the question; a surface without a sound setting gets the default volume */
export interface CallBarOptions {
  soundVolume?: () => number | undefined;
}

function phaseText(p: CallPhase, ptt: boolean, paused: boolean): string {
  if (paused) return t("Paused");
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

const DIAG_KEY = "pibar.callDiag";

function diagOn(): boolean {
  try {
    return localStorage.getItem(DIAG_KEY) === "1";
  } catch {
    return false;
  }
}

function setDiag(on: boolean) {
  try {
    if (on) localStorage.setItem(DIAG_KEY, "1");
    else localStorage.removeItem(DIAG_KEY);
  } catch {
    // no storage: the line shows until the bar closes
  }
}

export class CallBar {
  readonly el: HTMLElement;
  private status = h("span", { class: "cb-status" });
  private recTime = h("span", { class: "cb-rec", hidden: true });
  private meter = h("span", { class: "cb-meter" }, h("i"));
  private heard = h("span", { class: "cb-heard" });
  private hint = h("span", { class: "cb-hint", hidden: true });
  /** Tapping the level meter shows the diagnosis of the voice detection (kept per device) */
  private diag = h("span", { class: "cb-diag", hidden: true });
  private modeBtn = h("button", { type: "button", class: "cb-btn cb-mode" });
  private talkBtn = h("button", { type: "button", class: "cb-btn cb-talk" }, t("Talk"));
  private latchBtn = h("button", { type: "button", class: "cb-btn cb-latch", "aria-pressed": "false" }, icon("lock"));
  private pauseBtn = h("button", { type: "button", class: "cb-btn cb-pause" });
  private hangBtn = h("button", { type: "button", class: "cb-btn cb-hang", title: t("Hang up") }, icon("close"));
  private ready = h("span", { class: "cb-ready", hidden: true }, t("Answer ready"));
  private askRow = h("div", { class: "cb-ask", hidden: true });
  private askText = h("span", { class: "cb-ask-q" });
  private askGo = h(
    "button",
    { type: "button", class: "cb-btn", onclick: () => this.askAnswered("continue") },
    t("Go on"),
  );
  private askEnd = h("button", { type: "button", class: "cb-btn", onclick: () => this.askAnswered("end") }, t("End"));
  private keys: ["keydown" | "keyup", (e: KeyboardEvent) => void][] = [];
  /** The question that is open (only one at a time), or null */
  private asking: AskRow | null = null;
  private clock = 0;
  private pauseIcon: "play" | "pause" | "" = "";

  constructor(
    private ctrl: CallController,
    onHangUp: () => void,
    private opts: CallBarOptions = {},
  ) {
    this.el = h(
      "div",
      { class: "call-bar", role: "status", "aria-live": "polite" },
      h("span", { class: "cb-dot" }),
      this.status,
      this.recTime,
      this.meter,
      this.heard,
      this.ready,
      h("span", { class: "cb-acts" }, this.modeBtn, this.talkBtn, this.latchBtn, this.pauseBtn, this.hangBtn),
      this.hint,
      this.diag,
      this.askRow,
    );
    this.diag.hidden = !diagOn();
    this.meter.addEventListener("click", () => {
      this.diag.hidden = !this.diag.hidden;
      setDiag(!this.diag.hidden);
      this.update();
    });
    this.askRow.append(this.askText, this.askGo, this.askEnd);
    this.modeBtn.addEventListener("click", () => ctrl.setMode(ctrl.mode === "auto" ? "ptt" : "auto"));
    this.pauseBtn.addEventListener("click", () => (ctrl.paused ? ctrl.resume() : ctrl.pause()));
    this.latchBtn.addEventListener("click", () => (ctrl.latched ? ctrl.unlatch() : ctrl.latch()));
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
    // the recording time runs on its own: the level of a steady voice does not change the state
    this.clock = window.setInterval(() => this.update(), 500);
    this.update();
  }

  private on(type: "keydown" | "keyup", fn: (e: KeyboardEvent) => void) {
    document.addEventListener(type, fn, true);
    this.keys.push([type, fn]);
  }

  /**
   * The question after 30 minutes (call.ts asks through the host): an inline row with [Continue] and [End] and a quiet
   * tone. A second question while one is open only updates its text – the answer of the open one counts.
   */
  ask(text: string): Promise<AskAnswer> {
    if (this.asking) {
      // a question while one is open only updates its text: the answer of the open one counts
      this.askText.textContent = text;
      return this.asking.promise;
    }
    this.asking = askRow();
    this.askText.textContent = text;
    this.askRow.hidden = false;
    playNotifySound("soft", soundVolume(this.opts.soundVolume?.()));
    this.update();
    return this.asking.promise;
  }

  private askAnswered(a: AskAnswer) {
    const open = this.asking;
    this.asking = null;
    this.askRow.hidden = true;
    this.update();
    open?.resolve(a);
  }

  update() {
    const c = this.ctrl;
    const ptt = c.mode === "ptt";
    // hanging up while the last words are transcribed: the bar says so and takes no more clicks
    this.el.dataset.phase = c.ending ? "transcribing" : c.phase;
    for (const b of [this.modeBtn, this.talkBtn, this.latchBtn, this.pauseBtn, this.hangBtn]) b.disabled = c.ending;
    this.el.classList.toggle("paused", c.paused);
    this.status.textContent = c.ending ? t("Hanging up …") : phaseText(c.phase, ptt, c.paused);
    const since = c.recordingSince;
    this.recTime.hidden = since === 0;
    this.recTime.textContent = since === 0 ? "" : t("Recording {time}", { time: mmss(Date.now() - since) });
    this.heard.textContent = c.heard ? `„${c.heard}“` : "";
    this.heard.title = c.heard;
    (this.meter.firstChild as HTMLElement).style.width = `${Math.round(c.level * 100)}%`;
    this.modeBtn.textContent = ptt ? t("Push-to-talk") : t("Automatic");
    this.modeBtn.title = t("Switch between automatic listening and push-to-talk");
    this.talkBtn.hidden = !ptt;
    this.talkBtn.title = t("Hold to talk (or hold Space)");
    this.talkBtn.classList.toggle("on", c.phase === "recording");
    this.latchBtn.hidden = !ptt;
    this.latchBtn.classList.toggle("on", c.latched);
    this.latchBtn.setAttribute("aria-pressed", c.latched ? "true" : "false");
    this.latchBtn.title = c.latched
      ? t("End the recording and send what was said")
      : t("Keep the recording running without holding the button");
    // only when it changes: update runs several times a second, a new icon would swallow a click
    if (this.pauseIcon !== (c.paused ? "play" : "pause")) {
      this.pauseIcon = c.paused ? "play" : "pause";
      this.pauseBtn.replaceChildren(icon(this.pauseIcon));
    }
    this.pauseBtn.title = c.paused ? t("Go on") : t("Pause");
    this.ready.hidden = !c.ready;
    this.hint.hidden = c.hint === "";
    if (c.hint === "drafted") this.hint.textContent = t("Recording ended – the text is in the input field");
    if (!this.diag.hidden) this.diag.textContent = c.diag();
  }

  dispose() {
    clearInterval(this.clock);
    this.clock = 0;
    if (this.asking) this.askAnswered("end");
    for (const [type, fn] of this.keys) document.removeEventListener(type, fn, true);
    this.keys = [];
    this.el.remove();
  }
}
