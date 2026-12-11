// The journal fields (day sessions, spec 2.1/2.2) of the webapp project dialog, like src/main/projectDaily.ts on
// the desktop: the "Day sessions (Journal)" switch with name pattern, switch time and night rule – shown only
// while the switch is on – and a preview of today's name (dailyName). Main projects only: `daily` is not
// inherited by subprojects (a subproject keeps a value it already has, the dialog does not show it).
import { type DailyCfg, type Project } from "@shared/api";
import { cleanDaily, dailyName, DEFAULT_PATTERN, DEFAULT_SWITCH_AT, ymd } from "@shared/daily";
import { h } from "@shared/dom";
import { t } from "@shared/i18n";

/** The fields of the dialog: the switch row, the fields box (hidden while the switch is off) and the value to save */
export function dailyFields(existing?: Project): {
  checkRow: HTMLElement;
  box: HTMLElement;
  /** The cleaned settings to store; undefined = the switch is off → the project has no `daily` */
  value: () => DailyCfg | undefined;
} {
  const on = h("input", { type: "checkbox", checked: !!existing?.daily }) as HTMLInputElement;
  const pattern = h("input", {
    type: "text",
    value: existing?.daily?.pattern ?? "",
    placeholder: DEFAULT_PATTERN,
  }) as HTMLInputElement;
  const switchAt = h("input", { type: "time", value: existing?.daily?.switchAt ?? DEFAULT_SWITCH_AT }) as HTMLInputElement;
  const night = h(
    "select",
    {},
    h("option", { value: "ask", selected: (existing?.daily?.night ?? "ask") === "ask" }, t("Ask once")),
    h("option", { value: "keep", selected: existing?.daily?.night === "keep" }, t("Keep yesterday's session")),
    h("option", { value: "new", selected: existing?.daily?.night === "new" }, t("New session from midnight on")),
  ) as HTMLSelectElement;
  const preview = h("p", { class: "hint" }, "");
  const box = h(
    "div",
    { class: "form" },
    h("label", { class: "field" }, h("span", { class: "field-label" }, t("Name pattern")), pattern),
    h("label", { class: "field" }, h("span", { class: "field-label" }, t("Day switches at")), switchAt),
    h("label", { class: "field" }, h("span", { class: "field-label" }, t("At night")), night),
    preview,
  );
  const sync = () => {
    box.style.display = on.checked ? "" : "none";
    if (on.checked) preview.textContent = t("Today's name: {name}", { name: dailyName(pattern.value.trim(), ymd(new Date())) });
  };
  on.addEventListener("change", sync);
  pattern.addEventListener("input", sync);
  sync();
  const checkRow = h("label", { class: "check" }, on, ` ${t("Day sessions (Journal)")}`);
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