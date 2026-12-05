// Thinking levels per model. Only a running Pi knows which levels a model supports (get_available_thinking_levels,
// from thinkingLevelMap in models.json); `pi --list-models` only says yes/no. So every session tab remembers the
// levels Pi reported for its model, and places without a running Pi (quick launcher, presets) read them from here.
import { THINKING_LEVELS } from "./format";

const KEY = "pibar.thinkingLevels";

type Cache = Record<string, string[]>;

function load(): Cache {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || "{}") as unknown;
    return v && typeof v === "object" ? (v as Cache) : {};
  } catch {
    return {};
  }
}

/** Remember the levels Pi reported for a model on a host (empty list = nothing known, ignored) */
export function rememberLevels(hostId: string, model: string, levels: string[]): void {
  if (!model || !levels.length) return;
  const c = load();
  const k = `${hostId}|${model}`;
  if (c[k]?.join() === levels.join()) return;
  c[k] = levels;
  try {
    localStorage.setItem(KEY, JSON.stringify(c));
  } catch {
    // storage unavailable: the full list stays the fallback
  }
}

/**
 * Levels to offer for a model ("provider/id"). Known from an earlier session: exactly those (same host first, else
 * any host). Model without thinking: only "off". Otherwise the full list – Pi clamps an unsupported level.
 */
export function levelsFor(
  model: string | null | undefined,
  opts: { hostId?: string | null; thinking?: boolean } = {},
  cache: Cache = load(),
): string[] {
  if (model) {
    if (opts.hostId && cache[`${opts.hostId}|${model}`]) return cache[`${opts.hostId}|${model}`]!;
    const any = Object.keys(cache).find((k) => k.slice(k.indexOf("|") + 1) === model);
    if (any) return cache[any]!;
  }
  if (opts.thinking === false) return ["off"];
  return [...THINKING_LEVELS];
}
