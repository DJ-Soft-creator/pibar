// The night question of the quick bar, inline above the footer: "Continue yesterday's session or start a new one for
// today?" with two buttons. It shows when the day target asks (see src/shared/barDay.ts); the answer is stored by
// targets.ts and valid until the day changes.
import type { DayView } from "../shared/barDay";
import { shortDate } from "../shared/barView";
import type { NightAnswer } from "../shared/daily";
import { getLang, t } from "../shared/i18n";
import { fit } from "./window";
import { $ } from "./state";

const row = $("q-night");
const text = $("q-night-text");
const keepBtn = $("q-night-keep");
const newBtn = $("q-night-new");

/** Show the question for a day that asks, else hide it */
export function renderNight(view: DayView | null) {
  const wasHidden = row.hidden;
  row.hidden = !view?.ask;
  if (view?.ask) {
    text.textContent = t("Continue yesterday's session ({yesterday}) or start a new one for today ({today})?", {
      yesterday: shortDate(view.yesterday, getLang()),
      today: shortDate(view.today, getLang()),
    });
  }
  if (wasHidden !== row.hidden) fit();
}

/** Put the focus on the first button (a send that waits for the answer points here) */
export function focusNight() {
  keepBtn.focus();
}

/** Register what happens with the answer */
export function wireNight(answer: (a: NightAnswer) => void) {
  keepBtn.addEventListener("click", () => answer("keep"));
  newBtn.addEventListener("click", () => answer("new"));
}
