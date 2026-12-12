// Decisions of the bar's collecting store that the quick window and the main window share, as pure functions (tested in
// collectRules.test.ts): what Enter and ⌘Enter do, which target can be collected for, the message of a send that
// takes the collection along, which groups are to go out now (due, not busy, not just failed), what the bar shows
// for a group (status, countdown) and the events between the two windows.
import type { QuickTarget } from "./api";
import {
  addEntry,
  composeCollected,
  dueGroups,
  groupEntries,
  type CollectEntry,
  type CollectGroup,
  type SendFields,
} from "./collector";
import { cleanTitle } from "./format";

/** Events between the bar and the main window (the store lives in the main window, src/main/collector.ts) */
export const COLLECT_EVENTS = {
  /** bar → main: a note for the store (`CollectIn`) */
  collect: "quick-collect",
  /** bar → main: send a group now (`CollectSendNow`) */
  sendNow: "collector-send-now",
  /** bar → main: drop a note (`CollectRemove`) */
  remove: "collector-remove",
  /** bar → main: tell me what is collected (the bar was opened) */
  request: "collector-request",
  /** main → bar: what is collected (`CollectState`) */
  state: "collector-state",
} as const;

export interface CollectIn {
  /** Names the note in `quick-failed` when the main window could not keep it, so the bar gives the text back */
  id: string;
  text: string;
  target: QuickTarget;
  send?: SendFields;
}
export interface CollectSendNow {
  key: string;
}
export interface CollectRemove {
  id: string;
}

/** A group as the bar shows it */
export interface GroupView {
  key: string;
  label: string;
  /** When the group goes out (ms): the last note plus the minutes of quiet */
  dueAt: number;
  /** The last send failed: the next try (ms) */
  retryAt?: number;
  /** A send is under way */
  sending: boolean;
  entries: { id: string; at: number; text: string }[];
}
export interface CollectState {
  groups: GroupView[];
}

/** A failed send is tried again after this long */
export const RETRY_MS = 60_000;

export type SubmitAction =
  /** nothing to do (empty field, nothing collected) */
  | "none"
  /** the normal send; with collecting on, the collection of the target goes along */
  | "send"
  /** put the text into the store */
  | "collect"
  /** send the collection of the target now (⌘Enter on an empty field) */
  | "flush";

/**
 * What Enter (`now` false) and ⌘Enter or the send button (`now` true) do. With collecting off everything sends as
 * before. On: Enter collects text; a message with an attachment or screenshot always goes at once (the collection of
 * its target in front); ⌘Enter sends at once with the collection, or just the collection when the field is empty.
 */
export function submitAction(i: {
  enabled: boolean;
  now: boolean;
  hasText: boolean;
  hasAttachments: boolean;
  hasGroup: boolean;
}): SubmitAction {
  if (!i.hasText && !i.hasAttachments) return i.enabled && i.now && i.hasGroup ? "flush" : "none";
  if (!i.enabled || i.hasAttachments || i.now) return "send";
  return "collect";
}

/**
 * The target a note is stored for. "Current session" would mean another session by the time the note goes out, so it is
 * pinned to the session open now (`cwd` from the session list); one that has no file yet cannot be pinned (null: that
 * message is sent at once instead). Every other target is kept as it is.
 */
export function collectTarget(
  target: QuickTarget,
  active: { hostId: string; path: string | null; title: string } | null,
  cwd: string,
): QuickTarget | null {
  if (target.kind !== "active") return target;
  if (!active?.path) return null;
  return { kind: "session", hostId: active.hostId, path: active.path, cwd, title: active.title };
}

/**
 * The text of a send that takes the collection of its target along, and the ids of the notes that go with it. Without
 * notes the text is unchanged. With an attachment the collection stands in front of the message; without one the text
 * becomes the newest note of the collection.
 */
export function mergeCollected(
  entries: CollectEntry[],
  text: string,
  hasAttachments: boolean,
  heading: string,
  now = Date.now(),
): { text: string; ids: string[] } {
  if (!entries.length) return { text, ids: [] };
  const ids = entries.map((e) => e.id);
  const note = text.trim();
  if (!note) return { text: composeCollected(entries, heading), ids };
  if (hasAttachments) return { text: `${composeCollected(entries, heading)}\n\n${note}`, ids };
  return { text: composeCollected(addEntry(entries, note, entries[0]!.target, now, "-"), heading), ids };
}

/**
 * The groups to send now: due (`minutes` since the last note), not being sent already, and not tried less than
 * `RETRY_MS` ago without success.
 */
export function groupsToSend(
  entries: CollectEntry[],
  minutes: number,
  now: number,
  failedAt: ReadonlyMap<string, number>,
  busy: ReadonlySet<string>,
): CollectGroup[] {
  return dueGroups(entries, now, minutes).filter((g) => {
    if (busy.has(g.key)) return false;
    const failed = failedAt.get(g.key);
    return failed === undefined || now - failed >= RETRY_MS;
  });
}

/** A short name of a target for the bar's line when more than one target has notes */
export function describeTarget(
  target: QuickTarget,
  words: { standard: string; alternative: string; fresh: string; session: string },
): string {
  switch (target.kind) {
    case "bar":
      return target.date ? `📓 ${target.date}` : target.slot === "alternative" ? words.alternative : words.standard;
    case "new":
      return words.fresh;
    case "session":
    case "tab":
      return cleanTitle(target.title ?? "") || words.session;
    default:
      return words.session;
  }
}

/** The groups of the store as the bar shows them (see `groupsToSend` for what `failedAt` and `busy` mean) */
export function groupViews(
  entries: CollectEntry[],
  minutes: number,
  failedAt: ReadonlyMap<string, number>,
  busy: ReadonlySet<string>,
  label: (target: QuickTarget) => string,
): GroupView[] {
  return groupEntries(entries, minutes).map((g) => {
    const failed = failedAt.get(g.key);
    return {
      key: g.key,
      label: label(g.target),
      dueAt: g.dueAt,
      ...(failed !== undefined ? { retryAt: failed + RETRY_MS } : {}),
      sending: busy.has(g.key),
      entries: g.entries.map((e) => ({ id: e.id, at: e.at, text: e.text })),
    };
  });
}

export interface GroupStatus {
  kind: "wait" | "retry" | "sending";
  /** Seconds until it goes out (wait) or is tried again (retry) */
  seconds: number;
}

/** What the line of a group says at `now`: waiting for its time, sending, or waiting to try again after a failure */
export function groupStatus(g: Pick<GroupView, "dueAt" | "retryAt" | "sending">, now: number): GroupStatus {
  const secs = (ms: number) => Math.max(0, Math.ceil((ms - now) / 1000));
  if (g.sending) return { kind: "sending", seconds: 0 };
  if (g.retryAt !== undefined && now < g.retryAt) return { kind: "retry", seconds: secs(g.retryAt) };
  if (g.dueAt <= now) return { kind: "sending", seconds: 0 };
  return { kind: "wait", seconds: secs(g.dueAt) };
}

/** "7:12" (minutes:seconds), "1:05:00" from an hour on */
export function countdown(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const pad = (n: number) => String(n).padStart(2, "0");
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`;
}

/** "14:03": local time of a note */
export function clock(at: number): string {
  const d = new Date(at);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/** The beginning of a note for the list: one line, at most `max` characters */
export function snippet(text: string, max = 60): string {
  const one = text.replace(/\s+/g, " ").trim();
  return one.length > max ? `${one.slice(0, max - 1)}…` : one;
}
