// The row "Without questions for: 5 min · 15 min · …" in the approval dialogs of the screen (screenControl.ts) and of
// apps in the background (appControl.ts). The time chosen last is offered first (this window's localStorage).
import { h } from "../shared/dom";
import { t } from "../shared/i18n";
import { GRANT_PRESETS, grantMinutes, minutesLabel, type GrantUnit } from "../shared/screenGrant";

const DEFAULT_MINUTES = 15;

function remembered(key: string, session: boolean): number {
  try {
    const v = localStorage.getItem(key) ?? "";
    if (session && v === "session") return Infinity;
    return grantMinutes(v, "min") ?? DEFAULT_MINUTES;
  } catch {
    return DEFAULT_MINUTES;
  }
}

function remember(key: string, minutes: number) {
  try {
    localStorage.setItem(key, minutes === Infinity ? "session" : String(minutes));
  } catch {
    /* only the preselection is lost */
  }
}

/**
 * Presets or a time of one's own; `session` also offers "this session" (Infinity). `changed` gets the minutes at once
 * and after every change, null = the typed time is not usable.
 */
export function timeChoice(key: string, session: boolean, changed: (minutes: number | null) => void) {
  const start = remembered(key, session);
  let own = start !== Infinity && !GRANT_PRESETS.includes(start);
  let preset = own ? DEFAULT_MINUTES : start;
  const typed = String(start === Infinity ? DEFAULT_MINUTES : start);
  const value = h("input", { type: "number", min: "1", step: "any", value: typed }) as HTMLInputElement;
  const unit = h(
    "select",
    {},
    h("option", { value: "min" }, t("minutes")),
    h("option", { value: "h" }, t("hours")),
  ) as HTMLSelectElement;
  const ownRow = h("span", { class: "grant-own" }, value, unit);
  const minutes = () => (own ? grantMinutes(value.value, unit.value as GrantUnit) : preset);
  const chip = (label: string, on: () => boolean, choose: () => void) => {
    const el = h("button", { type: "button", class: "grant-chip", onclick: () => (choose(), draw()) }, label);
    return { el, on };
  };
  const fixed = (label: string, m: number) =>
    chip(
      label,
      () => !own && preset === m,
      () => {
        own = false;
        preset = m;
      },
    );
  const chips = [
    ...GRANT_PRESETS.map((m) => fixed(minutesLabel(m), m)),
    chip(
      t("Own time…"),
      () => own,
      () => {
        own = true;
        setTimeout(() => value.select(), 0);
      },
    ),
    ...(session ? [fixed(t("This session"), Infinity)] : []),
  ];
  const draw = () => {
    for (const c of chips) {
      c.el.classList.toggle("on", c.on());
      c.el.setAttribute("aria-pressed", String(c.on()));
    }
    ownRow.hidden = !own;
    const m = minutes();
    if (m !== null) remember(key, m);
    changed(m);
  };
  value.addEventListener("input", draw);
  unit.addEventListener("change", draw);
  const el = h(
    "div",
    { class: "grant-time" },
    h("span", { class: "muted" }, t("Without questions for:")),
    ...chips.map((c) => c.el),
    ownRow,
  );
  draw();
  return { el, minutes };
}
