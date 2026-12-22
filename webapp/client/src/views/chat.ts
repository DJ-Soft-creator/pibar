// Chat of one session (mobile): compact header (back, name, model chip, "⋯"), the message list, the input with
// attachments, quick actions and the "/" menu, and the status line under it. Joins or starts Pi on the host
// (pi_attach) or follows the session's run in the background, shows the history (get_messages), follows the live
// events over the WebSocket (with replay after a reconnect, see server ws.ts) and sends messages.
// Session state lives in chatSession.ts, rendering in chatRender.ts; follows SessionTab in src/main/sessionTab.ts.
import "./chat.css";
import type { QuickAction } from "@shared/api";
import type { FileAttachment } from "@shared/attach";
import { errMsg, h, openModal, toast } from "@shared/dom";
import { icon } from "@shared/icons";
import { cleanTitle, withFiles } from "@shared/format";
import { t } from "@shared/i18n";
import type { PiEvent, PiMessage } from "@shared/piProtocol";
import { branchMessages, lastModel, parseSessionLock, sessionLockText, type SessionLock } from "@shared/sessionLock";
import { findQuestions, type QuestionGroup } from "@shared/questions";
import { api } from "@shared/api";
import { listen } from "../bridge";
import { onSocketMessage, onSocketOpen, socketSend } from "../socketBus";
import { go, openChat, rememberChat, state, type ChatTarget } from "../state";
import { button } from "../ui";
import { ChatCall } from "./chatCall";
import { ChatSync } from "./chatSync";
import { takeArmedCall } from "./journal";
import { Composer } from "./chatComposer";
import { diagnoseDialog, questionDialog, uiRequest } from "./chatDialogs";
import { refreshBranches, subagentDialog, userAction } from "./chatExtras";
import { MessageList } from "./chatRender";
import { ChatSession, type QueueWhen } from "./chatSession";
import { modelLabel, modelSheet, optionsSheet, renderStatusLine, statsSheet } from "./chatSheets";
import { chatSettings } from "./chatStore";
import { startNewSession } from "./newSession";

export class ChatView {
  readonly el: HTMLElement;
  readonly list: MessageList;
  readonly session: ChatSession;
  readonly composer: Composer;
  private readonly call: ChatCall;
  /** Follows what other devices write into this session */
  private readonly sync: ChatSync;
  /** Another Pi holds the session: its file is shown read only */
  private locked: SessionLock | null = null;
  /** Pi is being started or joined, or a look's result is being applied */
  private starting = true;
  private readonly titleEl: HTMLElement;
  private readonly subEl: HTMLElement;
  private readonly modelChip: HTMLButtonElement;
  private readonly scroller: HTMLElement;
  private readonly activity: HTMLElement;
  private readonly statusLine: HTMLElement;
  private readonly questionBar: HTMLElement;
  private undoBar: HTMLElement;
  /** Events that arrive while the history loads (applied afterwards) */
  private waiting: PiEvent[] | null = [];
  private unlisten: (() => void)[] = [];
  private stick = true;
  /** Finger on the chat right now (touch scrolling) */
  private touching = false;
  /** Last touch Y, to see the scroll direction while the finger moves */
  private touchY = 0;
  /** Time of the last scroll input by the user, incl. the momentum scroll after the finger lifts */
  private userAt = 0;
  private questions: QuestionGroup[] = [];
  /** 📞 from the journal button armed a call for this chat (starts once it is open) */
  private armedCall = false;
  disposed = false;

  constructor(readonly target: ChatTarget) {
    this.session = new ChatSession(target, {
      changed: () => this.refresh(),
      reload: () => this.reloadHistory(),
      reattach: () => this.reattach(),
      backgroundDone: (ok, stderr) => void this.backgroundDone(ok, stderr),
    });
    this.list = new MessageList({
      userAction: (i, a, text) => void userAction(this, i, a, text),
      diagnose: (error) => this.diagnose(error),
      restart: () => void this.session.restart().catch((e: unknown) => toast(errMsg(e), "err")),
      grew: () => this.scrollDown(),
      openSubsession: (path, title) => openChat({ ...this.target, path, title }),
    });
    this.titleEl = h("div", { class: "chat-name" }, target.title || t("New session"));
    this.subEl = h("div", { class: "chat-sub" }, target.hostName);
    this.modelChip = h("button", { class: "model-chip", type: "button", "aria-label": t("Model"), onclick: () => modelSheet(this.session) }, t("Model"));
    const head = h(
      "header",
      { class: "chat-head" },
      h("button", { class: "icon-btn", type: "button", "aria-label": t("Back"), onclick: () => go("sessions") }, "‹"),
      h("button", { class: "chat-title", type: "button", "aria-label": t("Rename …"), onclick: () => this.rename() }, this.titleEl, this.subEl),
      this.modelChip,
      h("button", { class: "icon-btn", type: "button", "aria-label": t("Session options"), onclick: () => this.options() }, "⋯"),
    );
    this.scroller = h("div", { class: "chat-msgs", onscroll: () => this.onScroll() }, this.list.el);
    this.wireTouch();
    this.activity = h("div", { class: "chat-status", hidden: true });
    this.questionBar = h("div", { class: "question-bar", hidden: true });
    this.undoBar = h("div", { class: "undo-bar", hidden: true });
    this.composer = new Composer({
      send: (text, att, when) => this.send(text, att, when),
      abort: () => void this.session.abort().catch((e: unknown) => toast(errMsg(e), "err")),
      commands: () => this.session.commands,
      unqueue: () => void this.unqueue(),
      quick: (a) => void this.quick(a),
      call: () => this.call.toggle(),
    });
    this.call = new ChatCall({
      send: (text) => this.send(text, [], "followUp"),
      // what a call heard goes behind what is in the input (never sent by itself)
      draft: (text) => this.composer.insert(text),
      anchor: () => this.composer.el,
      setActive: (on) => this.composer.setCallActive(on),
      // a blocked journal call (iOS: no gesture) gets the big start button; a manual call keeps the hint
      blocked: (retry) =>
        this.armedCall
          ? this.callFallback(retry)
          : toast(t("No access to the microphone – allow it for this page in the browser settings."), "err"),
    });
    this.sync = new ChatSync({
      target: () => {
        const s = this.session;
        const path = this.target.path;
        // a working subsession holds its own lock; taking part would stop it
        const busy = this.disposed || this.starting || s.streaming || s.detached || this.locked?.holder === "subsession";
        return path && !busy ? { hostId: this.target.hostId, path } : null;
      },
      mode: () => (this.locked ? "reading" : this.session.alive ? "live" : "stopped"),
      readOnly: (lock, text) => this.yieldTo(lock, text),
      background: () => this.followElsewhere(),
      reload: async () => {
        await this.dropPi();
        await this.reattach();
      },
    });
    this.statusLine = h("button", { class: "status-line", type: "button", "aria-label": t("Session statistics"), onclick: () => void statsSheet(this.session) });
    this.el = h("div", { class: "chat" }, head, this.scroller, this.activity, this.undoBar, this.questionBar, this.composer.el, this.statusLine);
  }

  // ------------------------------------------------------------------ lifecycle

  async start() {
    this.armedCall = takeArmedCall(this.target);
    this.list.note(t("Starting Pi on {host} …", { host: this.target.hostName }), "loading");
    this.unlisten.push(
      await listen<{ handle: number; event: PiEvent; seq?: number }>("pi-event", (e) => {
        if (e.payload.handle === this.session.handle) this.onRaw(e.payload.event, e.payload.seq);
      }),
      await listen<{ handle: number; stderr: string }>("pi-exit", (e) => {
        if (e.payload.handle === this.session.handle) void this.onExit(e.payload.stderr);
      }),
      onSocketOpen(() => {
        if (this.session.handle) socketSend({ type: "subscribe", handle: this.session.handle, since: this.session.seq });
      }),
      onSocketMessage((m) => {
        if (m.handle !== this.session.handle) return;
        if (m.type === "pi/reload") void this.reloadHistory();
        if (m.type === "pi/denied") void this.reattach();
      }),
    );
    let a: Awaited<ReturnType<ChatSession["open"]>>;
    try {
      a = await this.session.open();
    } catch (e) {
      this.starting = false;
      const lock = parseSessionLock(e);
      if (!lock) throw e;
      await this.showLocked(lock);
      return;
    }
    this.composer.setQuickActions(this.session.shared.quickActions);
    await this.afterAttach(a.joined);
    // 📞 from the journal: start the call right away (iOS may block it → the big start button)
    if (this.armedCall) this.call.toggle();
  }

  /** iOS blocked the journal call (audio needs a user gesture): a big button starts it from a real tap */
  private callFallback(retry: () => void) {
    const btn = h(
      "button",
      { type: "button", class: "call-start-fallback", onclick: () => {
        btn.remove();
        retry();
      } },
      icon("phone", 18),
      ` ${t("Start call")}`,
    );
    this.el.append(btn);
    btn.focus();
  }

  /**
   * The session runs in another Pi right now (desktop app or another webapp): show its history read-only from the
   * session file and offer to take it over (the other Pi is stopped then). ChatSync keeps the view up to date (`text`:
   * the file as it has just read it).
   */
  private async showLocked(lock: SessionLock, text?: string) {
    const again = !!this.locked;
    this.locked = lock;
    this.session.alive = false;
    this.session.streaming = false;
    const path = this.target.path;
    let jsonl = text ?? "";
    let failed = "";
    if (path && text === undefined) {
      try {
        jsonl = await api.readSessionFile(this.target.hostId, path);
      } catch (e) {
        failed = errMsg(e);
      }
      if (this.locked !== lock) return;
    }
    this.sync.shown(jsonl);
    const top = this.scroller.scrollTop;
    this.list.clear();
    if (path) {
      try {
        if (failed) throw new Error(failed);
        const messages = branchMessages(jsonl);
        for (const m of messages) this.list.renderStored(m);
        // no Pi here: show the model the session works with (from its newest answer)
        const lm = lastModel(messages);
        if (lm) this.session.model = { ...lm, name: lm.id };
      } catch (e) {
        this.list.note(errMsg(e), "error");
      }
    }
    const since = lock.since ? ` (${t("since")} ${new Date(lock.since).toLocaleTimeString()})` : "";
    const box = h(
      "div",
      { class: "chat-note hint locked" },
      `${sessionLockText(lock)}${since} ${t("Read only, new messages appear by themselves. Take it over to write here; the other Pi is stopped then.")}`,
      h(
        "div",
        { class: "err-acts" },
        button(
          t("Take over"),
          () => {
            box.remove();
            void this.takeOver();
          },
          "primary",
        ),
      ),
    );
    this.list.append(box);
    // reading further up while new messages come in: stay there
    if (again && !this.stick) this.scroller.scrollTop = top;
    else this.scrollDown(true);
    this.refresh();
  }

  /** Let go of the webapp's Pi for this chat, so its late pi-exit is not for us */
  private async dropPi() {
    const old = this.session.handle;
    this.session.handle = 0;
    if (!old) return;
    socketSend({ type: "unsubscribe", handle: old });
    await api.piClose(old).catch(() => {});
  }

  private async yieldTo(lock: SessionLock, text: string) {
    void this.dropPi();
    this.questions = [];
    await this.showLocked(lock, text);
  }

  /** A run in the background started elsewhere: follow it here */
  private async followElsewhere() {
    this.starting = true;
    try {
      await this.dropPi();
      const a = await this.session.follow();
      await this.afterAttach(a.joined);
    } finally {
      this.starting = false;
    }
  }

  private async takeOver() {
    this.starting = true;
    try {
      this.list.note(t("Starting Pi on {host} …", { host: this.target.hostName }), "loading");
      const a = await this.session.attach(true);
      this.composer.setQuickActions(this.session.shared.quickActions);
      await this.afterAttach(a.joined);
    } catch (e) {
      this.starting = false;
      this.list.note(errMsg(e), "error");
    }
  }

  private async afterAttach(joined: boolean) {
    this.locked = null;
    this.waiting = [];
    socketSend({ type: "subscribe", handle: this.session.handle, since: this.session.seq });
    this.list.setMode(this.session.viewMode());
    if (this.session.detached) {
      this.list.clear();
      this.list.note(t("This session runs in the background – its history appears when the run is done."), "hint");
      this.flushWaiting();
    } else {
      await this.loadHistory();
      await this.session.ready(joined);
      if (this.target.path) void refreshBranches(this);
    }
    this.starting = false;
    this.sync.reset();
    void this.sync.now();
    this.refresh();
  }

  /** Start Pi again (after it stopped, a tool change, a run in the background) */
  async reattach() {
    this.starting = true;
    try {
      this.list.clear();
      this.list.note(t("Starting Pi on {host} …", { host: this.target.hostName }), "loading");
      const a = await this.session.attach();
      await this.afterAttach(a.joined);
    } catch (e) {
      this.starting = false;
      const lock = parseSessionLock(e);
      if (lock) await this.showLocked(lock);
      else this.list.note(errMsg(e), "error");
    }
  }

  private async reloadHistory() {
    this.waiting = [];
    await this.loadHistory();
    if (this.target.path) void refreshBranches(this);
    this.refresh();
  }

  private async loadHistory() {
    let messages: PiMessage[] = [];
    try {
      messages = (await api.pi(this.session.handle, { type: "get_messages" })).messages ?? [];
      this.list.clear();
      for (const m of messages) this.list.renderStored(m);
      if (!messages.length) this.list.note(t("New session in {folder}", { folder: this.target.cwd || "~" }), "hint");
    } catch (e) {
      this.list.clear();
      if (this.session.alive) this.list.note(errMsg(e), "error");
    }
    this.questions = messages.at(-1)?.role === "assistant" ? findQuestions(this.list.lastText) : [];
    this.flushWaiting();
    this.scrollDown(true);
  }

  private flushWaiting() {
    const w = this.waiting ?? [];
    this.waiting = null;
    for (const ev of w) this.onEvent(ev);
  }

  dispose() {
    this.disposed = true;
    this.sync.stop();
    this.call.end();
    for (const u of this.unlisten) u();
    this.unlisten = [];
    if (this.session.handle) socketSend({ type: "unsubscribe", handle: this.session.handle });
  }

  // ------------------------------------------------------------------ events

  private onRaw(ev: PiEvent, seq: number | undefined) {
    if (seq !== undefined) {
      if (seq <= this.session.seq) return;
      this.session.seq = seq;
    }
    if (this.waiting) this.waiting.push(ev);
    else this.onEvent(ev);
  }

  private onEvent(ev: PiEvent) {
    const hidden = this.session.onEvent(ev);
    if (ev.type === "extension_ui_request" && !hidden && !this.session.quiet.hides(ev)) {
      uiRequest(this.session.handle, ev, (text) => this.composer.fill(text));
    }
    if (!hidden) this.list.onEvent(ev);
    if (ev.type === "pibar_queue") {
      this.activity.textContent = "";
      if (ev.state === "failed") toast(`${t("Could not start")}: ${ev.error ?? ""}`, "err");
    }
    switch (ev.type) {
      case "agent_start":
        this.sync.reset();
        this.questions = [];
        this.undoBar.hidden = true;
        if (chatSettings().autoScroll !== "off") this.stick = true;
        break;
      case "agent_settled":
        this.sync.reset();
        void this.sync.now();
        this.list.endTurn();
        this.questions = findQuestions(this.list.lastText);
        this.call.answered(this.list.lastText);
        if (this.target.path) void refreshBranches(this);
        break;
      case "tool_execution_start":
        this.activity.textContent = `${ev.toolName ?? "Tool"} …`;
        break;
      default:
        break;
    }
    if (ev.type !== "message_update") this.refresh();
  }

  private async onExit(stderr: string) {
    if (this.session.detached) {
      this.session.bgEnded(stderr);
      return;
    }
    this.session.alive = false;
    this.session.streaming = false;
    // another device may have sent this session to the background (the server then closes the live process)
    if (this.target.path && (await api.bgRunning(this.target.hostId, this.target.path).catch(() => false))) {
      const a = await this.session.follow();
      await this.afterAttach(a.joined);
      return;
    }
    const box = h(
      "div",
      { class: "chat-note error" },
      t("Pi has stopped."),
      stderr.trim() ? h("pre", {}, stderr.trim().slice(-1500)) : null,
      h("div", { class: "err-acts" }, button(t("Reconnect"), () => void this.reattach()), button(t("Diagnose"), () => this.diagnose(stderr.trim() || t("Pi has stopped.")))),
    );
    this.list.append(box);
    this.refresh();
    // probably another device took the session over: then show what happens there
    void this.sync.afterExit();
  }

  private async backgroundDone(ok: boolean, stderr: string) {
    const follower = this.session.handle;
    socketSend({ type: "unsubscribe", handle: follower });
    await api.piClose(follower).catch(() => {});
    await this.reattach();
    if (stderr.trim()) this.list.append(h("div", { class: "chat-note hint" }, stderr.trim().slice(-800)));
    if (!ok) toast(`${t("In the background")}: ${t("The run ended without an answer – its log is on the host in ~/.pibar.")}`, "err");
  }

  // ------------------------------------------------------------------ header, status, scrolling

  refresh() {
    if (this.disposed) return;
    const s = this.session;
    const title = cleanTitle(s.meta.name || s.name || this.target.title) || t("New session");
    this.titleEl.textContent = title;
    const folder = (this.target.cwd || "~").split("/").filter(Boolean).pop() ?? "~";
    const marks = [s.planMode ? t("Plan") : "", s.contextMode === "public" ? t("Public") : ""].filter(Boolean);
    this.subEl.textContent = [this.target.hostName, folder, ...marks].join(" · ");
    this.modelChip.textContent = modelLabel(s);
    this.modelChip.classList.toggle("preset", !!s.presetId);
    this.modelChip.disabled = !s.alive;
    this.list.setMode(s.viewMode());
    this.activity.hidden = !s.streaming && !s.slotWait;
    if (s.slotWait) this.activity.textContent = t("Waiting for {provider} – place {n}", { provider: s.slotWait.provider, n: s.slotWait.position });
    else if (!s.streaming) this.activity.textContent = "";
    else if (!this.activity.textContent) this.activity.textContent = s.detached ? t("Runs in the background …") : t("Pi is working …");
    this.composer.setState(s.streaming, s.detached, s.background, !!s.slotWait);
    this.composer.setContextMode(s.contextMode);
    this.composer.setQueue(s.queue.steering, s.queue.followUp);
    renderStatusLine(this.statusLine, s);
    this.questionBar.hidden = !this.questions.length || s.streaming;
    this.questionBar.replaceChildren(
      h("span", {}, t("Pi asks")),
      button(t("Answer"), () => questionDialog(this.questions, (text) => this.send(text, [], "followUp").then(() => {})), "primary"),
    );
    if (this.target.path && state.chat === this.target) rememberChat();
  }

  showUndo(label: string, run: () => Promise<void>) {
    this.undoBar.hidden = false;
    this.undoBar.replaceChildren(
      h("span", {}, label),
      button(t("Undo"), () => {
        this.undoBar.hidden = true;
        void run().catch((e: unknown) => toast(errMsg(e), "err"));
      }),
      button("×", () => (this.undoBar.hidden = true)),
    );
  }

  /** The user is scrolling: finger down, or the momentum scroll after it (iOS) still running */
  private userScrolling() {
    return this.touching || performance.now() - this.userAt < 350;
  }

  private wireTouch() {
    const m = this.scroller;
    const now = () => (this.userAt = performance.now());
    m.addEventListener("touchstart", (e) => {
      this.touching = true;
      this.touchY = e.touches[0]?.clientY ?? 0;
      now();
    }, { passive: true });
    m.addEventListener("touchmove", (e) => {
      const y = e.touches[0]?.clientY ?? 0;
      // finger moves down = content scrolls up: pause following at once
      if (y > this.touchY + 2) this.stick = false;
      this.touchY = y;
      now();
    }, { passive: true });
    const end = () => {
      this.touching = false;
      now();
    };
    m.addEventListener("touchend", end, { passive: true });
    m.addEventListener("touchcancel", end, { passive: true });
    m.addEventListener("wheel", (e) => {
      now();
      if (e.deltaY < 0) this.stick = false;
    }, { passive: true });
  }

  private onScroll() {
    // only the user's own scrolling decides about following; own scrolling and content growth don't
    if (!this.userScrolling()) return;
    this.userAt = performance.now(); // momentum scroll keeps the user in control until it stops
    const m = this.scroller;
    const gap = m.scrollHeight - m.scrollTop - m.clientHeight;
    if (gap > 80) this.stick = false;
    else if (gap < 8) this.stick = true;
  }

  scrollDown(force = false) {
    const mode = chatSettings().autoScroll ?? "auto";
    if (!force && !(mode === "always" || (mode === "auto" && this.stick))) return;
    // never move the view under the finger or during momentum scrolling: that fights the gesture and jitters
    if (!force && mode !== "always" && this.userScrolling()) return;
    const m = this.scroller;
    const end = m.scrollHeight - m.clientHeight;
    if (Math.abs(m.scrollTop - end) > 1) m.scrollTop = end;
  }

  // ------------------------------------------------------------------ sending

  async send(text: string, att: FileAttachment[], when: QueueWhen): Promise<boolean> {
    const s = this.session;
    if (!s.alive) {
      toast(this.locked ? t("This session is in use on another device. Take it over to write here.") : t("Pi has stopped."), "err");
      return false;
    }
    const images = att.filter((a) => a.kind === "image").map((a) => ({ data: (a as { data: string }).data, mimeType: a.mimeType }));
    const files = att.filter((a) => a.kind === "text").map((a) => ({ name: a.name, text: (a as { text: string }).text }));
    const message = withFiles(text, files);
    if (!message.trim() && !images.length) return false;
    if (images.length && !s.modelTakesImages()) toast(t("This model may not read images."));
    this.questions = [];
    try {
      // what another device wrote meanwhile comes first, otherwise the history would split
      if (!s.streaming) await this.sync.beforeSend();
      if (this.locked || (s.detached && !s.background)) {
        toast(t("This session is in use on another device. Take it over to write here."), "err");
        return false;
      }
      this.sync.reset();
      if (s.background && !s.streaming && !images.length && s.target.path) {
        const live = s.handle;
        const ok = await s.sendToBackground(message);
        if (ok) {
          socketSend({ type: "unsubscribe", handle: live });
          await this.afterAttach(true);
        }
        return ok;
      }
      const queued = s.streaming;
      await s.send(message, images, when);
      if (queued) toast(when === "steer" ? t("Pi reads it before its next step.") : t("Queued – Pi reads it after the current answer."));
      this.stick = true;
      return true;
    } catch (e) {
      toast(errMsg(e), "err");
      return false;
    } finally {
      this.refresh();
    }
  }

  private async quick(a: QuickAction) {
    await this.send(a.text, [], "followUp");
  }

  private async unqueue() {
    try {
      const items = await this.session.clearQueue();
      if (items.length) this.composer.fillForEdit(items.join("\n\n"));
    } catch (e) {
      toast(errMsg(e), "err");
    }
  }

  // ------------------------------------------------------------------ menus

  diagnose(error: string) {
    const m = this.session.model;
    diagnoseDialog(this.target.hostId, this.target.hostName, {
      provider: m?.provider,
      model: m?.id,
      error,
      handle: this.session.alive && !this.session.detached ? this.session.handle : undefined,
    });
  }

  rename() {
    const input = h("input", { type: "text", maxlength: 200 });
    input.value = this.session.meta.name || this.session.name || this.target.title || "";
    const save = () => {
      close();
      void this.session.rename(input.value.trim());
    };
    input.addEventListener("keydown", (e) => e.key === "Enter" && save());
    const close = openModal(t("Rename …"), h("div", { class: "form" }, input), [button(t("Cancel"), () => close()), button(t("Save"), save, "primary")]);
  }

  private details() {
    const row = (label: string, value: string) => h("div", { class: "detail-row" }, h("span", {}, label), h("code", {}, value || "–"));
    const close = openModal(
      this.titleEl.textContent || t("New session"),
      h(
        "div",
        { class: "detail" },
        row(t("Host"), this.target.hostName),
        row(t("Folder"), this.target.cwd),
        row(t("Session file"), this.target.path ?? ""),
        row(t("Session ID"), this.session.sessionId),
        this.session.meta.agentName ? row(t("Agent"), this.session.meta.agentName) : null,
      ),
      [button(t("Close"), () => close(), "primary")],
    );
  }

  private options() {
    optionsSheet(this.session, {
      rename: () => this.rename(),
      newSubagent: () => subagentDialog(this),
      diagnose: () => this.diagnose(""),
      details: () => this.details(),
      stats: () => void statsSheet(this.session),
      newSession: () => startNewSession({ hostId: this.target.hostId, hostName: this.target.hostName, cwd: this.target.cwd }),
      stopBackground: () => void this.session.stopBackground(),
    });
  }
}

// ------------------------------------------------------------------ the chat page

let view: ChatView | null = null;

/** Render the chat tab: the current chat, or a hint */
export function renderChat(root: HTMLElement) {
  const target = state.chat;
  if (!target) {
    view?.dispose();
    view = null;
    root.replaceChildren(h("div", { class: "empty" }, h("p", {}, t("Pick a session in the list or start a new one."))));
    return;
  }
  if (!view || view.target !== target) {
    view?.dispose();
    view = new ChatView(target);
    const v = view;
    v.start().catch((e: unknown) => v.list.note(errMsg(e), "error"));
  }
  root.replaceChildren(view.el);
}
