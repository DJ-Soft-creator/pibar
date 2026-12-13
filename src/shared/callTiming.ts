// Time rules of a running recording (spec 2.4, package P2): how long it has been going (shown in the call bar as
// "Recording mm:ss") and the question after 30 minutes with its 5-minute timeout. Pure functions on timestamps, so
// the tests can pass any clock; tested in callTiming.test.ts.

/** A recording that runs this long asks whether it should go on (ms) */
export const ASK_AFTER_MS = 30 * 60_000;
/** No answer to that question within this long: the recording ends and its text becomes a draft (ms) */
export const ASK_TIMEOUT_MS = 5 * 60_000;
/** The length of a recording in this many minutes is asked about */
export const ASK_MINUTES = Math.round(ASK_AFTER_MS / 60_000);

/** A duration in ms as "mm:ss" (more than an hour keeps counting: "75:03") */
export function mmss(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/**
 * Whether the 30-minute question is due for a recording that started at `since` (0 = no recording) and has not been
 * asked about yet (`asked`).
 */
export function askDue(since: number, now: number, asked: boolean): boolean {
  return since > 0 && !asked && now - since >= ASK_AFTER_MS;
}

/** Whether a question that opened at `askedAt` has had no answer for 5 minutes (0 = no question open) */
export function askTimedOut(askedAt: number, now: number): boolean {
  return askedAt > 0 && now - askedAt >= ASK_TIMEOUT_MS;
}

/** Minutes a recording has been running, at least 1 (the question says "30 Min") */
export function askMinutes(ms: number): number {
  return Math.max(1, Math.round(ms / 60_000));
}
