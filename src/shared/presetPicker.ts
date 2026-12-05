// Model preset buttons of the session dialogs ("New session", "Copy session"; desktop and webapp): one button per
// preset with its model and thinking level, after the dialog's own options ("Default model", "Like the original").
import type { ModelPreset } from "./api";
import { h } from "./dom";
import { shortModel, thinkingLabel } from "./format";

/** One button of the grid: id that is picked, name, and a second line (model, thinking level) */
export interface PresetOption {
  id: string;
  name: string;
  sub: string;
}

/** The presets of the settings as options: name, short model name and thinking level */
export function presetOptions(presets: ModelPreset[]): PresetOption[] {
  return presets.map((p) => ({
    id: p.id,
    name: p.name,
    sub: [p.model ? shortModel(p.model.split("/").slice(1).join("/")) : "", p.thinking ? thinkingLabel(p.thinking) : ""]
      .filter(Boolean)
      .join(" · "),
  }));
}

/**
 * Grid of option buttons (class `preset-grid`). `options` and `current` are read on every draw; a click calls `pick`,
 * which decides and draws again (`render`).
 */
export function presetPicker(
  options: () => PresetOption[],
  current: () => string,
  pick: (id: string) => void,
): { el: HTMLElement; render: () => void } {
  const el = h("div", { class: "preset-grid" });
  const render = () =>
    el.replaceChildren(
      ...options().map((p) =>
        h(
          "button",
          {
            type: "button",
            class: `preset-btn ${p.id === current() ? "on" : ""}`,
            "aria-pressed": p.id === current() ? "true" : "false",
            onclick: () => pick(p.id),
          },
          h("span", { class: "preset-name" }, p.name),
          h("span", { class: "preset-sub" }, p.sub),
        ),
      ),
    );
  render();
  return { el, render };
}
