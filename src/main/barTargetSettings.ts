// The "PiBar" section of the settings dialog (spec 2.3): the standard target of the quick bar (mode, project,
// preset), the alternative target (on/off and the same fields), collecting (stored only – P8 uses it) and
// "show the main window after sending".
//
// Rule 2a: the values are checked before anything is written (barTargets.checkBarSettings) – a refused value
// leaves the configuration as it is and shows why here. Writing goes through saveBarSettings: it hands the checked
// bar value to the caller **before** the write, the caller puts it into the settings first (so the save persists
// exactly it, never a stale stand) and puts it back when the save fails; saveBarSettings itself adds the day
// settings to a day-mode project that has none and puts them back when the save fails.
import { BAR_MODES, cleanBar } from "../shared/barTarget";
import { errMsg, h } from "../shared/dom";
import { type Msg, t } from "../shared/i18n";
import { pathName } from "../shared/subprojects";
import { checkBarSettings, saveBarSettings, type BarSettingsDraft } from "../shared/barTargetEdit";
import { saveConfigStrict, state } from "./state";

/** Labels of the four target modes (spec 2.3) */
const MODE_LABELS: Record<string, Msg> = {
  day: "Day session (journal)",
  last: "Last session",
  new: "New session every time",
  pick: "Choose in the bar",
};

/** A select of the four target modes */
function modeSelect(value: string): HTMLSelectElement {
  return h(
    "select",
    { "data-testid": "bar-mode" },
    ...BAR_MODES.map((m) => h("option", { value: m, selected: m === value }, t(MODE_LABELS[m]))),
  ) as HTMLSelectElement;
}

/** Projects with their full name (subprojects as "Main.Sub"), for the two target dropdowns */
function projectSelect(value: string): HTMLSelectElement {
  const list = state.config.projects ?? [];
  return h(
    "select",
    { "data-testid": "bar-project" },
    h("option", { value: "", selected: !value }, t("No project")),
    ...list.map((p) => h("option", { value: p.id, selected: p.id === value }, pathName(list, p))),
  ) as HTMLSelectElement;
}

/** Model presets a target's new sessions can start with ("" = the project's, then the settings) */
function presetSelect(value: string): HTMLSelectElement {
  const presets = state.config.presets ?? [];
  return h(
    "select",
    { "data-testid": "bar-preset" },
    h("option", { value: "", selected: !value }, t("Default of the settings")),
    ...presets.map((p) => h("option", { value: p.id, selected: p.id === value }, p.name)),
  ) as HTMLSelectElement;
}

export interface BarTargetEditor {
  /** The section as it goes into the dialog */
  el: HTMLElement;
  /**
   * Before anything is written: check the whole section (rule 2a). False = the reason is shown here and the
   * dialog keeps its values and stays open.
   */
  check: () => boolean;
  /**
   * Write the section: `ui.bar` in the settings and the day settings of a project that needs them. Saves
   * through state.ts; false = the error is shown and the dialog stays open (nothing was written).
   */
  commit: () => Promise<boolean>;
}

/** The "PiBar" section; the values start from `ui.bar` as it was loaded */
export function barTargetEditor(): BarTargetEditor {
  const bar = cleanBar(state.config.ui.bar);
  const draft = (): BarSettingsDraft => ({
    standard: { mode: stdMode.value, projectId: stdProject.value, preset: stdPreset.value },
    alternativeOn: altOn.checked,
    alternative: { mode: altMode.value, projectId: altProject.value, preset: altPreset.value },
    collectOn: collectOn.checked,
    minutes: minutes.value,
    showMain: showMain.checked,
  });

  const report = h("p", { class: "hint", "data-testid": "bar-target-error" }, "");
  const fail = (msg: string) => {
    report.textContent = msg;
    report.style.color = "var(--danger)";
  };
  const clear = () => {
    report.textContent = "";
    report.style.color = "";
  };

  const stdMode = modeSelect(bar.standard.mode);
  const stdProject = projectSelect(bar.standard.projectId ?? "");
  const stdPreset = presetSelect(bar.standard.preset ?? "");
  const stdProjectRow = h("div", { class: "row" }, h("label", {}, t("Project")), stdProject);
  const stdPresetRow = h("div", { class: "row" }, h("label", {}, t("Model preset for new sessions")), stdPreset);

  const altOn = h("input", { type: "checkbox", checked: !!bar.alternative, style: "width:auto" }) as HTMLInputElement;
  const altMode = modeSelect(bar.alternative?.mode ?? "last");
  const altProject = projectSelect(bar.alternative?.projectId ?? "");
  const altPreset = presetSelect(bar.alternative?.preset ?? "");
  const altProjectRow = h("div", { class: "row" }, h("label", {}, t("Project")), altProject);
  const altPresetRow = h("div", { class: "row" }, h("label", {}, t("Model preset for new sessions")), altPreset);
  const altModeRow = h("div", { class: "row" }, h("label", {}, t("Target")), altMode);
  const altBox = h("div", { "data-testid": "bar-alt-box" }, altModeRow, altProjectRow, altPresetRow);

  const collectOn = h("input", {
    type: "checkbox",
    checked: bar.collect.enabled,
    style: "width:auto",
  }) as HTMLInputElement;
  const minutes = h("input", {
    type: "number",
    min: "1",
    max: "120",
    step: "1",
    value: String(bar.collect.minutes),
    "data-testid": "bar-collect-minutes",
  }) as HTMLInputElement;
  const minutesRow = h("div", { class: "row" }, h("label", {}, t("Collect until (minutes)")), minutes);

  const showMain = h("input", { type: "checkbox", checked: bar.showMain, style: "width:auto" }) as HTMLInputElement;

  /** Project and preset only make sense for the modes that start a session of their own ("day" and "new") */
  const fieldsFor = (mode: HTMLSelectElement, projectRow: HTMLElement, presetRow: HTMLElement) => {
    const show = () => {
      const own = mode.value === "day" || mode.value === "new";
      projectRow.style.display = own ? "" : "none";
      presetRow.style.display = own ? "" : "none";
    };
    mode.addEventListener("change", show);
    show();
  };
  fieldsFor(stdMode, stdProjectRow, stdPresetRow);
  fieldsFor(altMode, altProjectRow, altPresetRow);

  const collectShow = () => (minutesRow.style.display = collectOn.checked ? "" : "none");
  collectOn.addEventListener("change", collectShow);
  collectShow();
  const altShowAll = () => (altBox.style.display = altOn.checked ? "" : "none");
  altOn.addEventListener("change", () => {
    altShowAll();
    clear();
  });
  altShowAll();

  const el = h(
    "div",
    { class: "bar-targets" },
    h("div", { class: "sub-head" }, t("Standard target")),
    h("div", { class: "row" }, h("label", {}, t("Target")), stdMode),
    stdProjectRow,
    stdPresetRow,
    h(
      "div",
      { class: "row" },
      h("label", {}, t("Alternative target")),
      h("label", { class: "check" }, altOn, ` ${t("On")}`),
    ),
    altBox,
    h(
      "p",
      { class: "hint" },
      t(
        "The alternative target adds a ⇄ switch to the bar. At the switch time the bar goes back to the standard target.",
      ),
    ),
    h("div", { class: "sub-head" }, t("Collect")),
    h(
      "div",
      { class: "row" },
      h("label", {}, t("Collect notes")),
      h("label", { class: "check" }, collectOn, ` ${t("On")}`),
    ),
    minutesRow,
    h("p", { class: "hint" }, t("Notes pile up and go as one message after the set minutes of quiet.")),
    h("div", { class: "sub-head" }, t("After sending")),
    h(
      "div",
      { class: "row" },
      h("label", {}, t("Show the main window after sending")),
      h("label", { class: "check" }, showMain, ` ${t("On")}`),
    ),
    h("p", { class: "hint" }, t("A normal send brings the main window to the front. Calls never do.")),
    report,
  );

  const check = () => {
    const result = checkBarSettings(draft(), state.config.projects ?? []);
    if (result.value) {
      clear();
      return true;
    }
    fail(t(result.message ?? "Unknown bar target mode"));
    return false;
  };

  const commit = async () => {
    if (!check()) return false;
    const before = state.config.ui.bar;
    try {
      await saveBarSettings(draft(), state.config.projects ?? [], async (bar) => {
        // rule 2a: the candidate reaches the settings before the write, so saveConfigStrict persists exactly it;
        // a failed write puts the old value back below (saveBarSettings rolls its projects back as well)
        state.config.ui.bar = { ...cleanBar(before), ...bar };
        await saveConfigStrict();
      });
      // only what was saved reaches the settings: a refused or failed value never changes them
      clear();
      return true;
    } catch (e) {
      state.config.ui.bar = before; // the write failed: the settings keep the value they had
      fail(`${t("Settings not saved")}: ${errMsg(e)}`);
      return false;
    }
  };

  return { el, check, commit };
}
