// The screenshots of a run as evidence in the chat: what Pi saw and did on the Mac, one strip per user message. It
// stays below the newest step and is visible in every chat view, also where tool calls are hidden. How it looks
// (collapsed, small, newest one big) is one choice for the window, kept in localStorage and applied by CSS alone.
import { h } from "../shared/dom";
import { icon } from "../shared/icons";
import { t } from "../shared/i18n";
import { isShotView, SHOT_VIEWS, type ShotInfo, type ShotView } from "../shared/shotView";
import { openMenu, type MenuEntry } from "./menu";

const KEY = "pibar.shots.view";

export function shotView(): ShotView {
  const v = document.documentElement.dataset.shots;
  return isShotView(v) ? v : "last";
}

export function setShotView(v: ShotView) {
  document.documentElement.dataset.shots = v;
  try {
    localStorage.setItem(KEY, v);
  } catch {
    /* only the choice for the next start is lost */
  }
}

/** Apply the saved choice; call once at startup */
export function wireShotView() {
  let v: unknown = null;
  try {
    v = localStorage.getItem(KEY);
  } catch {
    /* default */
  }
  document.documentElement.dataset.shots = isShotView(v) ? v : "last";
}

/** The three ways to show screenshots, for a menu */
export function shotViewItems(): MenuEntry[] {
  return [
    { heading: t("Screenshots in the chat") },
    ...SHOT_VIEWS.map(([v, label, desc]) => ({
      label: t(label),
      desc: t(desc),
      selected: v === shotView(),
      onSelect: () => setShotView(v),
    })),
  ];
}

export class ShotStrip {
  private readonly row = h("div", { class: "shots-row" });
  private readonly count = h("span", {});
  private readonly el: HTMLElement;

  constructor() {
    const fold = h(
      "button",
      { type: "button", class: "shots-head", onclick: () => this.toggle() },
      h("span", { class: "shots-chev", "aria-hidden": "true" }, "▸"),
      this.count,
    );
    const view: HTMLElement = h(
      "button",
      {
        type: "button",
        class: "shots-view",
        title: t("Screenshots in the chat"),
        onclick: () => openMenu(view, shotViewItems(), "right"),
      },
      icon("image", 14),
    );
    this.el = h("div", { class: "part shots" }, h("div", { class: "shots-bar" }, fold, view), this.row);
  }

  /** In the collapsed view a click opens this strip; in the others it closes it */
  private toggle() {
    this.el.classList.toggle("flip");
  }

  /** Add a picture and move the strip into the answer it belongs to, above time and buttons */
  add(src: string, info: ShotInfo, msg: Element | null) {
    const mark = h("span", { class: "shot-mark", hidden: !info.mark });
    if (info.mark) {
      mark.style.left = `${info.mark[0] * 100}%`;
      mark.style.top = `${info.mark[1] * 100}%`;
    }
    this.row.append(
      h(
        "figure",
        { class: "shot", title: info.caption },
        h("div", { class: "shot-pic" }, h("img", { class: "msg-img", src, alt: info.caption }), mark),
        h("figcaption", {}, info.caption),
      ),
    );
    this.count.textContent = t("Screenshots: {n}", { n: this.row.childElementCount });
    if (!msg || this.el.parentElement === msg) return;
    msg.insertBefore(this.el, msg.querySelector(":scope > .msg-time, :scope > .msg-acts"));
  }
}
