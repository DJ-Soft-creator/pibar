// The "Day sessions (journal)" part of the project dialog: a switch, the name pattern with a preview of today's name,
// the switch time and the night rule (src/shared/daily.ts). Off means the project has no `daily`. Only a main project
// has day sessions; they are never inherited by subprojects.
import type { DailyCfg } from "../shared/api";
import { cleanDaily, dailyName, dateKey, defaultDaily } from "../shared/daily";
import { h } from "../shared/dom";
import { t } from "../shared/i18n";

export interface DailyEditor {
  /** Rows for the dialog, in order */
  rows: HTMLElement[];
  /** The edited settings; undefined = day sessions are off */
  get(): DailyCfg | undefined;
  /** Why the choices cannot be saved ("" = fine); the field to fix gets the focus */
  problem(): string;
}

export function dailyEditor(initial: DailyCfg | undefined): DailyEditor {
  const cur = cleanDaily(initial ?? defaultDaily());
  const on = h("input", { type: "checkbox", style: "width:auto", checked: !!initial }) as HTMLInputElement;
  const pattern = h("input", {
    type: "text",
    value: cur.pattern,
    placeholder: defaultDaily().pattern,
    "data-testid": "daily-pattern",
  }) as HTMLInputElement;
  const switchAt = h("input", { type: "time", value: cur.switchAt, "data-testid": "daily-switch" }) as HTMLInputElement;
  const night = h(
    "select",
    { "data-testid": "daily-night" },
    ...(
      [
        ["ask", t("Ask once")],
        ["keep", t("Continue yesterday's session")],
        ["new", t("New session at midnight")],
      ] as const
    ).map(([v, label]) => h("option", { value: v, selected: v === cur.night }, label)),
  ) as HTMLSelectElement;
  const preview = h("p", { class: "hint" }, "");

  // a pattern without YYYY, MM and DD would give two days the same name: cleanDaily would replace it silently
  const patternOk = () =>
    !pattern.value.trim() || cleanDaily({ pattern: pattern.value }).pattern === pattern.value.trim();
  const showPreview = () => {
    const ok = patternOk();
    const used = ok ? pattern.value : "";
    preview.textContent = ok
      ? t("Today's session: {name}", { name: dailyName(used, dateKey(new Date())) })
      : t("The pattern needs YYYY, MM and DD, e.g. YYYY-MM-DD_Journal.");
    preview.style.color = ok ? "" : "var(--danger)";
  };
  showPreview();
  pattern.addEventListener("input", showPreview);

  const row = (label: string, control: HTMLElement) => h("div", { class: "row" }, h("label", {}, label), control);
  const details = h(
    "div",
    {},
    row(t("Name pattern"), pattern),
    preview,
    row(t("Day changes at"), switchAt),
    row(t("Night rule"), night),
    h(
      "p",
      { class: "hint" },
      t(
        "Night: from midnight until the day changes. Ask once: the bar asks when you open it and remembers the answer until the day changes.",
      ),
    ),
  );
  const sync = () => (details.style.display = on.checked ? "" : "none");
  sync();
  on.addEventListener("change", sync);

  return {
    rows: [
      h(
        "div",
        { class: "row" },
        h("label", {}, t("Day sessions")),
        h("label", { class: "check" }, on, ` ${t("One session per day (journal)")}`),
      ),
      details,
    ],
    get: () =>
      on.checked ? cleanDaily({ pattern: pattern.value, switchAt: switchAt.value, night: night.value }) : undefined,
    problem: () => {
      if (!on.checked || patternOk()) return "";
      pattern.focus();
      return t("The pattern needs YYYY, MM and DD, e.g. YYYY-MM-DD_Journal.");
    },
  };
}
