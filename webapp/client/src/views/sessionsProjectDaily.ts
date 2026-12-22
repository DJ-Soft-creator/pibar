// The journal fields (day sessions, spec 2.1/2.2) of the webapp project dialog: the "Day sessions (Journal)"
// switch with name pattern, switch time and night rule – the fields only visible while the switch is on – and a
// preview of today's name (dailyName, src/shared/daily.ts, the same values and defaults as the desktop's dialog).
// Main projects only: `daily` is not inherited by subprojects (a subproject keeps a value it already has, the
// dialog does not show it).

import { type DailyCfg, type Project } from "@shared/api";
import { cleanDaily, dailyName, DEFAULT_DAILY_PATTERN, DEFAULT_SWITCH_AT, NIGHT_RULES } from "@shared/daily";
import { h } from "@shared/dom";
import { t } from "@shared/i18n";

/** The night rule choices: value + label of the option */
const NIGHT_LABELS: Record<DailyCfg["night"], string> = {
  ask: t("Ask once"),
  keep: t("Keep yesterday's session"),
  new: t("New session from midnight on"),
};

/** The fields of the dialog: the switch row, the fields box (hidden while the switch is off) and the value to save */
export function dailyFields(existing?: Project): {
  checkRow: HTMLElement;
  box: HTMLElement;
  /**
   * Whether the "default journal project" tick is set (only read while the switch is on): the 📓 button opens the
   * day session of this project (journal.ts), the same flag the desktop uses (src/shared/journalDefault.ts)
   */
  journalDefault: () => boolean;
  /** The cleaned settings to store; undefined = the switch is off → the project has no `daily` */
  value: () => DailyCfg | undefined;
} {
  const on = h("input", { type: "checkbox", checked: !!existing?.daily }) as HTMLInputElement;
  const pattern = h("input", {
    type: "text",
    value: existing?.daily?.pattern ?? "",
    placeholder: DEFAULT_DAILY_PATTERN,
  }) as HTMLInputElement;
  const switchAt = h("input", { type: "time", value: existing?.daily?.switchAt ?? DEFAULT_SWITCH_AT }) as HTMLInputElement;
  const night = h(
    "select",
    {},
    ...NIGHT_RULES.map((rule) => h("option", { value: rule, selected: (existing?.daily?.night ?? "ask") === rule }, NIGHT_LABELS[rule])),
  ) as HTMLSelectElement;
  // the default journal project of the 📓 button – worth a tick only while this project has day sessions
  const def = h("input", { type: "checkbox", checked: !!existing?.journalDefault }) as HTMLInputElement;
  const preview = h("p", { class: "hint" }, "");
  const box = h(
    "div",
    { class: "form" },
    h("label", { class: "field" }, h("span", { class: "field-label" }, t("Name pattern")), pattern),
    h("label", { class: "field" }, h("span", { class: "field-label" }, t("Day switches at")), switchAt),
    h("label", { class: "field" }, h("span", { class: "field-label" }, t("At night")), night),
    h("label", { class: "check" }, def, ` ${t("Default journal project")}`),
    h(
      "p",
      { class: "hint" },
      t(
        "The journal button opens the day session of this project when no session is active. Only one project can be the default.",
      ),
    ),
    preview,
  );
  const sync = () => {
    box.style.display = on.checked ? "" : "none";
    if (on.checked) preview.textContent = t("Today's name: {name}", { name: dailyName(pattern.value.trim(), new Date()) });
  };
  on.addEventListener("change", sync);
  pattern.addEventListener("input", sync);
  sync();
  const checkRow = h("label", { class: "check" }, on, ` ${t("Day sessions (Journal)")}`);
  return {
    checkRow,
    box,
    journalDefault: () => def.checked,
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
