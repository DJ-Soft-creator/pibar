// The "PiBar" section of the settings (spec 2.3) as pure logic: the edited draft of the bar's targets, its check
// (a mode, a project that exists, minutes 1 … 120) and the write step – a project a target points at gets the
// standard day settings when it has none, an existing `daily` is never overwritten, and a failed save puts the
// project back and lets the error reach the caller (rules 2a/2b). No DOM, no Tauri: the caller passes its
// projects and the save itself (src/main/barTargetSettings.ts). Tested in barTargetEdit.test.ts.

import type { BarCfg, DailyCfg, Project } from "./api";
import { BAR_MODES, MAX_COLLECT_MINUTES, MIN_COLLECT_MINUTES } from "./barTarget";
import type { BarTarget } from "./api";
import { cleanDaily } from "./daily";
import { type Msg } from "./i18n";

/** A target as the settings dialog edits it: text fields, not yet checked */
export interface BarTargetDraft {
  mode: string;
  /** Project id as the dropdown holds it ("" = none) */
  projectId: string;
  /** Preset id for the new sessions of this target ("" = the project's, then the settings) */
  preset: string;
}

/** The "PiBar" section of the settings as it was edited */
export interface BarSettingsDraft {
  standard: BarTargetDraft;
  /** The alternative target is only stored when this is on */
  alternativeOn: boolean;
  alternative: BarTargetDraft;
  /** Collecting (P8 uses it): stored here, the switch alone changes nothing yet */
  collectOn: boolean;
  /** Minutes of quiet before a collected message goes, as the field holds it */
  minutes: string;
  /** "Show the main window after sending" (default on) */
  showMain: boolean;
}

/** What a valid draft means in `ui.bar`; the fields of this section only (the caller merges them) */
export interface BarSettingsValue {
  standard: BarTarget;
  /** null = off (no ⇄ switch in the bar) */
  alternative: BarTarget | null;
  collect: { enabled: boolean; minutes: number };
  showMain: boolean;
}

/** One draft target, checked: an unknown mode and a project that does not exist are refused */
function checkTarget(
  draft: BarTargetDraft,
  projects: Project[],
  requireProject: boolean,
): { target?: BarTarget; message?: Msg } {
  if (!BAR_MODES.includes(draft.mode as BarTarget["mode"])) return { message: "Unknown bar target mode" };
  const id = draft.projectId.trim();
  const mode = draft.mode as BarTarget["mode"];
  if (!id) return requireProject ? { message: "Day sessions need a project" } : { target: { mode } };
  if (!projects.some((p) => p.id === id)) return { message: "The chosen project no longer exists" };
  return { target: { mode, projectId: id, preset: draft.preset.trim() || undefined } };
}

/**
 * The edited "PiBar" section as values to write, or the reason it cannot be written. A refused value never
 * reaches the configuration: the caller keeps the dialog open and shows `message` (rule 2a).
 */
export function checkBarSettings(
  draft: BarSettingsDraft,
  projects: Project[],
): { value?: BarSettingsValue; message?: Msg } {
  const std = checkTarget(draft.standard, projects, draft.standard.mode === "day");
  if (std.message) return { message: std.message };
  const alt = draft.alternativeOn ? checkTarget(draft.alternative, projects, draft.alternative.mode === "day") : {};
  if (alt.message) return { message: alt.message };
  // the minutes field only matters while collecting is on; an empty one then is no refusal
  const minutes = Number(draft.minutes);
  const outOfRange = !Number.isInteger(minutes) || minutes < MIN_COLLECT_MINUTES || minutes > MAX_COLLECT_MINUTES;
  if (draft.collectOn && outOfRange) return { message: "Collecting waits between 1 and 120 minutes" };
  return {
    value: {
      standard: std.target as BarTarget,
      alternative: alt.target ?? null,
      collect: {
        enabled: draft.collectOn,
        minutes: outOfRange ? MIN_COLLECT_MINUTES : minutes,
      },
      showMain: draft.showMain,
    },
  };
}

/** What writing the bar's targets changed */
export interface BarSettingsSaved {
  /** `ui.bar` to write (this section's fields; the caller merges them into the stored settings) */
  bar: Partial<BarCfg>;
  /** The project that got its day settings added (a project that had one keeps its values) */
  project?: Project;
}

/**
 * Validate, then write. `save` receives the checked bar value **before** anything is written: the caller has to
 * put that candidate into the state it persists and then save it (rule 2a – the save must carry exactly this
 * value, never a stale one; src/main/barTargetSettings.ts does that and rolls it back on a failure). Every
 * project a **day** target points at gets the standard day settings when it has none (spec 2.3 – then the
 * webapp shows its journal button too); an existing `daily` is never overwritten and a target in another mode
 * never adds one. When `save` fails the project is put back as it was and the error reaches the caller
 * (rules 2a/2b – no silent default, no half-written settings).
 */
export async function saveBarSettings(
  draft: BarSettingsDraft,
  projects: Project[],
  save: (bar: BarSettingsSaved["bar"]) => Promise<void>,
): Promise<BarSettingsSaved> {
  const checked = checkBarSettings(draft, projects);
  if (!checked.value) throw new Error(checked.message ?? "Unknown bar target mode");
  const value = checked.value;
  // the projects that need day settings, with their value before (undefined = none) for the rollback; only the
  // "day" mode lives from a project's daily settings – "new" and the rest never touch them
  const touched: { project: Project; before: DailyCfg | undefined }[] = [];
  for (const t of [value.standard, value.alternative]) {
    if (t?.mode !== "day" || !t.projectId) continue;
    const p = projects.find((x) => x.id === t.projectId);
    if (p && !p.daily) touched.push({ project: p, before: p.daily });
  }
  for (const { project } of touched) {
    project.daily = cleanDaily(undefined);
    project.updatedAt = Date.now();
  }
  try {
    await save(value as unknown as Partial<BarCfg>);
  } catch (e) {
    for (const { project, before } of touched) {
      if (before === undefined) delete project.daily;
      else project.daily = before;
    }
    throw e;
  }
  return { bar: value as unknown as Partial<BarCfg>, project: touched[0]?.project };
}
