// The state the quick bar keeps while it is open: the config and session lists, the active session of the main
// window, the attachment (screenshot, OCR, files), the pin (📌) and the bar's target choice – which of the two
// targets (⇄) is active, the session the bar last sent to (quick-sent) and the night answer. One module so
// targets.ts, models.ts, attach.ts and index.ts share it instead of importing each other.
import { AppConfig, BarTarget, ModelInfo, QuickTarget, SessionInfo } from "../shared/api";
import { cleanBar } from "../shared/barTarget";
import { cleanNightAnswer, nightStoreKey, type BarSlot, type QuickSentLike } from "../shared/barPick";
import { ymd } from "../shared/daily";
import { mainOf } from "../shared/subprojects";
import { store, targetSel } from "./dom";
import type { FileAttachment } from "../shared/attach";

export interface ActiveInfo {
  hostId: string;
  path: string | null;
  title: string;
}

export const modelsByHost = new Map<string, ModelInfo[] | "loading" | "error">();

/** Storage keys of the bar (all in localStorage, none of them a secret) */
export const K = {
  model: "pibar.quick.model",
  effort: "pibar.quick.effort",
  recent: "pibar.quick.recentModels",
  preset: "pibar.quick.preset",
  slot: "pibar.quick.slot",
  sent: "pibar.quick.lastSent",
};

export interface BarState {
  config: AppConfig | null;
  sessions: Map<string, SessionInfo[]>;
  /** The session the main window has active (main-active event) */
  active: ActiveInfo | null;
  /** Something is being taken or sent: the bar must not close on a focus loss */
  busy: boolean;
  /** The file dialog is open (it takes the focus from the bar) */
  picking: boolean;
  /** The user picked a preset, model or thinking level since the bar opened or the target changed */
  touched: boolean;
  /** 📌 pinned (ui.bar.pinned): the bar stays open when the window loses focus */
  pinned: boolean;
  /** Which of the two bar targets the ⇄ switch shows */
  slot: BarSlot;
  /** The session the bar last sent to (quick-sent), for the "last" mode */
  sent: QuickSentLike | null;
  /** The target of the call that runs in the bar, resolved when the call started (call.ts, spec 1 "Anruf-Ziel");
   *  null = no call. It stays until the call hangs up, so the switch time cannot move it. */
  callTarget: QuickTarget | null;
}

export const S: BarState = {
  config: null,
  sessions: new Map(),
  active: null,
  busy: false,
  picking: false,
  touched: false,
  pinned: false,
  slot: "standard",
  sent: null,
  callTarget: null,
};

// ---------- attachment (attach.ts) ----------

export interface Capture {
  path: string;
  data: string;
  mimeType: string;
}

export const shot: {
  capture: Capture | null;
  mode: "image" | "ocr" | "both";
  ocrText: string | null;
  ocrRunning: Promise<string | null> | null;
  files: FileAttachment[];
} = { capture: null, mode: "image", ocrText: null, ocrRunning: null, files: [] };

// ---------- ui.bar ----------

/** Option value of the bar's own target in the target list (spec 2.3) */
export const BAR_VALUE = "bar";
/** Option value of the "pick" mode: nothing chosen yet, sending is locked until a session is picked */
export const PICK_VALUE = "pick";

/** ui.bar with every field usable (defaults, broken values dropped – src/shared/barTarget.ts) */
export function bar(): ReturnType<typeof cleanBar> {
  return cleanBar(S.config?.ui.bar);
}

/** The target of the ⇄ slot that is active right now */
export function slotTarget(): BarTarget {
  const cfg = bar();
  return (S.slot === "alternative" ? cfg.alternative : cfg.standard) ?? cfg.standard;
}

/** Mode of the active bar target (spec 2.3) */
export function barTargetMode(): BarTarget["mode"] {
  return slotTarget().mode;
}

/** Is the target list on the bar's own target (instead of a manually chosen session)? */
export function isBarPick(): boolean {
  return targetSel.value === BAR_VALUE;
}

/** Is the target list on the "choose a session" entry of the pick mode? Then sending is locked. */
export function isPickEmpty(): boolean {
  return targetSel.value === PICK_VALUE;
}

/**
 * The host whose models the bar lists for the active bar target: the folder project's host (a subproject shares
 * it), else the first host; for "last" the host of the session the bar last sent to.
 */
export function barTargetHostId(): string | undefined {
  const cfg = S.config;
  if (!cfg) return undefined;
  const target = slotTarget();
  if (target.mode === "last") return S.sent?.hostId;
  const projects = cfg.projects ?? [];
  const p = target.projectId ? projects.find((x) => x.id === target.projectId) : undefined;
  const main = p ? (mainOf(projects, p) ?? p) : undefined;
  return main?.hostId ?? cfg.hosts?.[0]?.id;
}

/** Remember which ⇄ slot is shown, with the time it was chosen (the switch time resets it – barPick.ts) */
export function rememberSlot(slot: BarSlot) {
  S.slot = slot;
  store(K.slot, JSON.stringify({ slot, at: Date.now() }));
}

/** The stored ⇄ slot, cleaned (missing or broken = the standard target) */
export function storedSlot(): { slot: BarSlot; at: number } | null {
  try {
    const raw = JSON.parse(store(K.slot) ?? "null") as { slot?: string; at?: number };
    if (raw?.slot !== "standard" && raw?.slot !== "alternative") return null;
    return { slot: raw.slot, at: typeof raw.at === "number" ? raw.at : Date.now() };
  } catch {
    return null;
  }
}

/** The session the bar last sent to, as stored by quick-sent (cleaned; null = nothing yet) */
export function storedSent(): QuickSentLike | null {
  try {
    const raw = JSON.parse(store(K.sent) ?? "null") as QuickSentLike | null;
    if (!raw || typeof raw.key !== "string" || typeof raw.hostId !== "string") return null;
    return raw;
  } catch {
    return null;
  }
}

/** Remember the session a send went to (quick-sent from src/main/quickBridge.ts) */
export function rememberSent(sent: QuickSentLike | null) {
  S.sent = sent;
  store(K.sent, sent ? JSON.stringify(sent) : undefined);
}

// ---------- night answer (spec 2.2) ----------

/** The night answer stored for tonight (key over the date of the night, src/shared/daily.ts nightKey) */
export function storedNight(date: string): "keep" | "new" | null {
  return cleanNightAnswer(store(nightStoreKey(date)) ?? undefined);
}

/** Remember the night answer until the next switch time (a new night has a new date) */
export function rememberNight(date: string, answer: "keep" | "new") {
  store(nightStoreKey(date), answer);
}

/** Today as "YYYY-MM-DD" – the date a night answer is keyed by */
export function today(): string {
  return ymd(new Date());
}
