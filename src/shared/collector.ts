// Collecting store of the quick bar (spec 2.6), pure logic: entries with time and target, which groups are due
// X minutes after their last entry, and the collected message as one text. The storage itself (localStorage in the
// main window) and the timers live in src/main/collector.ts; tested in collector.test.ts.

/** One collected text: when it came in and where it goes (bar target key; "day" targets carry the journal day) */
export interface CollectorEntry {
  /** Stable id of the entry */
  id: string;
  /** Time it was collected (ms since epoch) */
  at: number;
  text: string;
  /** Target key of the bar (e.g. "day:2026-12-11" or a session key); entries of different targets never mix */
  target: string;
}

/** A new entry id: time and randomness, like the pending-session ids (pendingSessions.ts) */
export function newEntryId(now = Date.now(), random = Math.random()): string {
  return `c-${now.toString(36)}-${random.toString(36).slice(2, 8).padEnd(6, "0")}`;
}

/** Add an entry (empty texts are dropped) and return the new list; the input stays untouched */
export function addEntry(
  entries: CollectorEntry[],
  entry: { text: string; target: string; at?: number; id?: string },
  now = Date.now(),
  random = Math.random(),
): CollectorEntry[] {
  if (!entry.text.trim()) return entries;
  return [
    ...entries,
    { id: entry.id ?? newEntryId(now, random), at: entry.at ?? now, text: entry.text, target: entry.target },
  ];
}

/** Drop the entry with this id and return the new list; the input stays untouched */
export function removeEntry(entries: CollectorEntry[], id: string): CollectorEntry[] {
  return entries.filter((e) => e.id !== id);
}

/** One due group: all entries of a target, ready to send as one message */
export interface DueGroup {
  target: string;
  /** Time the group became due (ms): X minutes after its last entry */
  due: number;
  entries: CollectorEntry[];
}

/**
 * The groups that are due now: entries grouped per target, a group due X minutes after the LAST entry of its
 * target. Ordered by due time; groups still waiting are left out.
 */
export function dueGroups(entries: CollectorEntry[], now: number, minutes: number): DueGroup[] {
  const wait = Math.min(120, Math.max(1, Math.round(Number.isFinite(minutes) ? minutes : 10))) * 60_000;
  const byTarget = new Map<string, CollectorEntry[]>();
  for (const e of entries) {
    const list = byTarget.get(e.target);
    if (list) list.push(e);
    else byTarget.set(e.target, [e]);
  }
  const due: DueGroup[] = [];
  for (const [target, list] of byTarget) {
    const last = Math.max(...list.map((e) => e.at));
    const at = last + wait;
    if (at <= now) due.push({ target, due: at, entries: list });
  }
  return due.sort((a, b) => a.due - b.due);
}

const pad = (n: number) => String(n).padStart(2, "0");

/**
 * The collected message as one text (spec 2.6): the heading given by the caller (its `t()` text, language
 * independent here), the count, then one paragraph per entry with its local time:
 * `Gesammelte Notizen (2):\n\n[14:03] …\n\n[14:10] …`
 */
export function composeCollected(entries: CollectorEntry[], heading: string): string {
  const rows = entries.map((e) => {
    const d = new Date(e.at);
    return `[${pad(d.getHours())}:${pad(d.getMinutes())}] ${e.text}`;
  });
  return `${heading} (${entries.length}):\n\n${rows.join("\n\n")}`;
}
