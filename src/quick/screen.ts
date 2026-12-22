// 🖥 in the quick bar: let Pi look at or operate the screen in the session the bar talks to. The bar only collects the
// wish (mode, time without questions); it goes along with the next message or utterance and the main window applies it
// (quickBridge.ts prepareTab → screenControl.ts grantScreen) and says what is on (`screen-state`). Nothing is granted
// by itself: the last mode and time are only filled in again.
import { emit, listen } from "@tauri-apps/api/event";
import { api } from "../shared/api";
import { errMsg } from "../shared/dom";
import { t } from "../shared/i18n";
import {
  grantLeft,
  grantMinutes,
  minutesLabel,
  ScreenEvent,
  type GrantUnit,
  type ScreenGrant,
  type ScreenLive,
} from "../shared/screenGrant";
import { $, input, LAST_SCREEN, readStore, screenBtn, screenRow, showError, writeStore } from "./dom";
import { fit } from "./size";
import { state } from "./state";

const liveText = $("q-screen-live");
const stopBtn = $<HTMLButtonElement>("q-screen-stop");
const modeSel = $<HTMLSelectElement>("q-screen-mode");
const timeInput = $<HTMLInputElement>("q-screen-time");
const unitSel = $<HTMLSelectElement>("q-screen-unit");
const okBtn = $<HTMLButtonElement>("q-screen-ok");

/** What is on right now, as the main window says */
let live: ScreenLive[] = [];

const modeName = (mode: string) => (mode === "control" ? t("Control") : t("Look"));

/** The granted access for the message that goes out now; it goes along once */
export function takeGrant(): ScreenGrant | undefined {
  const grant = state.grant ?? undefined;
  state.grant = null;
  if (grant) render();
  return grant;
}

/** Ask the main window what is on (the bar opened) */
export function requestScreen() {
  void emit(ScreenEvent.request).catch((e: unknown) => showError(errMsg(e)));
}

function render() {
  const waiting = state.grant;
  screenBtn.classList.toggle("on", !!waiting || live.length > 0);
  screenBtn.setAttribute("aria-expanded", String(!screenRow.hidden));
  stopBtn.hidden = !waiting && !live.length;
  if (waiting) {
    const time = waiting.minutes ? minutesLabel(waiting.minutes) : t("asks every time");
    liveText.textContent = t("Screen: {mode} · {time} – starts with the next message", {
      mode: modeName(waiting.mode),
      time,
    });
  } else {
    liveText.textContent = live
      .map(
        (l) =>
          `${t("Screen")}: ${modeName(l.mode)} · ${grantLeft(l.until, Date.now()) || t("asks every time")} · ${l.title}`,
      )
      .join("  ");
  }
  liveText.title = liveText.textContent ?? "";
}

/** "Allow" (or Enter in the time field): an empty time means Pi asks before every action */
function allow() {
  const raw = timeInput.value.trim();
  const minutes = raw && Number(raw) !== 0 ? grantMinutes(raw, unitSel.value as GrantUnit) : 0;
  if (minutes === null) return showError(t("Enter a time, e.g. 45 minutes."));
  state.grant = { mode: modeSel.value === "control" ? "control" : "share", minutes };
  try {
    writeStore(LAST_SCREEN, JSON.stringify([modeSel.value, raw, unitSel.value]));
  } catch (e) {
    showError(errMsg(e)); // only the prefilled values are lost
  }
  render();
  fit();
  input.focus();
}

/** "Stop": what waits is dropped, and the main window switches every session off */
function stop() {
  state.grant = null;
  void emit(ScreenEvent.stop).catch((e: unknown) => showError(errMsg(e)));
  render();
  input.focus();
}

export function wireScreen() {
  try {
    const [mode, time, unit] = JSON.parse(readStore(LAST_SCREEN) ?? "[]") as (string | undefined)[];
    modeSel.value = mode === "control" ? "control" : "share";
    timeInput.value = time ?? "15";
    unitSel.value = unit === "h" ? "h" : "min";
  } catch {
    timeInput.value = "15"; // broken values: the defaults
  }
  timeInput.placeholder = "0";
  // only the Mac can share its screen
  api
    .screenStatus()
    .then((s) => (screenBtn.hidden = !s.supported))
    .catch((e: unknown) => console.warn("screen status failed", e));
  screenBtn.addEventListener("click", () => {
    screenRow.hidden = !screenRow.hidden;
    render();
    fit();
    if (screenRow.hidden) input.focus();
    else timeInput.focus();
  });
  okBtn.addEventListener("click", allow);
  stopBtn.addEventListener("click", stop);
  timeInput.addEventListener("keydown", (e) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    allow();
  });
  for (const sel of [modeSel, unitSel]) sel.addEventListener("change", () => timeInput.focus());
  void listen<ScreenLive[]>(ScreenEvent.state, (e) => {
    live = e.payload;
    render();
  }).catch((e: unknown) => showError(errMsg(e)));
  setInterval(() => live.length && render(), 5000);
  render();
}
