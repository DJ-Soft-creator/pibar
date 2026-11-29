// The queue in front of Pi's prompts: LLM limits per provider and per user (src/shared/llmLimits.ts).
//
// A prompt that starts a new turn needs a slot of the provider its process works with ("provider/model id"). Without
// a limit it runs at once; with one it waits and the chat is told ("pibar_queue" events: waiting with a position,
// started, cancelled, failed). The slot is held for the whole turn and given back when Pi settles (agent_settled),
// the process ends, the prompt fails or an admin-less lease runs out. A message that arrives while a turn of the
// session is running goes to Pi's own queue (steer / follow-up) and needs no slot.
//
// The limits are per server: sessions of the desktop app (which start Pi themselves) do not count here.
import { GateCancelled, SlotGate, type LlmLimit, type ProviderStatus, type Ticket } from "./slotGate.js";
import { CommandError } from "./commands.js";
import type { PiManager } from "./host/pi.js";

/** Pi's answer to a prompt that PiBar holds back: accepted, it starts when a slot is free */
const WAITING_ANSWER = { type: "response", command: "prompt", success: true, data: { disposition: "waiting" } };

interface Held {
  ticket: Ticket;
  /** The prompt that waits for its slot; null once it was sent */
  cmd: Record<string, unknown> | null;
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
        for (const [handle, h] of this.held) if (h.ticket.id === t.id) this.held.delete(handle);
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

  /** Check for expired slots every minute */
  start() {
    this.stop();
    this.sweeper = setInterval(() => this.gate.sweep(), 60_000);
    this.sweeper.unref();
  }

  stop() {
    if (this.sweeper) clearInterval(this.sweeper);
    this.sweeper = null;
  }

  /** Is this session's prompt waiting for a slot? */
  waiting(handle: number): boolean {
    return this.held.get(handle)?.cmd != null;
  }

  /**
   * Send a command of a user to a process. A prompt that would start a turn takes a slot first (waits for one when
   * the provider is full); everything else goes straight to Pi. "abort" also takes a waiting prompt back.
   */
  async send(handle: number, user: string, cmd: Record<string, unknown>): Promise<Record<string, unknown>> {
    if (cmd.type === "abort" && this.waiting(handle)) {
      this.cancel(handle, "cancelled");
      return { type: "response", command: "abort", success: true };
    }
    if (cmd.type !== "prompt") return this.pi.send(handle, cmd);
    const held = this.held.get(handle);
    if (held?.cmd) throw new CommandError(409, "This session's last message is still waiting for a free slot.");
    // a turn of this session runs (or is about to): the message joins Pi's own queue
    if (held || this.pi.info(handle)?.streaming) return this.pi.send(handle, cmd);
    const provider = await this.providerOf(handle);
    if (provider === null) return this.pi.send(handle, cmd);

    const ticket = this.gate.request({ provider, user });
    const entry: Held = { ticket, cmd, told: 0 };
    this.held.set(handle, entry);
    if (ticket.state === "active") return this.begin(handle, entry);

    entry.told = ticket.position();
    this.pi.notice(handle, { type: "pibar_queue", state: "waiting", provider, position: entry.told });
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

  /** The provider of the model the process works with; asks Pi once when it is not known yet. null = could not be found out */
  private async providerOf(handle: number): Promise<string | null> {
    let m = this.pi.modelOf(handle);
    if (!m) {
      await this.pi.send(handle, { type: "get_state" }).catch(() => {});
      m = this.pi.modelOf(handle);
    }
    return m?.provider ?? null;
  }

  /** The slot is ours: send the prompt; a prompt Pi refuses gives the slot back at once */
  private async begin(handle: number, entry: Held): Promise<Record<string, unknown>> {
    const cmd = entry.cmd;
    entry.cmd = null;
    if (!cmd) return WAITING_ANSWER;
    if (entry.told > 0) this.pi.notice(handle, { type: "pibar_queue", state: "started", provider: entry.ticket.provider });
    try {
      const answer = await this.pi.send(handle, cmd);
      // refused, or handled by an extension without a turn (a slash command): no agent_settled will come
      const disposition = (answer.data as { disposition?: unknown } | undefined)?.disposition;
      if (answer.success === false || disposition === "handled") this.done(handle);
      return answer;
    } catch (e) {
      this.fail(handle, entry, e);
      throw e;
    }
  }

  private fail(handle: number, entry: Held, e: unknown) {
    if (this.held.get(handle) !== entry) return;
    this.pi.notice(handle, { type: "pibar_queue", state: "failed", provider: entry.ticket.provider, error: e instanceof Error ? e.message : String(e) });
    this.done(handle);
  }

  /** Take back a waiting prompt (abort, process closed) and tell the chat */
  private cancel(handle: number, state: "cancelled") {
    const h = this.held.get(handle);
    if (!h) return;
    h.cmd = null;
    this.held.delete(handle);
    h.ticket.release();
    this.pi.notice(handle, { type: "pibar_queue", state, provider: h.ticket.provider });
  }

  /** The turn of a process is over: give its slot back */
  private done(handle: number) {
    const h = this.held.get(handle);
    if (!h) return;
    // a process that ends while its prompt waits has nobody left to tell
    this.held.delete(handle);
    h.ticket.release();
  }

  /** The queue moved: tell the waiting chats their new place */
  private tellPositions() {
    for (const [handle, h] of this.held) {
      if (!h.cmd) continue;
      const position = h.ticket.position();
      if (position === 0 || position === h.told) continue;
      h.told = position;
      this.pi.notice(handle, { type: "pibar_queue", state: "waiting", provider: h.ticket.provider, position });
    }
  }
}
