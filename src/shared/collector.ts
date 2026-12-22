// The collector of the quick bar: notes that pile up and go as one message some minutes after the last note of
// their target. Pure logic only – the entries live in the caller's storage (localStorage on the desktop) and the
// timer belongs to the caller (src/main/collector.ts, package P8); tested in collector.test.ts.
//
// Every function returns new data and leaves the entries it was given alone, so a failed save or a rejected send
// cannot lose a note: the caller keeps its array until the send succeeded.

import type { QuickTarget } from "./api";
import { collectMinutes } from "./barTarget";

/** One collected note: what was written or dictated, when it came in, and to which target it belongs */
export interface CollectorEntry {
  id: string;
  /** Collected at (ms since epoch) */
  at: number;
  text: string;
  /** Target of the note: the key from groupOfTarget (a day target carries its journal day) */
  target: string;
}

/** The notes of one target that are ready to be sent as a single message */
export interface CollectedGroup {
  target: string;
  /** Its entries, oldest first */
  entries: CollectorEntry[];
  /** When the last entry came in (ms since epoch) */
  at: number;
  /** When this group becomes due: `at` + the minutes to wait (ms since epoch) */
  dueAt: number;
}

/** An object with string keys; anything else (null, an array, a number) counts as empty */
function record(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

/** Id of a new entry: time and randomness, so a note keeps its id over a restart of the window */
export function newEntryId(now = Date.now(), random = Math.random()): string {
  return `c${now.toString(36)}-${random.toString(36).slice(2, 8).padEnd(6, "0")}`;
}

/**
 * Key of the target an entry belongs to: notes of two targets never end up in one message. A bar target keeps the
 * slot it came from and, with the mode "day", its journal day, so notes of two days stay apart.
 */
export function groupOfTarget(target: QuickTarget, date?: string): string {
  if (target.kind === "bar") {
    const slot = target.slot === "alternative" ? "alternative" : "standard";
    const day = target.date ?? date ?? "";
    return day ? `bar:${slot}:${day}` : `bar:${slot}`;
  }
  if (target.kind === "tab" && target.key) return `tab:${target.key}`;
  if (target.kind === "session" && target.hostId && target.path) return `session:${target.hostId}|${target.path}`;
  if (target.projectId) return `${target.kind}:project:${target.projectId}`;
  return `${target.kind}${target.hostId ? `:${target.hostId}` : ""}`;
}

/**
 * What is stored, repaired: storage survives a crash and older versions, so an entry that is no object or has no
 * text at all is dropped (there is nothing to send), a broken time becomes 0 (due right away), a missing id gets
 * one of its own, and an id used twice keeps its last entry. A note's text is never rewritten.
 */
export function cleanEntries(raw: unknown): CollectorEntry[] {
  if (!Array.isArray(raw)) return [];
  const byId = new Map<string, CollectorEntry>();
  raw.forEach((v, i) => {
    const e = record(v);
    const text = typeof e.text === "string" ? e.text : "";
    if (!text.trim()) return;
    const id = typeof e.id === "string" && e.id ? e.id : `c-${i}`;
    const at = typeof e.at === "number" && Number.isFinite(e.at) ? e.at : 0;
    const target = typeof e.target === "string" ? e.target : "";
    byId.set(id, { ...e, id, at, text, target });
  });
  return [...byId.values()];
}

/**
 * Add a note. The array given is left as it is and a copy comes back: the caller saves that one, so a failed save
 * changes nothing. An entry whose id is already there replaces it in its place (dictating again over a note keeps
 * the order of the list), otherwise the note goes to the end.
 */
export function addEntry(entries: CollectorEntry[], entry: CollectorEntry): CollectorEntry[] {
  const at = entries.findIndex((e) => e.id === entry.id);
  const next = [...entries];
  if (at < 0) next.push({ ...entry });
  else next[at] = { ...entry };
  return next;
}

/**
 * Remove a note by id. An id that is not in the list changes nothing: removing the same note twice – or removing
 * what a failed send already took – is not an error and must not look like one.
 */
export function removeEntry(entries: CollectorEntry[], id: string): CollectorEntry[] {
  return entries.filter((e) => e.id !== id);
}

/**
 * The groups that are due now: each target waits `minutes` after its **last** entry (a note that comes in restarts
 * the wait), earliest due first, entries of a group oldest first. An empty list means nothing is due yet – it is
 * not a failure, and the entries stay where they are until the caller sends them.
 */
export function dueGroups(entries: CollectorEntry[], now: number, minutes: number): CollectedGroup[] {
  const wait = collectMinutes(minutes) * 60_000;
  const groups = new Map<string, CollectedGroup>();
  for (const e of cleanEntries(entries)) {
    const g = groups.get(e.target);
    if (!g) groups.set(e.target, { target: e.target, entries: [e], at: e.at, dueAt: e.at + wait });
    else {
      g.entries.push(e);
      if (e.at > g.at) {
        g.at = e.at;
        g.dueAt = e.at + wait;
      }
    }
  }
  const due: CollectedGroup[] = [];
  for (const g of groups.values()) if (g.dueAt <= now) due.push(g);
  for (const g of due) g.entries.sort((a, b) => a.at - b.at);
  return due.sort((a, b) => a.dueAt - b.dueAt || a.target.localeCompare(b.target));
}

/** When the next group becomes due (the countdown line in the bar); null = nothing is collected */
export function nextDueAt(entries: CollectorEntry[], minutes: number): { target: string; at: number } | null {
  const wait = collectMinutes(minutes) * 60_000;
  let best: { target: string; at: number } | null = null;
  for (const e of cleanEntries(entries)) if (!best || e.at > best.at) best = { target: e.target, at: e.at + wait };
  return best;
}

/** `14:03` in local time (the list in the bar and the `[14:03]` of a collected message); "" when unusable */
export function clockTime(at: number): string {
  if (!Number.isFinite(at) || at < 0) return "";
  const d = new Date(at);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/**
 * The countdown of the bar's line as text: minutes and seconds below an hour ("7:12"), hours and minutes above
 * it ("1:05"). A time that has passed is "0:00" – the group is due and the main window is sending it.
 */
export function countdownText(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return h ? `${h}:${pad(m)}` : `${m}:${pad(s)}`;
}

/** The notes of one target, oldest first: what the bar's row counts and lists (other targets stay out) */
export function notesOf(entries: CollectorEntry[], target: string): CollectorEntry[] {
  return cleanEntries(entries)
    .filter((e) => e.target === target)
    .sort((a, b) => a.at - b.at);
}

/**
 * The message the notes become: the heading with the number of notes, then one paragraph per note with its time
 * ("Gesammelte Notizen (3):\n\n[14:03] …\n\n[14:10] …"). The heading is a parameter so this stays free of any
 * language (the caller passes t("Collected notes")); an empty heading falls back to the number. No notes give "" –
 * the caller then has nothing to send, which is not an error.
 */
export function composeCollected(entries: CollectorEntry[], heading: string): string {
  const list = [...cleanEntries(entries)].sort((a, b) => a.at - b.at);
  if (!list.length) return "";
  const head = (typeof heading === "string" ? heading : "").trim() || String(list.length);
  const body = list.map((e) => {
    const time = clockTime(e.at);
    return time ? `[${time}] ${e.text}` : e.text;
  });
  return `${head} (${list.length}):\n\n${body.join("\n\n")}`;
}

// ---------- The bridge to the bar (spec 2.6): the store lives in the main window (rule 2c) ----------

/**
 * The event names between the quick bar (src/quick/collect.ts) and the main window (src/main/collector.ts).
 * Bar → main: a note, "send now", "remove", "give me the state". Main → bar: the state to draw.
 */
export const CollectorEvent = {
  /** the bar collected a note: the text, its time and the target it belongs to */
  add: "quick-collect",
  /** the bar wants the notes of one target sent now (⌘Enter or the row's button) */
  sendNow: "collector-send-now",
  /** the bar dropped one note (the × in the list) */
  remove: "collector-remove",
  /** the bar asks for the state; the main window sends it on its own after every change */
  request: "collector-request",
  /** the state the bar draws: every note, the minutes to wait and why a target could not send */
  state: "collector-state",
} as const;

/** A collected note on its way from the bar to the main window (which works out the target key from it) */
export interface QuickCollect {
  /** The bar's id for this note, so the same note twice is one entry and not two */
  id: string;
  /** Collected at (ms since epoch); missing or unusable = the main window's own clock */
  at: number;
  text: string;
  /** The target as the bar resolved it (`plan().send`); the main window resolves it again when it sends */
  target: QuickTarget;
}

/** One note the bar wants gone (`collector-remove`) */
export interface CollectorRemove {
  id: string;
}

/** The notes of one target the bar wants sent now (`collector-send-now`) */
export interface CollectorSendNow {
  target: QuickTarget;
}

/** Why one target could not send; `target: ""` = a failure that belongs to no single target */
export interface CollectorError {
  target: string;
  msg: string;
}

/** What the main window tells the bar: the whole store, the minutes and the failures (rule 2b: shown, not empty) */
export interface CollectorState {
  /** Minutes to wait after the last note (ui.bar.collect.minutes) */
  minutes: number;
  /** Every collected note, whatever its target */
  entries: CollectorEntry[];
  /** Targets that could not send: the bar shows the note and keeps trying every minute */
  errors: CollectorError[];
}
