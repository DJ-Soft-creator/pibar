// Bar part of the settings dialog: the double tap that starts a call ("Quick launcher" section), with its status and
// the check against the double tap that opens the bar (tapConflict), and the "PiBar" section with the targets, collecting
// and the main window (src/main/barTargetSettings.ts). One getter gives the whole ui.bar back.
import { api, type BarCfg, type DoubleTapStatus, type ModelPreset, type Project } from "../shared/api";
import { cleanBar, tapConflict } from "../shared/barTarget";
import { h, toast } from "../shared/dom";
import { t } from "../shared/i18n";
import { descendants } from "../shared/subprojects";
import { projectUnits } from "../shared/projects";
import { barTargetSettings } from "./barTargetSettings";

export interface BarSettings {
  /** Rows for the "Quick launcher" section, in order: the double tap for calls */
  rows: HTMLElement[];
  /** Rows for the "PiBar" section, in order: targets, collecting, main window */
  targetRows: HTMLElement[];
  /** false = the choices cannot be saved (the reason is shown); check before changing anything */
  check(): boolean;
  /** ui.bar with the choices of this part; keeps everything else (pinned is owned by Rust) */
  get(current: BarCfg | undefined): BarCfg;
  /** Tell the Rust core the new call shortcut and give the projects of day targets their day-session settings */
  apply(): Promise<void>;
}

/** The projects in the order of the list: each main project followed by its subprojects */
function listed(projects: Project[]): Project[] {
  return projectUnits(projects)
    .flatMap((u) => u.projects)
    .flatMap((p) => [p, ...descendants(projects, p.id).map((d) => d.project)]);
}

/**
 * @param barTap the select of the bar's own double tap (ui.doubleTap), compared with the call's choice
 * @param options the key choices, as the select of the bar's double tap offers them
 * @param statusText status line for a key choice and the listener status
 * @param projects the projects (AppConfig.projects): targets point to them; a day target gets `daily` on its project
 * @param presets the model presets a target can start its new sessions with
 */
export function barSettings(
  current: BarCfg | undefined,
  barTap: HTMLSelectElement,
  options: [string, string][],
  statusText: (choice: string, st: DoubleTapStatus | "") => string,
  projects: Project[],
  presets: ModelPreset[],
): BarSettings {
  const cfg = cleanBar(current);
  const targets = barTargetSettings(cfg, listed(projects), presets);
  const cur = cfg.callTap;
  const sel = h(
    "select",
    { "data-testid": "call-tap" },
    ...options.map(([v, l]) => h("option", { value: v, selected: v === cur }, l)),
  ) as HTMLSelectElement;
  const hint = h("p", { class: "hint" }, "");

  const conflict = () => tapConflict(barTap.value, sel.value);
  const conflictText = () => t("This key already opens the bar (double tap above). Pick another key for calls.");
  const show = async () => {
    if (conflict()) {
      hint.textContent = conflictText();
      hint.style.color = "var(--danger)";
      return;
    }
    const st = await api.doubleTapStatus().catch(() => "" as const);
    // the conflict may have come up while the status was loading
    if (conflict()) return;
    hint.textContent = sel.value === "off" ? t("No double tap for calls.") : statusText(sel.value, st);
    hint.style.color = st === "permission" && sel.value !== "off" ? "var(--danger)" : "";
  };
  void show();
  sel.addEventListener("change", show);
  barTap.addEventListener("change", show);

  return {
    rows: [h("div", { class: "row" }, h("label", {}, t("Double tap for call")), sel), hint],
    targetRows: targets.rows,
    check: () => {
      if (conflict()) {
        void show();
        toast(conflictText(), "err");
        return false;
      }
      const problem = targets.problem();
      if (problem) toast(problem, "err");
      return !problem;
    },
    get: (now) => ({ ...cleanBar(now), ...targets.get(), callTap: sel.value }),
    apply: async () => {
      targets.ensureDaily(projects);
      await api.setCallTap(sel.value).catch(() => {});
    },
  };
}
