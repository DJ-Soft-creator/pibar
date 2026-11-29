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
 * another), otherwise the global setting (ui.subagentMode: "parallel" = no limit, anything else = one at a time).
 */
export function subagentLimit(
  sessionParallel: number | undefined,
  mode: "sequential" | "parallel" | undefined,
): number {
  return parseLimit(sessionParallel) ?? (mode === "parallel" ? MAX_PARALLEL : 1);
}
