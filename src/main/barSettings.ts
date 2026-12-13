// The "Quick launcher" section of the settings dialog: the bar's double tap, the double tap that starts a call
// (`ui.bar.callTap`), the keyboard shortcut and the bar's position. The two double taps may not use the same
// key – that is refused here before anything is written (rule 2a) – and the call tap is committed through the
// Rust command, which saves `ui.bar` and refuses a clash again (see barTaps.ts). P5 fills this file further
// with the bar's targets.
import { api, type DoubleTapStatus } from "../shared/api";
import { errMsg, h, toast } from "../shared/dom";
import { t } from "../shared/i18n";
import { cleanBar } from "../shared/barTarget";
import { checkTapPair, commitTaps } from "../shared/barTaps";
import { state } from "./state";

/** The keys the settings offer; the names are the ones doubletap.rs knows (`TAP_KEYS` in barTarget.ts) */
function tapOptions(): [string, string][] {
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

/** What the status line says for one of the two bindings */
function tapStatusText(choice: string, st: DoubleTapStatus | "", kind: "bar" | "call"): string {
  if (choice === "off") return t("Double tap is off.");
  switch (st) {
    case "active":
      return kind === "call"
        ? t("Active. Tap the key twice quickly to start or stop a call.")
        : t("Active. Tap the key twice quickly.");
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

export interface QuickLauncher {
  /** The section as it goes into the dialog */
  el: HTMLElement;
  /** The keyboard shortcut field (the dialog registers it itself, as before) */
  hotkey: () => string;
  /** The bar's double tap as the dropdown shows it now (the dialog stores it in `ui.doubleTap`) */
  barTap: () => string;
  /** Show why the keyboard shortcut could not be registered */
  reportHotkey: (msg: string) => void;
  /**
   * Before anything is written: the two bindings may not use the same key ("option" and "rightOption" fire
   * under either hand). Shows why and returns false – then the dialog stays as it is.
   */
  check: () => boolean;
  /**
   * Commit both bindings after the config is saved: the bar's key arms the listener, the call tap is saved by
   * Rust (which refuses a clash again). False = an error is shown and the dialog stays open.
   */
  apply: () => Promise<boolean>;
}

/** The "Quick launcher" section; the values come from the settings as they were loaded */
export function quickLauncher(): QuickLauncher {
  const bar = cleanBar(state.config.ui.bar);
  const curBarTap = state.config.ui.doubleTap ?? "option";
  const select = (value: string) =>
    h(
      "select",
      {},
      ...tapOptions().map(([v, l]) => h("option", { value: v, selected: v === value }, l)),
    ) as HTMLSelectElement;
  const barSel = select(curBarTap);
  const callSel = select(bar.callTap);
  const barStatus = h("p", { class: "hint", "data-testid": "tap-status-bar" }, "");
  const callStatus = h("p", { class: "hint", "data-testid": "tap-status-call" }, "");

  const row = (label: string, sel: HTMLSelectElement, status: HTMLElement, kind: "bar" | "call") => {
    const show = (st: DoubleTapStatus | "") => {
      status.textContent = tapStatusText(sel.value, st, kind);
      status.style.color = st === "permission" && sel.value !== "off" ? "var(--danger)" : "";
    };
    sel.addEventListener("change", () => show(lastStatus));
    return { row: h("div", { class: "row" }, h("label", {}, label), sel), show };
  };
  const barRow = row(t("Double tap"), barSel, barStatus, "bar");
  const callRow = row(t("Double tap for a call"), callSel, callStatus, "call");

  // one listener for both bindings: its status says whether macOS delivers keyboard events at all
  let lastStatus: DoubleTapStatus | "" = "";
  const showStatus = (st: DoubleTapStatus | "") => {
    lastStatus = st;
    barRow.show(st);
    callRow.show(st);
  };
  showStatus("");
  // the listener's status is a hint, but a failing command must not stay silent
  api
    .doubleTapStatus()
    .then(showStatus)
    .catch((e) => console.warn("double tap status failed", e));

  const hk = h("input", {
    type: "text",
    value: state.config.ui.quickHotkey || "Alt+Shift+Space",
    placeholder: "Alt+Shift+Space",
  }) as HTMLInputElement;
  const hotkeyHint = h(
    "p",
    { class: "hint" },
    t("Examples: Alt+Shift+Space, CommandOrControl+Shift+K, Control+Alt+P. Alt = ⌥ Option."),
  );
  /** Where a refusal or an error of the commit is shown */
  const report = (msg: string) => {
    callStatus.textContent = msg;
    callStatus.style.color = "var(--danger)";
  };

  const reportHotkey = (msg: string) => {
    hotkeyHint.textContent = msg;
    hotkeyHint.style.color = "var(--danger)";
  };

  // registration at start-up may have failed (shortcut taken): show why
  api
    .hotkeyStatus()
    .then((s) => {
      if (s.error) reportHotkey(s.error);
    })
    .catch((e) => console.warn("hotkey status failed", e));

  const el = h(
    "section",
    { class: "set-sec" },
    barRow.row,
    barStatus,
    callRow.row,
    callStatus,
    h("div", { class: "row" }, h("label", {}, t("Keyboard shortcut")), hk),
    hotkeyHint,
    h(
      "div",
      { class: "row" },
      h("label", {}, t("Bar position")),
      h(
        "div",
        {},
        h(
          "button",
          { class: "ghost", onclick: () => api.quickResetPos().then(() => toast(t("Position reset"))) },
          t("Reset"),
        ),
        h("span", { class: "muted" }, `  ${t("The bar remembers where you drag it.")}`),
      ),
    ),
  );

  const check = () => {
    const pair = checkTapPair(barSel.value, callSel.value);
    if (pair.ok) {
      callStatus.style.color = "";
      return true;
    }
    report(t("The bar already uses this key for its double tap. Choose another one."));
    return false;
  };

  const apply = async () => {
    try {
      const stored = await commitTaps(
        { bar: barSel.value, call: callSel.value },
        {
          setDoubleTap: (key: string) => api.setDoubleTap(key),
          setCallTap: (key: string) => api.setCallTap(key),
        },
      );
      // only what Rust stored is written back: a refused value never reaches the configuration
      state.config.ui.doubleTap = stored.bar;
      state.config.ui.bar = { ...cleanBar(state.config.ui.bar), callTap: stored.call };
      callStatus.style.color = "";
      return true;
    } catch (e) {
      report(errMsg(e));
      return false;
    }
  };

  return { el, hotkey: () => hk.value.trim(), barTap: () => barSel.value, reportHotkey, check, apply };
}
