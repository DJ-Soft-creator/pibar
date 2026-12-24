// The collected messages of a session above the input (desktop and webapp): count, "Send now", and the list with
// "back into the input" and "remove" per message. Store and logic: collectBox.ts.
import { clockTime, type CollectorEntry } from "./collector";
import { h } from "./dom";
import { icon } from "./icons";
import { t } from "./i18n";

export interface CollectActions {
  send(): void;
  edit(note: CollectorEntry): void;
  remove(note: CollectorEntry): void;
}

export function renderCollected(el: HTMLElement, notes: CollectorEntry[], act: CollectActions) {
  el.hidden = !notes.length;
  const btn = (title: string, label: string | Node, fn: () => void) =>
    h("button", { type: "button", class: "msg-act", title, "aria-label": title, onclick: fn }, label);
  el.replaceChildren(
    h(
      "div",
      { class: "collect-head" },
      icon("tray", 14),
      h("span", {}, t("Collected: {n}", { n: notes.length })),
      h("button", { type: "button", class: "collect-send", onclick: () => act.send() }, t("Send now")),
    ),
    ...notes.map((n) =>
      h(
        "div",
        { class: "collect-item", title: n.text },
        h("span", { class: "collect-time" }, clockTime(n.at)),
        h("span", { class: "collect-text" }, n.text.replace(/\s+/g, " ")),
        btn(t("Back into the input"), icon("edit", 13), () => act.edit(n)),
        btn(t("Remove"), "×", () => act.remove(n)),
      ),
    ),
  );
}
