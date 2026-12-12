// Bar part of the settings dialog ("Quick launcher" section): the double tap that starts a call, with its status and
// the check against the double tap that opens the bar (tapConflict). More bar settings (targets, collecting) follow here.
import { api, type BarCfg, type DoubleTapStatus } from "../shared/api";
import { cleanBar, tapConflict } from "../shared/barTarget";
import { h, toast } from "../shared/dom";
import { t } from "../shared/i18n";

export interface BarSettings {
  /** Rows for the section, in order */
  rows: HTMLElement[];
  /** false = the choices cannot be saved (the reason is shown in red); check before changing anything */
  check(): boolean;
  /** ui.bar with the choices of this part; keeps everything else (pinned is owned by Rust) */
  get(current: BarCfg | undefined): BarCfg;
  /** Tell the Rust core the new call shortcut */
  apply(): Promise<void>;
}

/**
 * @param barTap the select of the bar's own double tap (ui.doubleTap), compared with the call's choice
 * @param options the key choices, as the select of the bar's double tap offers them
 * @param statusText status line for a key choice and the listener status
 */
export function barSettings(
  current: BarCfg | undefined,
  barTap: HTMLSelectElement,
  options: [string, string][],
  statusText: (choice: string, st: DoubleTapStatus | "") => string,
): BarSettings {
  const cur = cleanBar(current).callTap;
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
    check: () => {
      if (!conflict()) return true;
      void show();
      toast(conflictText(), "err");
      return false;
    },
    get: (cfg) => ({ ...cleanBar(cfg), callTap: sel.value }),
    apply: async () => {
      await api.setCallTap(sel.value).catch(() => {});
    },
  };
}
