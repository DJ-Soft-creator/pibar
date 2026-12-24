// "Other sessions are running" above the input (desktop and webapp): which ones, for how long, and a button to queue
// the message until they are done. The caller says what runs; tested in otherRuns.test.ts.
import { h } from "./dom";
import { t } from "./i18n";
import { minutesLabel } from "./screenGrant";

export interface OtherRun {
  key: string;
  title: string;
  /** Working since (ms since epoch), 0 = not known */
  since: number;
}

/** More than this are only counted */
const SHOWN = 3;

/** "since 12 min"; "" when the start is not known */
export function sinceLabel(since: number, now: number): string {
  if (!since) return "";
  const min = Math.floor(Math.max(0, now - since) / 60_000);
  return t("for {time}", { time: min ? minutesLabel(min) : "< 1 min" });
}

/** Longest running first, those without a known start last */
export function orderRuns(runs: OtherRun[]): OtherRun[] {
  return [...runs].sort((a, b) => (a.since || Infinity) - (b.since || Infinity) || a.title.localeCompare(b.title));
}

export interface OtherRunsActions {
  open(run: OtherRun): void;
  queue(): void;
  /** There is something to queue */
  canQueue: boolean;
}

const drawn = new WeakMap<HTMLElement, string>();

/** Draw the line; touches the page only when something changed, so it can be called every second */
export function renderOtherRuns(el: HTMLElement, runs: OtherRun[], act: OtherRunsActions, now = Date.now()) {
  el.hidden = !runs.length;
  const list = orderRuns(runs).map((r) => ({ ...r, time: sinceLabel(r.since, now) }));
  const state = JSON.stringify([list.map((r) => [r.key, r.title, r.time]), act.canQueue]);
  if (drawn.get(el) === state) return;
  drawn.set(el, state);
  const more = list.slice(SHOWN);
  el.replaceChildren(
    h("span", { class: "other-label" }, runs.length > 1 ? t("Other sessions running:") : t("Other session running:")),
    ...list
      .slice(0, SHOWN)
      .map((r) =>
        h(
          "button",
          { type: "button", class: "other-run", title: t("Open session"), onclick: () => act.open(r) },
          h("span", { class: "other-name" }, r.title),
          r.time ? h("span", { class: "other-time" }, r.time) : null,
        ),
      ),
    more.length ? h("span", { title: more.map((r) => `${r.title} ${r.time}`).join("\n") }, `+${more.length}`) : "",
    h(
      "button",
      {
        type: "button",
        class: "other-queue",
        disabled: !act.canQueue,
        title: act.canQueue ? t("Starts when the other sessions are done") : t("Write a message first"),
        onclick: () => act.queue(),
      },
      t("Queue message"),
    ),
  );
}
