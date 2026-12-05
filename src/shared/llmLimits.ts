// LLM limits, the part the desktop and the admin page need: parse and clean the limits ("macmini" = 1, "pc" = 2, a cloud
// provider = 4, optionally capped per user), take the provider of a model key, and decide how many subagents of a
// session run at the same time. The queue itself lives in the webapp server (webapp/src/server/slotGate.ts, which
// repeats parseLimit and cleanLlmLimits because the server imports nothing from here – keep them in step).
import type { LlmLimit } from "./api";
import { splitModelKey } from "./presets";

/** Highest value of a limit; also what "at the same time" without a number stands for */
export const MAX_PARALLEL = 99;

/** Provider of a "provider/model id" key; "" when the key has none */
export function providerOfModel(key: string): string {
  return splitModelKey(key.trim())?.provider ?? "";
}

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

/**
 * How many subagents of one session may run at once: the session's own choice (SessionMeta.parallel, 1 = one after
 * another), otherwise the global number (ui.subagentLimit, MAX_PARALLEL = no limit), otherwise the older global mode
 * (ui.subagentMode: "parallel" = no limit, anything else = one at a time). Applies to PiBar's own child sessions and,
 * via /subsession-parallel, to the runs of the subsession extension.
 */
export function subagentLimit(
  sessionParallel: number | undefined,
  mode: "sequential" | "parallel" | undefined,
  globalLimit?: number,
): number {
  return parseLimit(sessionParallel) ?? parseLimit(globalLimit) ?? (mode === "parallel" ? MAX_PARALLEL : 1);
}

/** Choices of the limit in the settings and the session menu (MAX_PARALLEL = no limit) */
export const SUBAGENT_LIMITS = [1, 2, 3, 4, 6, 8, MAX_PARALLEL];
