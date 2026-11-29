// Slot queue behind the LLM limits of the webapp: how many prompts may run at the same time per provider ("macmini" = 1,
// "pc" = 2, a cloud provider = 4), optionally capped per user. Pure logic without timers or I/O; llmGate.ts connects it
// to Pi's processes. The webapp server imports nothing from src/shared, so the few helpers it shares with the
// desktop and the admin page (parseLimit, cleanLlmLimits, MAX_PARALLEL) exist here and in src/shared/llmLimits.ts –
// keep the two in step (both have tests).
//
// The key is the provider part of "provider/model id", so every host and model that points to the same provider name
// counts against the same limit. One slot is held for a whole turn (from the prompt to Pi's agent_settled), not for
// single API calls: Pi sends those itself.

/** Limit of simultaneous prompts for one provider (AppSettings.llmLimits, src/shared/api.ts LlmLimit) */
export interface LlmLimit {
  provider: string;
  /** Prompts at the same time, all users together (1–99) */
  max: number;
  /** Prompts at the same time per user, below `max`; absent = only the total counts */
  perUser?: number;
}

/** Highest value of a limit */
export const MAX_PARALLEL = 99;

/** A whole number from 1 to MAX_PARALLEL; undefined for anything else (empty, 0, text, decimals) */
export function parseLimit(v: unknown): number | undefined {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
  if (typeof n !== "number" || !Number.isInteger(n) || n < 1) return undefined;
  return Math.min(n, MAX_PARALLEL);
}

/**
 * Clean a list edited by hand: trim the provider, drop rows without provider or without a valid limit, keep the first
 * row of a provider (case does not matter), drop a per-user value that is not valid or not below the total.
 */
export function cleanLlmLimits(list: LlmLimit[]): LlmLimit[] {
  const seen = new Set<string>();
  const out: LlmLimit[] = [];
  for (const row of list) {
    const provider = String(row.provider ?? "").trim();
    const max = parseLimit(row.max);
    if (!provider || max === undefined || seen.has(provider.toLowerCase())) continue;
    seen.add(provider.toLowerCase());
    const perUser = parseLimit(row.perUser);
    out.push(perUser !== undefined && perUser < max ? { provider, max, perUser } : { provider, max });
  }
  return out;
}

/** Error text for a list an admin sends (a row that cleanLlmLimits would drop silently), null = fine */
export function validateLlmLimits(list: unknown): string | null {
  if (!Array.isArray(list)) return "llmLimits must be a list";
  const seen = new Set<string>();
  for (const row of list) {
    if (typeof row !== "object" || row === null) return "llmLimits rows must be objects";
    const r = row as Record<string, unknown>;
    const provider = typeof r.provider === "string" ? r.provider.trim() : "";
    if (!provider) return "Every limit needs a provider";
    if (seen.has(provider.toLowerCase())) return `Provider ${provider} is listed twice`;
    seen.add(provider.toLowerCase());
    if (parseLimit(r.max) === undefined) return `Limit of ${provider}: a whole number from 1 to ${MAX_PARALLEL}`;
    if (r.perUser !== undefined && r.perUser !== null && r.perUser !== "" && parseLimit(r.perUser) === undefined)
      return `Per-user limit of ${provider}: a whole number from 1 to ${MAX_PARALLEL}`;
  }
  return null;
}

/** The limit of a provider (case-insensitive), undefined = no limit */
export function limitFor(limits: LlmLimit[], provider: string): LlmLimit | undefined {
  const p = provider.trim().toLowerCase();
  return limits.find((l) => l.provider.trim().toLowerCase() === p);
}

// ---------------------------------------------------------------------------------------------------- the gate

export interface SlotRequest {
  /** Provider the prompt goes to ("" is a provider of its own without a limit) */
  provider: string;
  /** Who asked; the per-user limit and the fair order count per user */
  user: string;
}

/** A request for a slot: `ready` resolves when it runs, rejects with GateCancelled when it was released before */
export interface Ticket {
  readonly id: number;
  readonly provider: string;
  readonly user: string;
  readonly state: "waiting" | "active" | "done";
  readonly ready: Promise<void>;
  /** Place in the queue of its provider (1 = next), 0 when it runs or is done; an estimate, the order is by user */
  position(): number;
  /** Give the slot back, or leave the queue; safe to call more than once */
  release(): void;
}

export class GateCancelled extends Error {
  constructor() {
    super("Waiting for a free slot was cancelled");
  }
}

/** What a provider is busy with now (the admin page of the limits) */
export interface ProviderStatus {
  provider: string;
  /** 0 = no limit */
  max: number;
  perUser: number;
  active: number;
  waiting: number;
}

interface Entry {
  id: number;
  provider: string;
  user: string;
  state: "waiting" | "active" | "done";
  since: number;
  grantedAt: number;
  resolve: () => void;
  reject: (e: Error) => void;
}

export interface GateOptions {
  /** A slot that is not given back after this long is taken away (a crashed turn must not block the others) */
  leaseMs?: number;
  now?: () => number;
  /** Called after the queue changed (granted, released, new limits): the caller refreshes the waiting messages */
  onChange?: () => void;
  /** Called for a slot taken away by the lease */
  onExpire?: (ticket: Ticket) => void;
}

export class SlotGate {
  private limits: LlmLimit[] = [];
  private entries: Entry[] = [];
  private nextId = 1;
  /** Order in which users were last served, for the fair order (higher = served later) */
  private served = new Map<string, number>();
  private tick = 0;
  private readonly leaseMs: number;
  private readonly now: () => number;

  constructor(private readonly opts: GateOptions = {}) {
    this.leaseMs = opts.leaseMs ?? 6 * 60 * 60_000;
    this.now = opts.now ?? Date.now;
  }

  /** New limits; waiting requests move on at once when a limit grew */
  setLimits(list: LlmLimit[]): void {
    this.limits = cleanLlmLimits(list);
    this.pump();
    this.opts.onChange?.();
  }

  /** Ask for a slot: runs at once when the provider has room and the user is below the per-user limit */
  request(req: SlotRequest): Ticket {
    let resolve!: () => void;
    let reject!: (e: Error) => void;
    const ready = new Promise<void>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    // a ticket nobody awaits (released while waiting) must not end up as an unhandled rejection
    ready.catch(() => {});
    const e: Entry = {
      id: this.nextId++,
      provider: req.provider,
      user: req.user,
      state: "waiting",
      since: this.now(),
      grantedAt: 0,
      resolve,
      reject,
    };
    this.entries.push(e);
    this.pump();
    return this.ticketOf(e, ready);
  }

  /** Take away slots held longer than the lease; returns how many */
  sweep(): number {
    const now = this.now();
    let n = 0;
    for (const e of [...this.entries]) {
      if (e.state !== "active" || now - e.grantedAt < this.leaseMs) continue;
      this.finish(e);
      n++;
      this.opts.onExpire?.(this.ticketOf(e, Promise.resolve()));
    }
    if (n) {
      this.pump();
      this.opts.onChange?.();
    }
    return n;
  }

  /** Busy providers and those with a limit (admin page) */
  status(): ProviderStatus[] {
    const names = new Map<string, string>();
    for (const l of this.limits) names.set(l.provider.toLowerCase(), l.provider);
    for (const e of this.entries) if (!names.has(e.provider.toLowerCase())) names.set(e.provider.toLowerCase(), e.provider);
    return [...names.entries()].map(([key, provider]) => {
      const l = limitFor(this.limits, provider);
      const mine = this.entries.filter((e) => e.provider.toLowerCase() === key);
      return {
        provider,
        max: l?.max ?? 0,
        perUser: l?.perUser ?? 0,
        active: mine.filter((e) => e.state === "active").length,
        waiting: mine.filter((e) => e.state === "waiting").length,
      };
    });
  }

  private ticketOf(e: Entry, ready: Promise<void>): Ticket {
    return {
      id: e.id,
      provider: e.provider,
      user: e.user,
      get state() {
        return e.state;
      },
      ready,
      position: () => this.positionOf(e),
      release: () => this.release(e),
    };
  }

  private finish(e: Entry): void {
    e.state = "done";
    this.entries = this.entries.filter((x) => x !== e);
  }

  private release(e: Entry): void {
    if (e.state === "done") return;
    const wasWaiting = e.state === "waiting";
    this.finish(e);
    if (wasWaiting) e.reject(new GateCancelled());
    this.pump();
    this.opts.onChange?.();
  }

  private activeOf(provider: string, user?: string): number {
    const key = provider.toLowerCase();
    return this.entries.filter((e) => e.state === "active" && e.provider.toLowerCase() === key && (user === undefined || e.user === user)).length;
  }

  /** May this waiting entry start now? Room at the provider and below the per-user limit */
  private canStart(e: Entry): boolean {
    const l = limitFor(this.limits, e.provider);
    if (!l) return true;
    if (this.activeOf(e.provider) >= l.max) return false;
    return l.perUser === undefined || this.activeOf(e.provider, e.user) < l.perUser;
  }

  /** Fair order of the waiting entries of a provider: users with fewer running turns first, then the user served longest ago, then first come */
  private order(provider: string): Entry[] {
    const key = provider.toLowerCase();
    return this.entries
      .filter((e) => e.state === "waiting" && e.provider.toLowerCase() === key)
      .sort(
        (a, b) =>
          this.activeOf(provider, a.user) - this.activeOf(provider, b.user) ||
          (this.served.get(a.user) ?? 0) - (this.served.get(b.user) ?? 0) ||
          a.id - b.id,
      );
  }

  private positionOf(e: Entry): number {
    if (e.state !== "waiting") return 0;
    return this.order(e.provider).indexOf(e) + 1;
  }

  /** Start waiting entries while there is room, in the fair order, provider by provider */
  private pump(): void {
    for (let moved = true; moved; ) {
      moved = false;
      const providers = new Set(this.entries.filter((e) => e.state === "waiting").map((e) => e.provider.toLowerCase()));
      for (const key of providers) {
        const first = this.entries.find((e) => e.state === "waiting" && e.provider.toLowerCase() === key);
        if (!first) continue;
        // the first one in the fair order that may start (a user at the per-user limit does not block the others)
        const next = this.order(first.provider).find((e) => this.canStart(e));
        if (!next) continue;
        next.state = "active";
        next.grantedAt = this.now();
        this.served.set(next.user, ++this.tick);
        next.resolve();
        moved = true;
      }
    }
  }
}
