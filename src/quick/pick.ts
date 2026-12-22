// The quick bar's choice (spec 2.3) and its night question (spec 2.2): what an opening resets, what the ⇄ switch
// does, how the night answer is stored, how `quick-sent` updates the "last" target and which target a send uses.
//
// Rule 2a: nothing is committed before it was checked, and a storage that cannot be written leaves the previous
// answer alone – the error reaches the caller instead of turning into "nothing was stored". Rule 2b: every opening
// takes its own generation, so asynchronous work of an older one commits nothing; a host whose session list cannot
// be read shows a note instead of looking like "there is no session there".
//
// No DOM here: settings, session lists, the device storage and the drawing are injected, so pick.test.ts runs all
// of it without a window (the pattern of focus.ts). P7 (call in the bar) and P8 (collector) resolve their target
// from `plan().send` – there is exactly one place that works the target out.

import type { AppConfig, BarTarget, Project, QuickTarget, SessionInfo } from "../shared/api";
import type { QuickSent } from "../main/quickBridge";
import { errMsg } from "../shared/dom";
import { cleanBar } from "../shared/barTarget";
import {
  CONFIGURED,
  barSend,
  barSwitchAt,
  cleanNightAnswer,
  hasAlternative,
  hasYesterdaySession,
  hostOfKey,
  journalDay,
  nightOf,
  nightStoreKey,
  placeOf,
  slotOnOpen,
  slotTarget,
  targetLabel,
  type BarSlot,
  type JournalDay,
} from "../shared/barPick";
import { cleanDaily } from "../shared/daily";
import { t } from "../shared/i18n";
import { beginOpen, fallbackPlace, isOpening, manualTarget, state } from "./state";

/** Everything the picker needs from the outside: the app, the device storage, the clock and the drawing */
export interface PickDeps {
  /** Settings of the app; throws when they cannot be read (rule 2b: no empty fallback) */
  config(): Promise<AppConfig>;
  /** Session list of one host; throws when the host cannot be read – never an empty list */
  list(hostId: string): Promise<SessionInfo[]>;
  /** Redraw the bar after a change that shows up in it */
  redraw(): void;
  /** Short note in the bar's hint line: a target that cannot send, a host whose list failed */
  note(text: string): void;
  /** The night answer this device stored ("" = none); a storage that cannot be read counts as none */
  readNight(night: string): string;
  /** Store the night answer on this device; throws when it cannot be kept (rule 2a: nothing changes then) */
  writeNight(night: string, answer: "keep" | "new"): void;
  /** The target picked last for "choose in the bar" ("" = none): that mode opens with it again */
  readPick?(): string;
  /** Keep the target picked for "choose in the bar" on this device */
  writePick?(value: string): void;
  /** The time now (the tests pass a fixed one) */
  now(): Date;
}

/** What the bar shows and sends right now (targets.ts draws it, index.ts sends it) */
export interface PickPlan {
  slot: BarSlot;
  /** The target of the slot as it is configured; null = none (an alternative that is not set) */
  barTarget: BarTarget | null;
  mode: BarTarget["mode"];
  /** The dropdown value to show: the manual choice, else the configured target */
  value: string;
  /** The label of the configured target (the dropdown shows it while it is selected) */
  label: string;
  /** Whose host the configured target uses: the project's, the session sent last's or the first host's */
  hostId: string;
  /** The journal day of a day target, null for the other modes */
  day: JournalDay | null;
  /** The night question is due (spec 2.2: only when yesterday's day session really exists) */
  ask: boolean;
  /** Why the bar cannot send right now; "" = it can */
  blocked: string;
  /** What a send carries: `kind: "bar"` for the configured target, the picked session otherwise */
  send: QuickTarget;
}

export interface Picker {
  /**
   * The bar opened: load the settings and the session lists, reset the volatile choice, ask when due. `onReady` is
   * called as soon as the target is known – usually long before every host has answered with its sessions.
   */
  open(onReady?: () => void): Promise<boolean>;
  /** ⇄ pressed: the other target of `ui.bar` (nothing happens without an alternative) */
  toggleSlot(): void;
  /** The user picked another target in the dropdown; null = back to the configured one */
  setManual(value: string | null): void;
  /** The night question answered: stored on the device, then the journal day is worked out again */
  answer(answer: "keep" | "new"): void;
  /** `quick-sent` of the main window: the session the bar sent to last */
  noteSent(sent: QuickSent | null | undefined): void;
  /** What the bar shows and sends right now */
  plan(): PickPlan;
}

/** The session a "last" target points at, as the parts a send needs */
interface LastFrom {
  hostId: string;
  cwd: string;
  key: string;
  path: string;
  title: string;
}

export function createPicker(deps: PickDeps): Picker {
  const projects = () => state.config?.projects ?? [];
  const bar = () => cleanBar(state.config?.ui.bar);
  const switchAt = () => barSwitchAt(state.config?.ui.bar, projects());

  /** Does yesterday's day session really exist? A failure is a note, not a silent "no" (rule 2b) */
  function hasYesterday(project: Project, pattern: string): boolean {
    try {
      return hasYesterdaySession(
        [...state.sessions.values()],
        state.config?.sessionMeta,
        project,
        projects(),
        pattern,
        deps.now(),
      );
    } catch (e) {
      deps.note(errMsg(e));
      return false;
    }
  }

  /** The manual choice a slot starts with: "choose in the bar" keeps the target picked last, the others have none */
  function startPick(): string | null {
    if (slotTarget(bar(), state.slot)?.mode !== "pick") return null;
    return deps.readPick?.() || null;
  }

  /**
   * Is the journal day clear without the session lists? They only matter for the night question; during the day the
   * bar can send at once instead of waiting for the slowest host.
   */
  function dayIsClear(): boolean {
    const target = slotTarget(bar(), state.slot);
    if (target?.mode !== "day") return true;
    const project = placeOf(target, projects()).project;
    if (!project) return true;
    return !journalDay(deps.now(), cleanDaily(project.daily), state.night, true).ask;
  }

  /** The journal day of the target of the current slot, and whether the night rule wants to ask */
  function recompute() {
    const target = slotTarget(bar(), state.slot);
    const place = target ? placeOf(target, projects()) : null;
    if (target?.mode !== "day" || !place?.project) {
      state.day = null;
      return;
    }
    const cfg = cleanDaily(place.project.daily);
    state.day = journalDay(deps.now(), cfg, state.night, hasYesterday(place.project, cfg.pattern));
  }

  /** Host, folder, session or key of the configured target (`from` of the send, see barSend) */
  function fromConfigured(): LastFrom {
    const empty: LastFrom = { hostId: "", cwd: "", key: "", path: "", title: "" };
    const target = slotTarget(bar(), state.slot);
    if (!target) return empty;
    if (target.mode === "last" && state.last) {
      const last = state.last;
      const host = state.config?.hosts.find((h) => h.id === last.hostId);
      const session = last.path ? [...state.sessions.values()].flat().find((s) => s.path === last.path) : undefined;
      // a session without a file keeps its key: the main window opens it as a tab (quickBridge.ts)
      return {
        hostId: last.hostId || hostOfKey(last.key),
        cwd: session?.cwd || host?.defaultDir || "",
        key: last.path ? "" : last.key,
        path: last.path ?? "",
        title: last.name ?? "",
      };
    }
    const place = placeOf(target, projects());
    return {
      hostId: place.hostId || fallbackPlace().hostId,
      cwd: place.dir || fallbackPlace().dir,
      key: "",
      path: "",
      title: "",
    };
  }

  /** Why the bar cannot send right now (spec 2.3: reported, never quietly sent somewhere else) */
  function blocked(target: BarTarget | null, manual: string | null): string {
    if (!target) return t("The bar has no alternative target. Choose one in the settings.");
    if (target.mode === "pick" && !manual) return t("Choose a session in the bar first.");
    if (target.mode !== "day") return "";
    const place = placeOf(target, projects());
    if (!place.project) return t("Day sessions need a project");
    if (!place.dir.trim() || !place.hostId)
      return t("The project of the bar's target has no folder. Set one in the project dialog.");
    return "";
  }

  return {
    async open(onReady) {
      const gen = beginOpen();
      const cfg = await deps.config(); // a failure reaches the caller; nothing of this bar is changed
      if (!isOpening(gen)) return false;
      state.config = cfg;
      // A manual target choice lasts until the bar closes (spec 2.3); the slot keeps its choice until its switch
      // time has passed, and the night answer of this night is read back from the device.
      state.slot = slotOnOpen(state.slot, state.slotNight, deps.now(), switchAt());
      state.manual = startPick();
      state.night = cleanNightAnswer(deps.readNight(nightStoreKey(nightOf(deps.now(), switchAt()))));
      // the journal day belongs to the opening that worked it out; the session lists decide it again below
      state.day = null;
      const clear = dayIsClear();
      if (clear) recompute();
      deps.redraw();
      if (clear) onReady?.();
      // The session lists come from the hosts (SSH may take a while); they decide whether yesterday exists.
      const hosts = cfg.hosts ?? [];
      // Each list shows up as soon as it is there: a host that does not answer holds up nobody else.
      const load = async (hostId: string) => {
        try {
          const list = await deps.list(hostId);
          if (isOpening(gen)) state.sessions.set(hostId, list);
        } catch (e) {
          if (isOpening(gen)) state.sessions.delete(hostId); // a list that failed must not look like an empty one
          throw e;
        } finally {
          if (isOpening(gen)) deps.redraw();
        }
      };
      const lists = await Promise.allSettled(hosts.map((h) => load(h.id)));
      if (!isOpening(gen)) return false;
      recompute();
      deps.redraw();
      // the note comes last, so a redraw does not wipe it right away
      const failed = lists.find((r) => r.status === "rejected");
      if (failed?.status === "rejected") deps.note(errMsg(failed.reason));
      return true;
    },

    toggleSlot() {
      if (!hasAlternative(state.config?.ui.bar)) return; // no alternative set: there is no switch
      state.slot = state.slot === "standard" ? "alternative" : "standard";
      // the choice belongs to this night: at the switch time the bar is back at the standard target (spec 2.3)
      state.slotNight = state.slot === "alternative" ? nightOf(deps.now(), switchAt()) : "";
      state.manual = startPick();
      recompute();
      deps.redraw();
    },

    setManual(value) {
      state.manual = value && value !== CONFIGURED ? value : null;
      if (slotTarget(bar(), state.slot)?.mode === "pick") deps.writePick?.(state.manual ?? "");
      deps.redraw();
    },

    answer(answer) {
      const clean = cleanNightAnswer(answer);
      if (!clean) throw new Error(t("Which journal day?")); // nothing is written for a broken answer
      const night = nightOf(deps.now(), switchAt());
      deps.writeNight(nightStoreKey(night), clean); // throws → the stored answer and the bar stay as they were
      state.night = clean;
      recompute();
      deps.redraw();
    },

    noteSent(sent) {
      if (!sent || (!sent.key && !sent.path)) {
        deps.note(t("The main window did not say where the message went."));
        return;
      }
      // the last target only: an event that arrives during a send or while the night question is open must not
      // touch the text, the attachment, the preset or the answer (rule 2a/2b)
      state.last = sent;
      deps.redraw();
    },

    plan(): PickPlan {
      const target = slotTarget(bar(), state.slot);
      const mode = target?.mode ?? "last";
      const manual = state.manual;
      const info = fromConfigured();
      const reason = blocked(target, manual);
      return {
        slot: state.slot,
        barTarget: target,
        mode,
        value: manual ?? CONFIGURED,
        label: target ? targetLabel(target, projects(), labelInfo(target)) : "",
        hostId: info.hostId,
        day: state.day,
        ask: state.day?.ask === true && !reason,
        blocked: reason,
        send: manual
          ? manualTarget(manual)
          : barSend({ slot: state.slot, mode, day: state.day, from: info, fallback: fallbackPlace() }),
      };
    },
  };
}

/** The parts a label needs that only the bar knows: the day session's name and the session sent last */
function labelInfo(target: BarTarget): { dayName?: string; lastLabel?: string } {
  const info: { dayName?: string; lastLabel?: string } = {};
  if (target.mode === "day" && state.day) info.dayName = state.day.name;
  if (target.mode === "last" && state.last) info.lastLabel = state.last.name || undefined;
  return info;
}
