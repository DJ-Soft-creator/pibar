// The queue in front of Pi's prompts: LLM limits per provider and per user (src/shared/llmLimits.ts).
//
// A prompt that starts a new turn needs a slot of the provider its process works with ("provider/model id"). Without
// a limit it runs at once; with one it waits and the chat is told ("pibar_queue" events: waiting with a position,
// started, cancelled, failed). The slot is held for the whole turn and given back when Pi settles (agent_settled),
// the process ends, the prompt fails or an admin-less lease runs out. A message that arrives while a turn of the
// session is running goes to Pi's own queue (steer / follow-up) and needs no slot.
//
// "Queue message" in the webapp: the prompt first waits for the sessions that work or wait at that moment, also without
// any limit, so it runs on when the phone is locked. The waiting messages live in memory: a restart of the server drops them.
//
// The limits are per server: sessions of the desktop app (which start Pi themselves) do not count here.
import { GateCancelled, SlotGate, type LlmLimit, type ProviderStatus, type Ticket } from "./slotGate.js";
import type { PiManager } from "./host/pi.js";

/** Pi's answer to a prompt that PiBar holds back: accepted, it starts when a slot is free */
const WAITING_ANSWER = { type: "response", command: "prompt", success: true, data: { disposition: "waiting" } };

interface Held {
  user: string;
  /** Slot of the provider; null = not asked for yet (other sessions come first) or no provider known */
  ticket: Ticket | null;
  provider: string;
  /** The prompt that waits; null once it was sent */
  cmd: Record<string, unknown> | null;
  /** Messages written while it waits: they follow it */
  more: Record<string, unknown>[];
  /** Processes that have to settle first (the user queued the message behind them) */
  after: Set<number>;
  /** Last position told to the chat */
  told: number;
}

export class LlmGate {
  private readonly gate: SlotGate;
  private readonly held = new Map<number, Held>();
  private sweeper: NodeJS.Timeout | null = null;

  constructor(
    private readonly pi: PiManager,
    leaseMs?: number,
  ) {
    this.gate = new SlotGate({
      leaseMs,
      onChange: () => this.tellPositions(),
      onExpire: (t) => {
        for (const [handle, h] of this.held) if (h.ticket?.id === t.id) this.held.delete(handle);
      },
    });
    // a turn is over (or the process is gone): its slot goes to the next one
    pi.addListener({
      onEvent: (handle, _seq, event) => {
        if ((event as { type?: unknown }).type === "agent_settled") this.done(handle);
      },
      onExit: (handle) => this.done(handle),
    });
  }

  setLimits(limits: LlmLimit[]) {
    this.gate.setLimits(limits);
  }

  status(): ProviderStatus[] {
    return this.gate.status();
  }

  /** Every minute: check for expired slots, and keep processes with a waiting message from being closed as idle */
  start() {
    this.stop();
    this.sweeper = setInterval(() => this.tick(), 60_000);
    this.sweeper.unref();
  }

  tick() {
    this.gate.sweep();
    for (const [handle, h] of this.held) if (h.cmd) this.pi.touch(handle);
  }

  stop() {
    if (this.sweeper) clearInterval(this.sweeper);
    this.sweeper = null;
  }

  /** Does this session's prompt wait for a slot or for other sessions? */
  waiting(handle: number): boolean {
    return this.held.get(handle)?.cmd != null;
  }

  /** What the chat is told while a message waits; null = none does */
  waitingNotice(handle: number): Record<string, unknown> | null {
    const h = this.held.get(handle);
    if (!h?.cmd) return null;
    const messages = [h.cmd, ...h.more].map((c) => (typeof c.message === "string" ? c.message : ""));
    return { type: "pibar_queue", state: "waiting", provider: h.provider, position: h.told, after: h.after.size, messages };
  }

  /**
   * Send a command of a user to a process. A prompt that would start a turn waits for the processes in `after` (the
   * user queued it) and then for a slot of its provider; everything else goes straight to Pi. A second message while
   * one waits lines up behind it. "abort" also takes waiting messages back.
   */
  async send(handle: number, user: string, cmd: Record<string, unknown>, after: number[] = []): Promise<Record<string, unknown>> {
    if (cmd.type === "abort" && this.waiting(handle)) {
      this.cancel(handle);
      return { type: "response", command: "abort", success: true };
    }
    // PiBar's internal privacy handshake must finish before the real prompt may enter the queue.
    if (cmd.type !== "prompt" || (typeof cmd.message === "string" && cmd.message.startsWith("/subsession-context ")))
      return this.pi.send(handle, cmd);
    const held = this.held.get(handle);
    if (held?.cmd) {
      held.more.push(cmd);
      this.tell(handle);
      return WAITING_ANSWER;
    }
    // a turn of this session runs (or is about to): the message joins Pi's own queue
    if (held || this.pi.info(handle)?.streaming) return this.pi.send(handle, cmd);
    const entry: Held = { user, ticket: null, provider: "", cmd, more: [], after: new Set(after), told: 0 };
    if (entry.after.size) {
      this.held.set(handle, entry);
      this.tell(handle);
      return WAITING_ANSWER;
    }
    const provider = await this.providerOf(handle);
    if (provider === null) return this.pi.send(handle, cmd);
    return this.takeSlot(handle, entry, provider);
  }

  /** Ask for a slot of the provider: the prompt goes out now, or when it is its turn */
  private async takeSlot(handle: number, entry: Held, provider: string): Promise<Record<string, unknown>> {
    const ticket = this.gate.request({ provider, user: entry.user });
    entry.ticket = ticket;
    entry.provider = provider;
    this.held.set(handle, entry);
    if (ticket.state === "active") return this.begin(handle, entry);

    entry.told = ticket.position();
    this.tell(handle);
    ticket.ready.then(
      () => {
        if (this.held.get(handle) === entry) void this.begin(handle, entry).catch(() => {});
      },
      (e: unknown) => {
        // released while waiting: cancel() told the chat already; a lost race with a closed process ends here
        if (!(e instanceof GateCancelled)) this.fail(handle, entry, e);
      },
    );
    return WAITING_ANSWER;
  }

  /** The other sessions are done: on to the slot of the provider */
  private async resume(handle: number, entry: Held) {
    try {
      const provider = await this.providerOf(handle);
      if (this.held.get(handle) !== entry || !entry.cmd) return;
      await (provider === null ? this.begin(handle, entry) : this.takeSlot(handle, entry, provider));
    } catch {
      /* begin() told the chat */
    }
  }

  /** The provider of the model the process works with; asks Pi once when it is not known yet. null = could not be found out */
  private async providerOf(handle: number): Promise<string | null> {
    let m = this.pi.modelOf(handle);
    if (!m) {
      await this.pi.send(handle, { type: "get_state" }).catch(() => {});
      m = this.pi.modelOf(handle);
    }
    return m?.provider ?? null;
  }

  /** Send the prompt and what was written behind it; a prompt Pi refuses gives the slot back at once */
  private async begin(handle: number, entry: Held): Promise<Record<string, unknown>> {
    const cmd = entry.cmd;
    entry.cmd = null;
    if (!cmd) return WAITING_ANSWER;
    // the chat only needs this when it was told to wait
    if (this.toldWaiting.delete(entry)) this.pi.notice(handle, { type: "pibar_queue", state: "started", provider: entry.provider });
    try {
      const answer = await this.pi.send(handle, cmd);
      // refused, or handled by an extension without a turn (a slash command): no agent_settled will come
      const disposition = (answer.data as { disposition?: unknown } | undefined)?.disposition;
      const noTurn = answer.success === false || disposition === "handled";
      const more = entry.more.splice(0);
      if (noTurn) this.done(handle);
      for (const m of more) {
        if (noTurn) await this.send(handle, entry.user, m);
        else await this.pi.send(handle, { ...m, streamingBehavior: "followUp" });
      }
      return answer;
    } catch (e) {
      this.fail(handle, entry, e);
      throw e;
    }
  }

  /** Entries whose chat was told to wait */
  private readonly toldWaiting = new WeakSet<Held>();

  private tell(handle: number) {
    const h = this.held.get(handle);
    const notice = this.waitingNotice(handle);
    if (!h || !notice) return;
    this.toldWaiting.add(h);
    this.pi.notice(handle, notice);
  }

  private fail(handle: number, entry: Held, e: unknown) {
    if (this.held.get(handle) !== entry) return;
    this.pi.notice(handle, { type: "pibar_queue", state: "failed", provider: entry.provider, error: e instanceof Error ? e.message : String(e) });
    this.done(handle);
  }

  /** Take back the waiting messages (abort) and tell the chat */
  private cancel(handle: number) {
    const h = this.held.get(handle);
    if (!h) return;
    h.cmd = null;
    this.pi.notice(handle, { type: "pibar_queue", state: "cancelled", provider: h.provider });
    this.done(handle);
  }

  /** The turn of a process is over (or its message was taken back): give its slot back, sessions queued behind it move on */
  private done(handle: number) {
    const h = this.held.get(handle);
    if (h) {
      // a process that ends while its prompt waits has nobody left to tell
      this.held.delete(handle);
      h.ticket?.release();
    }
    for (const [other, e] of this.held) {
      if (!e.cmd || !e.after.delete(handle)) continue;
      if (e.after.size) this.tell(other);
      else void this.resume(other, e);
    }
  }

  /** The queue moved: tell the waiting chats their new place */
  private tellPositions() {
    for (const [handle, h] of this.held) {
      if (!h.cmd || !h.ticket) continue;
      const position = h.ticket.position();
      if (position === 0 || position === h.told) continue;
      h.told = position;
      this.tell(handle);
    }
  }
}
