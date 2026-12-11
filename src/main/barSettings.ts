// Settings of the quick bar in the "Quick launcher" section: today the double tap for "call" (ui.bar.callTap,
// spec 2.5); later packages add the bar targets, collecting and "show the main window" here (P5).
// Returns the editor element, a getter for the edited ui.bar and a hook the dialog calls when ui.doubleTap changed.
import { api, DoubleTapStatus } from "../shared/api";
import { h } from "../shared/dom";
import { t } from "../shared/i18n";
import { cleanBar, tapConflict } from "../shared/barTarget";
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

export interface BarEditor {
  el: HTMLElement;
  /** The edited ui.bar (cleaned); only callTap so far, P5 adds the rest */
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

  const row = h("div", { class: "row" }, h("label", {}, t("Double tap for call")), sel);
  return {
    el: h("div", {}, row, status, conflict),
    get: () => draft,
    retap: (barTap: string) => {
      accept(barTap);
      show();
    },
  };
}
