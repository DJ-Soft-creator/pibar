// The day sessions (journal) of the project dialog (spec 2.2/2.3, P5): the "Day sessions (Journal)" switch with
// name pattern, switch time, night rule and the preview of today's name – the fields a main project has and a
// subproject never shows (a subproject writes into the day session of its main project). Extracted from
// projectDialog.ts so the dialog stays small; the texts are the shared keys of src/shared/i18n.ts, the same the
// webapp dialog (webapp/client/src/views/sessionsProjectDaily.ts) uses.
import { type DailyCfg, type Project } from "../shared/api";
import { h, toast } from "../shared/dom";
import { DEFAULT_DAILY_PATTERN, NIGHT_RULES, cleanDaily, dailyName, switchMinutes } from "../shared/daily";
import { type Msg, t } from "../shared/i18n";

/** Labels of the three night rules (spec 2.2) */
const NIGHT_LABELS: Record<DailyCfg["night"], Msg> = {
  ask: "Ask once",
  keep: "Keep yesterday's session",
  new: "New session from midnight on",
};

/** What the dialog uses: the switch row (or the hint of a subproject), the fields box and the value to store */
export interface DailyFields {
  /** the switch row of the dialog ("Day sessions (Journal)") or the hint that a subproject has none */
  checkRow: HTMLElement;
  /** the fields box (hidden while the switch is off) */
  box: HTMLElement;
  /**
   * Whether the "default journal project" tick is set (only read while the switch is on, like `daily`): the 📓
   * buttons open the day session of this project when nothing more specific says so
   * (src/shared/journalDefault.ts). Only one project keeps the flag – the caller clears the others.
   */
  journalDefault: () => boolean;
  /**
   * The cleaned settings to store; undefined = the switch is off (or a subproject). `{ invalid: true }` = the
   * switch time is no time: the reason was toasted and nothing is written (rule 2a).
   */
  value: () => DailyCfg | undefined | { invalid: true };
}

/** The day session fields of the dialog: `existing` is the project being edited, `sub` = a subproject (no fields) */
export function dailyFields(existing?: Project, sub = false): DailyFields {
  const row = (label: string, el: HTMLElement) => h("div", { class: "row" }, h("label", {}, label), el);
  const hint = (text: string) => h("p", { class: "hint" }, text);
  const dailyNow: DailyCfg | undefined = existing?.daily;
  const dailyOn = h("input", { type: "checkbox", checked: !!dailyNow, style: "width:auto" }) as HTMLInputElement;
  const inPattern = h("input", {
    type: "text",
    value: cleanDaily(dailyNow).pattern,
    placeholder: DEFAULT_DAILY_PATTERN,
    "data-testid": "daily-pattern",
  }) as HTMLInputElement;
  const inSwitchAt = h("input", {
    type: "time",
    value: cleanDaily(dailyNow).switchAt,
    step: "300",
    "data-testid": "daily-switch",
  }) as HTMLInputElement;
  const selNight = h(
    "select",
    { "data-testid": "daily-night" },
    ...NIGHT_RULES.map((n) =>
      h("option", { value: n, selected: cleanDaily(dailyNow).night === n }, t(NIGHT_LABELS[n])),
    ),
  ) as HTMLSelectElement;
  // the default journal project of the 📓 buttons – worth a tick only while this project has day sessions
  const inDefault = h("input", {
    type: "checkbox",
    checked: !!existing?.journalDefault,
    style: "width:auto",
    "data-testid": "daily-default",
  }) as HTMLInputElement;
  const dailyPreview = h("p", { class: "hint", "data-testid": "daily-preview" }, "");
  const box = h(
    "div",
    { "data-testid": "daily-box" },
    row(t("Name pattern"), inPattern),
    hint(
      t("Tokens YYYY, MM and DD are filled in with the date – today would be {example}.", {
        example: "2026-12-11_Journal",
      }),
    ),
    row(t("Day switches at"), inSwitchAt),
    hint(t("Until that time a message still belongs to the previous day.")),
    row(t("At night"), selNight),
    hint(t("00:00 … {time}: ask once, keep the previous day's session, or start a new one.", { time: "06:00" })),
    h(
      "div",
      { class: "row" },
      h("label", {}, ""),
      h("label", { class: "check" }, inDefault, ` ${t("Default journal project")}`),
    ),
    hint(
      t(
        "The journal button opens the day session of this project when no session is active. Only one project can be the default.",
      ),
    ),
    dailyPreview,
  );
  const dailyShow = () => {
    box.style.display = dailyOn.checked ? "" : "none";
    // the name for today, so the pattern can be tried out right away
    const name = dailyName(inPattern.value, new Date());
    dailyPreview.textContent = t("Today's name: {name}", { name });
  };
  dailyOn.addEventListener("change", dailyShow);
  inPattern.addEventListener("input", dailyShow);
  dailyShow();
  // a subproject has no day sessions of its own – only the hint that it writes into its main project's
  const checkRow = sub
    ? hint(t("Day sessions belong to the main project – a subproject writes into its day session."))
    : h(
        "div",
        { class: "row" },
        h("label", {}, t("Day sessions (Journal)")),
        h("label", { class: "check" }, dailyOn, ` ${t("On")}`),
      );
  return {
    checkRow,
    box,
    journalDefault: () => inDefault.checked,
    value: () => {
      // the fields are only read while the switch is on; a subproject has none of its own
      if (sub || !dailyOn.checked) return undefined;
      const raw = { pattern: inPattern.value, switchAt: inSwitchAt.value, night: selNight.value as DailyCfg["night"] };
      // rule 2a: a switch time that is no time is refused and nothing is written
      if (!Number.isFinite(switchMinutes(raw.switchAt))) {
        toast(t("Enter a time like 06:00."), "err");
        return { invalid: true };
      }
      return cleanDaily(raw);
    },
  };
}
