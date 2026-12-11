// The day sessions (Journal, spec 2.2) fields of the project dialog: the "Day sessions (Journal)" switch with
// name pattern, switch time and night rule – shown only while the switch is on – and a preview of today's name
// (dailyName). Main projects only: day sessions live in the folder of the main project and subprojects do not
// inherit `daily`. Used by projectDialog.ts.

import type { DailyCfg, Project } from "../shared/api";
import { cleanDaily, dailyName, ymd, DEFAULT_PATTERN, DEFAULT_SWITCH_AT } from "../shared/daily";
import { h } from "../shared/dom";
import { t } from "../shared/i18n";

/** The Journal fields: the switch row, the fields box (hidden while the switch is off) and the value to save */
export function dailyFields(existing?: Project): {
  checkRow: HTMLElement;
  box: HTMLElement;
  /** The cleaned settings to store; undefined = the switch is off → the project has no `daily` */
  value: () => DailyCfg | undefined;
} {
  const on = h("input", { type: "checkbox", checked: !!existing?.daily, style: "width:auto" }) as HTMLInputElement;
  const pattern = h("input", {
    type: "text",
    value: existing?.daily?.pattern ?? "",
    placeholder: DEFAULT_PATTERN,
  }) as HTMLInputElement;
  const switchAt = h("input", {
    type: "time",
    value: existing?.daily?.switchAt ?? DEFAULT_SWITCH_AT,
  }) as HTMLInputElement;
  const night = h(
    "select",
    {},
    h("option", { value: "ask", selected: (existing?.daily?.night ?? "ask") === "ask" }, t("Ask once")),
    h("option", { value: "keep", selected: existing?.daily?.night === "keep" }, t("Keep yesterday's session")),
    h("option", { value: "new", selected: existing?.daily?.night === "new" }, t("New session from midnight on")),
  ) as HTMLSelectElement;
  const preview = h("p", { class: "hint" }, "");
  const row = (label: string, el: HTMLElement) => h("div", { class: "row" }, h("label", {}, label), el);
  const box = h(
    "div",
    {},
    row(t("Name pattern"), pattern),
    row(t("Day switches at"), switchAt),
    row(t("At night"), night),
    preview,
  );
  const sync = () => {
    box.style.display = on.checked ? "" : "none";
    if (on.checked)
      preview.textContent = t("Today's name: {name}", { name: dailyName(pattern.value.trim(), ymd(new Date())) });
  };
  on.addEventListener("change", sync);
  pattern.addEventListener("input", sync);
  sync();
  const checkRow = h(
    "div",
    { class: "row" },
    h("label", {}, ""),
    h("label", { class: "check" }, on, ` ${t("Day sessions (Journal)")}`),
  );
  return {
    checkRow,
    box,
    value: () =>
      on.checked
        ? cleanDaily({
            pattern: pattern.value.trim(),
            switchAt: switchAt.value,
            night: night.value as DailyCfg["night"],
          })
        : undefined,
  };
}
