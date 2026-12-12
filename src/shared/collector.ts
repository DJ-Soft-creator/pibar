// The collecting store of the bar: notes typed or dictated into the bar wait here and go out as one message
// `minutes` after the last note of their target. Pure logic (entries, groups per target, the due ones, the message
// text), tested in collector.test.ts; the timer, localStorage and sending live in src/main/collector.ts.
import type { QuickSubmit, QuickTarget } from "./api";
import { clampMinutes } from "./barTarget";

/** What the bar chose for a new session of the target (preset, model, thinking level); an existing session keeps its own */
export type SendFields = Pick<QuickSubmit, "model" | "thinking" | "preset">;

/** One collected note: when it was added (ms), its text and the target it was meant for (a day target has the journal date) */
export interface CollectEntry {
  id: string;
  at: number;
  text: string;
  target: QuickTarget;
  /** The bar's model choice when the note was made; the newest one of a group goes with its message */
  send?: SendFields;
}

/** The entries of one target; due `dueAt` (ms) = last entry + minutes */
export interface CollectGroup {
  key: string;
  target: QuickTarget;
  /** Oldest first */
  entries: CollectEntry[];
  dueAt: number;
}

/** Stable id of an entry: time and randomness */
export function newEntryId(now = Date.now(), random = Math.random()): string {
  return `c${now.toString(36)}-${random.toString(36).slice(2, 8).padEnd(6, "0")}`;
}

/** JSON with sorted keys: the same target always gives the same key, whatever the order of its fields */
export function targetKey(target: QuickTarget): string {
  const o = target as unknown as Record<string, unknown>;
  const sorted: Record<string, unknown> = {};
  for (const k of Object.keys(o).sort()) if (o[k] !== undefined) sorted[k] = o[k];
  return JSON.stringify(sorted);
}

/** Add a note at the end; a note without text changes nothing. Returns a new list. */
export function addEntry(
  entries: CollectEntry[],
  text: string,
  target: QuickTarget,
  now = Date.now(),
  id = newEntryId(now),
  send?: SendFields,
): CollectEntry[] {
  const t = text.trim();
  return t ? [...entries, { id, at: now, text: t, target, ...(send ? { send } : {}) }] : entries;
}

/** The stored entries from their JSON text; anything that is not a well-formed note is dropped (a broken store gives none) */
export function parseEntries(raw: string | null | undefined): CollectEntry[] {
  let list: unknown;
  try {
    list = JSON.parse(raw ?? "[]");
  } catch {
    return [];
  }
  if (!Array.isArray(list)) return [];
  return list.filter(
    (e): e is CollectEntry =>
      typeof e === "object" &&
      e !== null &&
      typeof e.id === "string" &&
      typeof e.at === "number" &&
      Number.isFinite(e.at) &&
      typeof e.text === "string" &&
      !!e.text.trim() &&
      typeof e.target === "object" &&
      e.target !== null &&
      typeof e.target.kind === "string",
  );
}

/** The model choice that goes with the message of a group: the one of its newest note that has one */
export function groupFields(entries: CollectEntry[]): SendFields {
  const withFields = [...entries].sort((a, b) => b.at - a.at).find((e) => e.send);
  return withFields?.send ?? { model: null, thinking: null, preset: null };
}

/** Remove a note by its id. Returns a new list. */
export function removeEntry(entries: CollectEntry[], id: string): CollectEntry[] {
  return entries.filter((e) => e.id !== id);
}

/** The entries grouped per target (in the order the targets first appear), with the time each group is due */
export function groupEntries(entries: CollectEntry[], minutes: number): CollectGroup[] {
  const wait = clampMinutes(minutes) * 60_000;
  const groups = new Map<string, CollectGroup>();
  for (const e of entries) {
    const key = targetKey(e.target);
    const g = groups.get(key) ?? { key, target: e.target, entries: [], dueAt: 0 };
    g.entries.push(e);
    groups.set(key, g);
  }
  for (const g of groups.values()) {
    g.entries.sort((a, b) => a.at - b.at);
    g.dueAt = g.entries[g.entries.length - 1]!.at + wait;
  }
  return [...groups.values()];
}

/** The groups that are due at `now`: `minutes` have passed since the last entry of their target (not the first) */
export function dueGroups(entries: CollectEntry[], now: number, minutes: number): CollectGroup[] {
  return groupEntries(entries, minutes).filter((g) => g.dueAt <= now);
}

/**
 * The message of a group: "<heading> (<count>):" and each note as "[HH:MM] text" (local time of the entry), separated by
 * blank lines. The heading comes from the caller (already translated), e.g. "Collected notes".
 */
export function composeCollected(entries: CollectEntry[], heading: string): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  const lines = [...entries]
    .sort((a, b) => a.at - b.at)
    .map((e) => {
      const d = new Date(e.at);
      return `[${pad(d.getHours())}:${pad(d.getMinutes())}] ${e.text}`;
    });
  return `${heading} (${lines.length}):\n\n${lines.join("\n\n")}`;
}
