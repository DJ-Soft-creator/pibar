// Settings of the quick bar in the "Quick launcher" section: the double tap for "call" (ui.bar.callTap, spec 2.5)
// and the bar targets (spec 2.3) – the standard target, an optional alternative target, the collecting store
// (saved and read here, sending comes with P8) and "show the main window after sending" (ui.bar.showMain). A day
// target whose project has no `daily` gets the default values when the settings are saved, so the webapp shows
// the journal button. Returns the editor element, a getter for the edited ui.bar and a hook the dialog calls when
// ui.doubleTap changed.
import { api, BarTarget, DoubleTapStatus } from "../shared/api";
import { h } from "../shared/dom";
import { t, type Msg } from "../shared/i18n";
import { cleanBar, cleanBarTarget, tapConflict } from "../shared/barTarget";
import { cleanDaily } from "../shared/daily";
import { sortProjects } from "../shared/projects";
import { pathName } from "../shared/subprojects";
import { state } from "./state";

/** The keys of doubletap.rs (TapKey::parse), in the order of the settings */
export function tapOptions(): [string, string][] {
  return [
    ["off", t("Off")],
    ["option", t("⌥ Option (left or right)")],
    ["rightOption", t("right ⌥ Option")],
    ["command", "⌘ Command"],
    ["rightCommand", t("right ⌘ Command")],
    ["control", "⌃ Control"],
    ["shift", "⇧ Shift"],
  ];
}

/**
 * Hint below a double-tap choice: which key is off, whether the listener is ready (macOS needs "Input
 * Monitoring") and what to do when it is not. `kind` only changes the two choice-dependent sentences.
 */
export function tapStatusText(kind: "bar" | "call", choice: string, st: DoubleTapStatus | ""): string {
  if (choice === "off") return kind === "bar" ? t("Double tap is off.") : t("Call tap is off.");
  switch (st) {
    case "active":
      return kind === "bar" ? t("Active. Tap the key twice quickly.") : t("Active. Tap the key twice quickly to call.");
    case "permission":
      return t(
        "macOS permission missing: System Settings → Privacy & Security → Input Monitoring → enable PiBar (in development mode: the terminal). If it is already on: remove it (−), add it again, restart PiBar.",
      );
    case "unsupported":
      return t("Double tap is only available on macOS.");
    case "error":
      return t("Double tap could not be started.");
    default:
      return "";
  }
}

/** The target modes with their labels (spec 2.3) */
function modeOptions(): [string, string][] {
  return [
    ["day", t("Day session (Journal)")],
    ["last", t("Last session used in the bar")],
    ["new", t("New session for every send")],
    ["pick", t("Choose in the bar with every send")],
  ];
}

/**
 * The fields of one target: mode, project and preset. Project and preset only apply to "day" and "new" and stay
 * hidden for "last" (the session keeps its model) and "pick" (the choice happens in the bar); a day target
 * without a project gets a hint. `current` reads the edited target, `apply` writes a patch into it.
 */
function targetEditor(current: () => BarTarget | null | undefined, apply: (patch: Partial<BarTarget>) => void) {
  const projects = sortProjects(state.config.projects ?? []);
  const presets = state.config.presets ?? [];
  const selMode = h("select", {}, ...modeOptions().map(([v, l]) => h("option", { value: v }, l))) as HTMLSelectElement;
  const selProject = h(
    "select",
    {},
    h("option", { value: "" }, t("No project")),
    ...projects.map((p) => h("option", { value: p.id }, pathName(projects, p))),
  ) as HTMLSelectElement;
  const selPreset = h(
    "select",
    {},
    h("option", { value: "" }, t("Default of the settings")),
    ...presets.map((p) => h("option", { value: p.id }, p.name)),
  ) as HTMLSelectElement;
  selPreset.disabled = !presets.length;
  const needProject = h("p", { class: "hint", "data-testid": "bar-target-project" }, "");
  needProject.style.color = "var(--danger)";
  const row = (label: string, el: HTMLElement) => h("div", { class: "row" }, h("label", {}, label), el);
  const projectRow = row(t("Project"), selProject);
  const presetRow = row(t("Model preset"), selPreset);

  /** Show the values of the edited target and hide the fields the mode does not use */
  const refresh = () => {
    const target = current();
    selMode.value = target?.mode ?? "last";
    selProject.value = target?.projectId ?? "";
    selPreset.value = target?.preset ?? "";
    const shown = selMode.value === "day" || selMode.value === "new";
    for (const el of [projectRow, presetRow]) el.style.display = shown ? "" : "none";
    needProject.hidden = !(selMode.value === "day" && !selProject.value);
    needProject.textContent = t("The day target needs a project – pick one.");
  };
  selMode.addEventListener("change", () => {
    apply({ mode: selMode.value as BarTarget["mode"] });
    refresh();
  });
  selProject.addEventListener("change", () => {
    apply({ projectId: selProject.value || undefined });
    refresh();
  });
  selPreset.addEventListener("change", () => apply({ preset: selPreset.value || undefined }));
  refresh();
  return {
    el: h("div", {}, row(t("Send to"), selMode), projectRow, presetRow, needProject),
    refresh,
  };
}

export interface BarEditor {
  el: HTMLElement;
  /** The edited ui.bar (cleaned); saving also gives a day target's project without `daily` the default values */
  get: () => ReturnType<typeof cleanBar>;
  /** ui.doubleTap changed in the dialog: re-check the call tap against it (spec 2.5) */
  retap: (barTap: string) => void;
}

export function barEditor(): BarEditor {
  const draft = cleanBar(state.config.ui.bar);
  const sel = h(
    "select",
    {},
    ...tapOptions().map(([v, l]) => h("option", { value: v, selected: v === draft.callTap }, l)),
  ) as HTMLSelectElement;
  const status = h("p", { class: "hint" }, "");
  const conflict = h("p", { class: "hint", "data-testid": "call-tap-conflict" }, "");
  conflict.style.color = "var(--danger)";
  conflict.hidden = true;

  const show = () => {
    void api
      .doubleTapStatus()
      .then((st) => {
        status.textContent = tapStatusText("call", sel.value, st);
        status.style.color = st === "permission" && sel.value !== "off" ? "var(--danger)" : "";
      })
      .catch(() => {});
  };

  /** Take the selection unless it means the same key as the bar's double tap */
  const accept = (barTap: string) => {
    const bad = tapConflict(barTap, sel.value);
    conflict.hidden = !bad;
    conflict.textContent = bad ? t("That is the key of the bar's double tap – pick another key for the call.") : "";
    if (bad) {
      sel.value = draft.callTap; // back to the last accepted key
      return false;
    }
    draft.callTap = sel.value;
    return true;
  };

  sel.addEventListener("change", () => {
    accept(state.config.ui.doubleTap ?? "option");
    show();
  });
  accept(state.config.ui.doubleTap ?? "option"); // a stored conflict is refused right away
  show();

  // ---------- targets (spec 2.3) ----------
  const standard = targetEditor(
    () => draft.standard,
    (patch) => Object.assign(draft.standard, patch),
  );
  const altCheck = h("input", {
    type: "checkbox",
    checked: !!draft.alternative,
    style: "width:auto",
  }) as HTMLInputElement;
  const alternative = targetEditor(
    () => draft.alternative,
    (patch) => {
      if (draft.alternative) Object.assign(draft.alternative, patch);
    },
  );
  const altBox = h("div", {}, alternative.el);
  const syncAlt = () => {
    altBox.style.display = altCheck.checked ? "" : "none";
    if (altCheck.checked) alternative.refresh();
  };
  altCheck.addEventListener("change", () => {
    draft.alternative = altCheck.checked ? (cleanBarTarget({ mode: "last" }) ?? { mode: "last" }) : null;
    syncAlt();
  });
  syncAlt();

  // ---------- collecting (saved here, sent by P8) ----------
  const collectCheck = h("input", {
    type: "checkbox",
    checked: draft.collect.enabled,
    style: "width:auto",
  }) as HTMLInputElement;
  const minutesIn = h("input", {
    type: "number",
    min: 1,
    max: 120,
    step: 1,
    value: String(draft.collect.minutes),
  }) as HTMLInputElement;
  const minutesRow = h("div", { class: "row" }, h("label", {}, t("Minutes of silence")), minutesIn);
  const syncCollect = () => {
    minutesRow.style.display = collectCheck.checked ? "" : "none";
  };
  collectCheck.addEventListener("change", () => {
    draft.collect.enabled = collectCheck.checked;
    syncCollect();
  });
  minutesIn.addEventListener("input", () => {
    const n = Number(minutesIn.value);
    if (Number.isFinite(n)) draft.collect.minutes = Math.min(120, Math.max(1, Math.round(n)));
  });
  syncCollect();

  // ---------- show the main window after a normal send (default on = today's behaviour) ----------
  const showMainCheck = h("input", {
    type: "checkbox",
    checked: draft.showMain,
    style: "width:auto",
  }) as HTMLInputElement;
  showMainCheck.addEventListener("change", () => (draft.showMain = showMainCheck.checked));

  const subHead = (label: Msg) => h("div", { class: "sub-head" }, t(label));
  const el = h(
    "div",
    {},
    h("div", { class: "row" }, h("label", {}, t("Double tap for call")), sel),
    status,
    conflict,
    h("label", { class: "check" }, showMainCheck, ` ${t("Show the main window after sending")}`),
    subHead("Standard target"),
    standard.el,
    subHead("Alternative target"),
    h("label", { class: "check" }, altCheck, ` ${t("Use an alternative target")}`),
    altBox,
    subHead("Collecting"),
    h("label", { class: "check" }, collectCheck, ` ${t("Collect notes and send them together")}`),
    minutesRow,
    h("p", { class: "hint" }, t("Collected entries go to the bar target as one message.")),
  );

  return {
    el,
    get: () => {
      // spec 2.3: a day target whose project has no `daily` gets the default values, so the webapp shows the journal button
      const projects = state.config.projects ?? [];
      for (const target of [draft.standard, draft.alternative]) {
        if (target?.mode !== "day" || !target.projectId) continue;
        const p = projects.find((x) => x.id === target.projectId);
        if (p && !p.daily) p.daily = cleanDaily(undefined);
      }
      return cleanBar(draft);
    },
    retap: (barTap: string) => {
      accept(barTap);
      show();
    },
  };
}
