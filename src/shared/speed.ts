// Speed of the model, measured live per model call: generation (output tokens from the first token to the end) and
// prefill (prompt tokens up to the first token). Prefill counts the tokens the model had to read (input + cache write,
// not cache hits); the time to the first token also holds the network and any queue, so it is a lower bound. Used by
// the desktop statistics (usageStats.ts) and the webapp's (chatSheets.ts).
import { tokensPerSecond } from "./format";
import { t } from "./i18n";

export interface SpeedStats {
  /** Output tokens per second of the last answer */
  lastTps: number | null;
  /** Prompt tokens per second up to the first token of the last answer */
  lastPrefillTps: number | null;
  /** Time to first token of the last answer (ms) */
  lastTtft: number | null;
  /** Sums for the averages */
  genMs: number;
  genTokens: number;
  prefillMs: number;
  prefillTokens: number;
}

export function emptySpeed(): SpeedStats {
  return {
    lastTps: null,
    lastPrefillTps: null,
    lastTtft: null,
    genMs: 0,
    genTokens: 0,
    prefillMs: 0,
    prefillTokens: 0,
  };
}

/** Tokens the model had to read for an answer (cache hits are not read again) */
export function promptTokens(u: { input?: number; cacheWrite?: number } | undefined): number {
  return (u?.input ?? 0) + (u?.cacheWrite ?? 0);
}

/** Add one model call: started at `start`, first token at `first`, done at `end` (ms) */
export function addSpeedSample(
  s: SpeedStats,
  start: number,
  first: number,
  end: number,
  prompt: number,
  output: number,
) {
  const gen = tokensPerSecond(output, end - first);
  if (gen !== null) {
    s.lastTps = gen;
    s.genMs += end - first;
    s.genTokens += output;
  }
  if (start > 0 && first > start) {
    s.lastTtft = first - start;
    const pre = tokensPerSecond(prompt, first - start);
    s.lastPrefillTps = pre;
    if (pre !== null) {
      s.prefillMs += first - start;
      s.prefillTokens += prompt;
    }
  }
}

/** Timer of the model calls of one session: start (request sent, tool done), first token, end (message_end) */
export class SpeedMeter {
  readonly stats = emptySpeed();
  private start = 0;
  private first = 0;

  constructor(private now: () => number = () => performance.now()) {}

  /** A model call starts (agent_start, turn_start, tool_execution_end) */
  begin() {
    this.start = this.now();
    this.first = 0;
  }

  /** A streamed part arrived (text, thinking or tool call delta) */
  token() {
    if (!this.first) this.first = this.now();
  }

  /** The answer is complete */
  end(usage: { input?: number; output?: number; cacheWrite?: number } | undefined) {
    const now = this.now();
    if (this.first && usage?.output)
      addSpeedSample(this.stats, this.start, this.first, now, promptTokens(usage), usage.output);
    this.start = now;
    this.first = 0;
  }
}

const tps = (v: number | null) => (v === null ? "–" : t("{n} tok/s", { n: v }));

/** Rows for a statistics panel: label and value */
export function speedRows(s: SpeedStats): [string, string][] {
  return [
    [t("Generation, last answer"), tps(s.lastTps)],
    [t("Generation, average"), tps(tokensPerSecond(s.genTokens, s.genMs))],
    [t("Prefill, last answer"), tps(s.lastPrefillTps)],
    [t("Prefill, average"), tps(tokensPerSecond(s.prefillTokens, s.prefillMs))],
    [t("Time to first token"), s.lastTtft === null ? "–" : `${(s.lastTtft / 1000).toFixed(1)} s`],
  ];
}
