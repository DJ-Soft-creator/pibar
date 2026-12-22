// The volatile state of the quick bar: what it holds while it is open, and nothing that belongs in the settings
// (target mode, alternative, pinned and the call tap stay in `ui.bar` – rule 2c, see src/shared/barTarget.ts).
// No DOM and no Tauri here, so the choice logic in pick.ts can be tested on it (pick.test.ts).
//
// Two rules shape this file: every opening takes its own generation number (`gen`), so asynchronous work of an
// older opening is dropped instead of committing over a newer one (rule 2b), and a value is only written after it
// was checked – `sending` is the latch that keeps two sends from going out at once (rule 2a/2b).

import type { AppConfig, QuickTarget, SessionInfo } from "../shared/api";
import type { QuickSent } from "../main/quickBridge";
import type { ScreenGrant } from "../shared/screenGrant";
import type { FileAttachment } from "../shared/attach";
import { parseValue, placeOf, type BarSlot, type JournalDay } from "../shared/barPick";

/** The session of the main window, told by `main-active` (the target "Current") */
export interface ActiveSession {
  hostId: string;
  path: string | null;
  title: string;
}

/** A screenshot taken with ⌘⇧2 (Rust command `capture_screen`) */
export interface Capture {
  path: string;
  data: string;
  mimeType: string;
}

export interface BarState {
  /** Settings as the bar last read them (null until the first read succeeded) */
  config: AppConfig | null;
  /** Session lists per host; a host that cannot be read simply has no entry */
  sessions: Map<string, SessionInfo[]>;
  activeSession: ActiveSession | null;
  capture: Capture | null;
  /** What a screenshot goes as: image, recognised text, or both */
  mode: "image" | "ocr" | "both";
  ocrText: string | null;
  ocrRunning: Promise<string | null> | null;
  /** a screenshot is being taken: the bar must not close on a lost focus */
  busy: boolean;
  /** `ui.bar.pinned` as a copy for drawing only – every change goes through `set_bar_pinned` (rule 2c) */
  pinned: boolean;
  files: FileAttachment[];
  /** the file dialog is open (it takes the focus from the bar) */
  picking: boolean;
  /** the user picked a preset, model or thinking level since the bar opened */
  touched: boolean;
  /** screen access granted in the bar that the next message or utterance takes along (null = none) */
  grant: ScreenGrant | null;
  /** a send is running: the latch against a second one (rule 2b) */
  sending: boolean;
  /** every opening gets its own number; asynchronous work commits only while it is still current */
  gen: number;
  // ---------- the choice (spec 2.3), volatile: it is not written into the settings ----------

  /** the target of this slot sends */
  slot: BarSlot;
  /** the night the slot was chosen in; the alternative goes back to standard once it changes */
  slotNight: string;
  /** the dropdown value the user picked in this opening; null = the configured target */
  manual: string | null;
  /** the night answer given in this bar (also stored on the device until the next switch time) */
  night: "keep" | "new" | null;
  /** the session the bar sent to last (`quick-sent` of the main window) */
  last: QuickSent | null;
  /** the journal day the day target writes to, worked out when the bar opened or the target changed */
  day: JournalDay | null;
}

/** A state for a bar that has not opened yet */
export function freshState(): BarState {
  return {
    config: null,
    sessions: new Map(),
    activeSession: null,
    capture: null,
    mode: "image",
    ocrText: null,
    ocrRunning: null,
    busy: false,
    pinned: false,
    files: [],
    picking: false,
    touched: false,
    grant: null,
    sending: false,
    gen: 0,
    slot: "standard",
    slotNight: "",
    manual: null,
    night: null,
    last: null,
    day: null,
  };
}

/** The state of the one bar this window is (index.ts passes it to the picker and the renderers) */
export const state: BarState = freshState();

/** Take the number of a new opening: asynchronous work of an older one is dropped when it commits (rule 2b) */
export function beginOpen(): number {
  return ++state.gen;
}

/** Is this still the opening the asynchronous work belongs to? */
export function isOpening(gen: number): boolean {
  return gen === state.gen;
}

/** The first host of the settings: the fallback of a target that names no project (src/main/quickBridge.ts) */
export function fallbackPlace(): { hostId: string; dir: string } {
  const first = state.config?.hosts[0];
  return { hostId: first?.id ?? "", dir: first?.defaultDir ?? "" };
}

/**
 * The target a send uses when the user picked one by hand: the kinds of 2.0.0 (`active`, `new`, `session`) as
 * quickBridge.ts understands them. The configured target (`CONFIGURED`) never comes through here – picking it again
 * counts as no manual choice (see pick.ts setManual).
 */
export function manualTarget(value: string): QuickTarget {
  const parsed = parseValue(value);
  if (parsed.kind === "active") return { kind: "active" };
  if (parsed.kind === "project") {
    const place = placeOf({ mode: "new", projectId: parsed.key }, state.config?.projects ?? []);
    return { kind: "new", hostId: place.hostId || undefined, cwd: place.dir || "~", projectId: parsed.key };
  }
  if (!parsed.hostId) return { kind: "new", cwd: "~" };
  if (parsed.kind === "new") {
    const host = state.config?.hosts.find((h) => h.id === parsed.hostId);
    return { kind: "new", hostId: parsed.hostId, cwd: host?.defaultDir || "~" };
  }
  const s = state.sessions.get(parsed.hostId)?.find((x) => x.path === parsed.path);
  const own = state.config?.sessionMeta?.[`${parsed.hostId}|${parsed.path}`]?.name;
  return {
    kind: "session",
    hostId: parsed.hostId,
    path: parsed.path,
    cwd: s?.cwd ?? "~",
    title: own || s?.name || s?.title || "",
  };
}
