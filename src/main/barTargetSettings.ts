// Settings → "PiBar": where the bar sends (standard target and an optional alternative target), collecting notes and
// whether the main window comes forward after sending. A target is a mode (day session, last session, new session,
// choose every time) with the fields that belong to it; the rest stays hidden. A day target needs day-session settings
// on its project: they are created on save. Rows and getters, like the other settings editors (voiceSettings.ts).
import type { BarCfg, BarTarget, CollectCfg, ModelPreset, Project } from "../shared/api";
import { projectNeedingDaily } from "../shared/barResolve";
import { BAR_MODES, type BarMode, clampMinutes, DEFAULT_COLLECT_MINUTES } from "../shared/barTarget";
import { cleanDaily, dailyName, dateKey, defaultDaily } from "../shared/daily";
import { h } from "../shared/dom";
import { type Msg, t } from "../shared/i18n";
import { mainOf, pathName } from "../shared/subprojects";

const MODE_LABEL: Record<BarMode, Msg> = {
  day: "Day session (journal)",
  last: "Last used session",
  new: "New session every time",
  pick: "Choose every time",
};

const MODE_HINT: Record<BarMode, Msg> = {
  day: "One session per day in the project; the first message of the day creates it.",
  last: "The session you wrote to last from the bar.",
  new: "Every message starts a new session in the folder of the project.",
  pick: "The bar sends only after you have chosen a session.",
};

const row = (label: string, control: HTMLElement) => h("div", { class: "row" }, h("label", {}, label), control);

/** One target: its rows, what it stands for and whether it can be saved */
interface TargetEditor {
  rows: HTMLElement[];
  /** The target as chosen; fields that do not belong to the mode are left out */
  get(): BarTarget;
  /** Why it cannot be saved, "" = fine */
  problem(): string;
}

function targetEditor(initial: BarTarget, projects: Project[], presets: ModelPreset[], testid: string): TargetEditor {
  const mode = h(
    "select",
    { "data-testid": `${testid}-mode` },
    ...BAR_MODES.map((m) => h("option", { value: m, selected: m === initial.mode }, t(MODE_LABEL[m]))),
  ) as HTMLSelectElement;
  const project = h("select", { "data-testid": `${testid}-project` }) as HTMLSelectElement;
  const preset = h(
    "select",
    { "data-testid": `${testid}-preset` },
    h("option", { value: "", selected: !initial.preset }, t("Default of the settings")),
    ...presets.map((p) => h("option", { value: p.id, selected: p.id === initial.preset }, p.name)),
  ) as HTMLSelectElement;
  const hint = h("p", { class: "hint" }, "");
  const projectRow = row(t("Project"), project);
  const presetRow = row(t("Inference preset"), preset);

  const fillProjects = () => {
    const keep = project.value || initial.projectId || "";
    // "new" may do without a project (first host, its default folder); "day" cannot
    const none = mode.value === "day" ? t("Choose a project …") : t("Default folder of the first host");
    project.replaceChildren(
      h("option", { value: "" }, none),
      ...projects.map((p) => h("option", { value: p.id }, pathName(projects, p))),
    );
    project.value = projects.some((p) => p.id === keep) ? keep : "";
  };
  const sync = () => {
    const needsProject = mode.value === "day" || mode.value === "new";
    fillProjects();
    projectRow.style.display = presetRow.style.display = needsProject ? "" : "none";
    const chosen = projects.find((p) => p.id === project.value);
    const main = chosen ? mainOf(projects, chosen) : undefined;
    // the name today's day session would get, with the pattern of the project (or the standard one)
    const name = main ? dailyName(cleanDaily(main.daily).pattern, dateKey(new Date())) : "";
    hint.textContent =
      mode.value === "day" && name ? t("Today's session: {name}", { name }) : t(MODE_HINT[mode.value as BarMode]);
  };
  sync();
  mode.addEventListener("change", sync);
  project.addEventListener("change", sync);

  const get = (): BarTarget => {
    const m = mode.value as BarMode;
    const own = m === "day" || m === "new";
    return {
      mode: m,
      ...(own && project.value ? { projectId: project.value } : {}),
      ...(own && preset.value ? { preset: preset.value } : {}),
    };
  };
  return {
    rows: [row(t("Sends to"), mode), projectRow, presetRow, hint],
    get,
    problem: () => (get().mode === "day" && !get().projectId ? t("Choose the project of the day sessions.") : ""),
  };
}

export interface BarTargetSettings {
  /** Rows of the section, in order */
  rows: HTMLElement[];
  /** Why the choices cannot be saved ("" = fine) */
  problem(): string;
  /** The fields of ui.bar that this part owns */
  get(): Pick<BarCfg, "standard" | "alternative" | "collect" | "showMain">;
  /** Give the project of every day target its day-session settings (the main project, with the standard values) */
  ensureDaily(projects: Project[]): void;
}

/** @param projects all projects in list order, subprojects included */
export function barTargetSettings(current: BarCfg, projects: Project[], presets: ModelPreset[]): BarTargetSettings {
  const standard = targetEditor(current.standard, projects, presets, "bar-standard");
  const altOn = h("input", {
    type: "checkbox",
    style: "width:auto",
    checked: !!current.alternative,
  }) as HTMLInputElement;
  const alt = targetEditor(current.alternative ?? { mode: "last" }, projects, presets, "bar-alt");
  const altBox = h("div", {}, ...alt.rows);
  const syncAlt = () => (altBox.style.display = altOn.checked ? "" : "none");
  syncAlt();
  altOn.addEventListener("change", syncAlt);

  const collectOn = h("input", {
    type: "checkbox",
    style: "width:auto",
    checked: current.collect.enabled,
  }) as HTMLInputElement;
  const minutes = h("input", {
    type: "number",
    min: 1,
    max: 120,
    step: 1,
    value: current.collect.minutes || DEFAULT_COLLECT_MINUTES,
    style: "width:5em",
  }) as HTMLInputElement;
  const collectBox = h(
    "div",
    {},
    row(t("Minutes of quiet"), minutes),
    h(
      "p",
      { class: "hint" },
      t("Notes wait in the bar and go out as one message after this many minutes without a new note."),
    ),
  );
  const syncCollect = () => (collectBox.style.display = collectOn.checked ? "" : "none");
  syncCollect();
  collectOn.addEventListener("change", syncCollect);

  const showMain = h("input", { type: "checkbox", style: "width:auto", checked: current.showMain }) as HTMLInputElement;

  const altTarget = () => (altOn.checked ? alt.get() : null);
  return {
    rows: [
      h("div", { class: "sub-head" }, t("Standard target")),
      ...standard.rows,
      h("div", { class: "sub-head" }, t("Alternative target")),
      h(
        "div",
        { class: "row" },
        h("label", {}, ""),
        h("label", { class: "check" }, altOn, ` ${t("Offer an alternative target (switch ⇄ in the bar)")}`),
      ),
      altBox,
      h("div", { class: "sub-head" }, t("Sending")),
      h(
        "div",
        { class: "row" },
        h("label", {}, ""),
        h("label", { class: "check" }, collectOn, ` ${t("Collect notes before sending")}`),
      ),
      collectBox,
      h(
        "div",
        { class: "row" },
        h("label", {}, ""),
        h("label", { class: "check" }, showMain, ` ${t("Show the main window after sending")}`),
      ),
    ],
    problem: () => standard.problem() || (altOn.checked ? alt.problem() : ""),
    get: () => ({
      standard: standard.get(),
      alternative: altTarget(),
      collect: { enabled: collectOn.checked, minutes: clampMinutes(minutes.value) } satisfies CollectCfg,
      showMain: showMain.checked,
    }),
    ensureDaily: (list) => {
      for (const target of [standard.get(), altTarget()]) {
        const main = projectNeedingDaily(list, target);
        if (!main) continue;
        main.daily = defaultDaily();
        main.updatedAt = Date.now();
      }
    },
  };
}
