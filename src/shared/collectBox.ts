// Collected messages of a session (desktop and webapp): instead of sending, a message is put aside, and later all of
// them go out as one. The notes and the choice "always collect" live per session in this device's localStorage; every
// call reads the store fresh, so two windows see the same notes. Nothing is sent by itself. Notes and the message
// they become are those of the quick bar's collector (collector.ts). Tested in collectBox.test.ts.
import { cleanEntries, composeCollected, newEntryId, notesOf, type CollectorEntry } from "./collector";

export type BoxStorage = Pick<Storage, "getItem" | "setItem">;

interface Doc {
  /** `target` is the session's key */
  notes: CollectorEntry[];
  /** Sessions in which Enter and the send button collect */
  on: string[];
}

export class CollectBox {
  constructor(
    private readonly store: () => BoxStorage,
    private readonly name: string,
  ) {}

  private read(): Doc {
    let raw: string | null = null;
    try {
      raw = this.store().getItem(this.name);
      const d = JSON.parse(raw || "{}") as Partial<Record<keyof Doc, unknown>>;
      const on = Array.isArray(d.on) ? d.on.filter((k): k is string => typeof k === "string") : [];
      return { notes: cleanEntries(d.notes), on };
    } catch {
      // unreadable: keep what was there under another name instead of writing over it
      if (raw) this.store().setItem(`${this.name}.broken`, raw);
      return { notes: [], on: [] };
    }
  }

  /** Throws when the device cannot keep it; the caller then keeps the text in the input */
  private write(d: Doc) {
    this.store().setItem(this.name, JSON.stringify(d));
  }

  /** The session's notes, oldest first */
  notes(session: string): CollectorEntry[] {
    return notesOf(this.read().notes, session);
  }

  add(session: string, text: string, now = Date.now()) {
    if (!text.trim()) return;
    const d = this.read();
    this.write({ ...d, notes: [...d.notes, { id: newEntryId(now), at: now, text, target: session }] });
  }

  /** Take notes out, by id: sent, removed, or back in the input */
  drop(ids: string[]) {
    const d = this.read();
    this.write({ ...d, notes: d.notes.filter((n) => !ids.includes(n.id)) });
  }

  /** Does this session collect by default? */
  isOn(session: string): boolean {
    return this.read().on.includes(session);
  }

  setOn(session: string, on: boolean) {
    const d = this.read();
    const rest = d.on.filter((k) => k !== session);
    this.write({ ...d, on: on ? [...rest, session] : rest });
  }

  /** A new session got its file and with it another key: its notes follow */
  move(from: string, to: string) {
    const d = this.read();
    if (from === to || (!d.on.includes(from) && !d.notes.some((n) => n.target === from))) return;
    this.write({
      notes: d.notes.map((n) => (n.target === from ? { ...n, target: to } : n)),
      on: [...new Set(d.on.map((k) => (k === from ? to : k)))],
    });
  }
}

/** The message the notes become: one note goes as it is, several with heading and time */
export function collectedMessage(notes: CollectorEntry[], heading: string): string {
  return notes.length === 1 ? notes[0]!.text : composeCollected(notes, heading);
}
