// What the bar's target dropdown holds and how it is chosen, pure logic for the quick window: the values of its
// entries (parse/build), which of the two targets (standard or alternative) is active – the alternative falls back to
// the standard at the day's switch time –, the QuickTarget a send carries, and what blocks a send. Tested in
// barView.test.ts.
import type { BarCfg, BarTarget, Project, QuickTarget } from "./api";
import { cleanDaily, DEFAULT_SWITCH_AT, type NightAnswer } from "./daily";
import { mainOf } from "./subprojects";

export type Slot = "standard" | "alternative";

/** An entry of the target dropdown, as its value says */
export type Choice =
  /** The session open in the main window */
  | { kind: "active" }
  /** A new session on a host */
  | { kind: "new"; hostId: string }
  /** A session file */
  | { kind: "sess"; hostId: string; path: string }
  /** A session without a file yet, by its key "<hostId>|new-…" (the last session of the bar, "last" mode) */
  | { kind: "tab"; key: string; hostId: string }
  /** The standard or alternative target of ui.bar (modes day and new) */
  | { kind: "bar"; slot: Slot }
  /** "Choose a session …": nothing chosen yet */
  | { kind: "pick" };

/** The value of a dropdown entry */
export function choiceValue(c: Choice): string {
  switch (c.kind) {
    case "active":
      return "active";
    case "new":
      return `new|${c.hostId}`;
    case "sess":
      return `sess|${c.hostId}|${c.path}`;
    case "tab":
      return `tab|${c.key}`;
    case "bar":
      return `bar|${c.slot}`;
    default:
      return "pick";
  }
}

/** The entry a dropdown value stands for; an empty or unknown value is "pick" (nothing chosen) */
export function parseChoice(value: string): Choice {
  const [kind = "", ...rest] = value.split("|");
  const tail = rest.join("|");
  switch (kind) {
    case "active":
      return { kind: "active" };
    case "new":
      return { kind: "new", hostId: tail };
    case "sess": {
      const hostId = rest[0] ?? "";
      return { kind: "sess", hostId, path: rest.slice(1).join("|") };
    }
    case "tab":
      return { kind: "tab", key: tail, hostId: tail.split("|")[0] ?? "" };
    case "bar":
      return { kind: "bar", slot: tail === "alternative" ? "alternative" : "standard" };
    default:
      return { kind: "pick" };
  }
}

/** Does the choice name a session that exists already (current, saved or remembered)? Its model is kept. */
export function isExistingChoice(c: Choice): boolean {
  return c.kind === "active" || c.kind === "sess" || c.kind === "tab";
}

/**
 * Does a send with this choice set "the last session of the bar" (mode "last")? Only choices made in the dropdown do;
 * the bar targets of the settings (day, new) are no "last session" – a note in the journal must not take the place
 * of the session the standard target would continue.
 */
export function setsLast(c: Choice): boolean {
  return c.kind !== "bar" && c.kind !== "pick";
}

/** The target of a slot; null = the alternative is off */
export function slotTarget(bar: BarCfg, slot: Slot): BarTarget | null {
  return slot === "alternative" ? (bar.alternative ?? null) : bar.standard;
}

/** The quick bar's saved choice of the slot: which one and when it was chosen (ms) */
export interface SlotSaved {
  slot: Slot;
  at: number;
}

/** The saved slot from its stored text; null for anything else */
export function parseSlotSaved(raw: string | null | undefined): SlotSaved | null {
  try {
    const o = JSON.parse(raw ?? "null") as Partial<SlotSaved> | null;
    if (o && (o.slot === "standard" || o.slot === "alternative") && typeof o.at === "number") {
      return { slot: o.slot, at: o.at };
    }
  } catch {
    /* not saved or broken: the standard counts */
  }
  return null;
}

/** "11.12." in German, "11/12" otherwise: the day and month of a "YYYY-MM-DD" date for a short text; "" for a broken date */
export function shortDate(date: string, lang: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) return "";
  return lang === "de" ? `${m[3]}.${m[2]}.` : `${m[3]}/${m[2]}`;
}

/** The latest switch moment (day change at `switchAt`, "HH:MM") that is not after `now` */
export function lastSwitch(now: Date, switchAt: string): Date {
  const h = Number(switchAt.slice(0, 2));
  const m = Number(switchAt.slice(3, 5));
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate(), h, m, 0, 0);
  return today.getTime() <= now.getTime()
    ? today
    : new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, h, m, 0, 0);
}

/**
 * The switch time that applies to the bar: of the project of its day target (standard first, then the alternative),
 * else the standard time. The alternative returns to the standard when this moment passes.
 */
export function barSwitchAt(bar: BarCfg, projects: Project[]): string {
  for (const t of [bar.standard, bar.alternative]) {
    if (t?.mode !== "day" || !t.projectId) continue;
    const p = projects.find((x) => x.id === t.projectId);
    const main = p ? mainOf(projects, p) : undefined;
    if (main) return cleanDaily(main.daily).switchAt;
  }
  return DEFAULT_SWITCH_AT;
}

/**
 * The slot the bar uses: the saved one, but the alternative only while it is set and only until the day's switch time
 * has passed since it was chosen (then the standard again, so no journal entry lands in the project by mistake).
 */
export function activeSlot(saved: SlotSaved | null, bar: BarCfg, now: Date, switchAt: string): Slot {
  if (!bar.alternative || saved?.slot !== "alternative") return "standard";
  return saved.at < lastSwitch(now, switchAt).getTime() ? "standard" : "alternative";
}

/**
 * The QuickTarget of a send for a bar choice. A day target carries the journal day worked out now and the answer to the
 * night question (the main window must not ask again); a new-session target only its slot.
 */
export function barQuickTarget(slot: Slot, day: { date: string } | null, answer?: NightAnswer): QuickTarget {
  return {
    kind: "bar",
    slot,
    ...(day ? { date: day.date } : {}),
    ...(day && answer ? { night: answer } : {}),
  };
}

/** Why a send has to wait: nothing chosen, the night question is open, or its facts are still loading */
export type SendBlock = "pick" | "night" | "loading";

export function sendBlock(c: Choice, day: { ask: boolean; pending: boolean } | null): SendBlock | null {
  if (c.kind === "pick") return "pick";
  if (day?.ask) return "night";
  if (day?.pending) return "loading";
  return null;
}
