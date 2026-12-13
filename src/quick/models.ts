// The bar's model choice: the preset dropdown, the model and thinking-level dropdowns and the model cache per
// host. A chosen preset hides the two dropdowns; an existing session keeps its own model unless something is
// picked in the bar right now, and the configured target (`kind: "bar"`) sends nothing until the user picks – the
// main window then works out the chain target → project → host → settings (src/main/quickBridge.ts).
//
// Rule 2a: what is picked in the bar survives a change of the target (text, attachment, preset, model and
// thinking level stay); the last choice is only the default for a new session. Rule 2b: a host whose models
// cannot be read says so in the hint line instead of looking like "no models".

import { api, type ModelInfo, type ModelPreset } from "../shared/api";
import { errMsg } from "../shared/dom";
import { shortModel, thinkingLabel } from "../shared/format";
import { CONFIGURED, parseValue, type ParsedValue } from "../shared/barPick";
import { t } from "../shared/i18n";
import { levelsFor } from "../shared/thinkingLevels";
import {
  LAST_EFFORT,
  LAST_MODEL,
  LAST_PRESET,
  RECENT_MODELS,
  effortSel,
  modelSel,
  presetSel,
  readStore,
  showError,
  writeStore,
} from "./dom";
import type { PickPlan } from "./pick";
import { state } from "./state";

/** Models already read from a host: "loading" while the call runs, "error" when it failed */
const modelsByHost = new Map<string, ModelInfo[] | "loading" | "error">();

/** The plan of the last render, so an asynchronous result can redraw the same view */
let drawn: PickPlan | null = null;

const option = (value: string, label: string) => {
  const o = document.createElement("option");
  o.value = value;
  o.textContent = label;
  return o;
};

/** The dropdown value as its parts (`bar` = the configured target, which has no parts of its own) */
function parts(plan: PickPlan): ParsedValue {
  return parseValue(plan.value);
}

/** The message goes to a session that already exists (the current one or a saved one) */
export function existingTarget(plan: PickPlan): boolean {
  if (plan.value === "active") return true;
  const p = parts(plan);
  return p.kind === "session" && !!p.path;
}

/**
 * An existing session keeps its own model unless something is picked in the bar right now. The configured target
 * counts the same way: it travels as `kind: "bar"` and the main window knows the project's and the host's default.
 * The last choice of the bar is only the default for new sessions – otherwise it would switch older sessions back.
 */
export function keepSession(plan: PickPlan): boolean {
  return !state.touched && (plan.value === CONFIGURED || existingTarget(plan));
}

/** Whose models the dropdown shows: the configured target's host, the picked session's or the current one */
export function hostIdOf(plan: PickPlan): string | undefined {
  if (plan.value === "active") return state.activeSession?.hostId;
  if (plan.value === CONFIGURED) return plan.hostId || undefined;
  return parts(plan).hostId || undefined;
}

/** The preset the bar sends; undefined when the model is picked individually */
export function currentPreset(): ModelPreset | undefined {
  return state.config?.presets?.find((p) => p.id === presetSel.value);
}

/** The model the bar sends; null when the preset or the session decides */
export function selectedModel(): ModelInfo | null {
  const v = modelSel.value;
  const hostId = drawn ? hostIdOf(drawn) : undefined;
  const entry = hostId ? modelsByHost.get(hostId) : undefined;
  if (!v || !Array.isArray(entry)) return null;
  return entry.find((m) => `${m.provider}/${m.id}` === v) ?? null;
}

/** Forget the hosts whose models could not be read, so the next opening tries again */
export function retryModels() {
  for (const [k, v] of modelsByHost) if (v === "error") modelsByHost.delete(k);
}

/** Preset dropdown; a chosen preset hides the model and thinking dropdowns */
export function renderPresets(plan: PickPlan) {
  drawn = plan;
  const presets = state.config?.presets ?? [];
  // existing session: keep its model; otherwise the choice in this bar, else the last one, else the first preset
  const prev = keepSession(plan)
    ? ""
    : state.touched
      ? presetSel.value
      : (readStore(LAST_PRESET) ?? presets[0]?.id ?? "");
  presetSel.replaceChildren(...presets.map((p) => option(p.id, p.name)), option("", t("Custom")));
  presetSel.value = presets.some((p) => p.id === prev) ? prev : "";
  presetSel.hidden = !presets.length;
  showPresetChoice();
}

function showPresetChoice() {
  const p = currentPreset();
  presetSel.classList.toggle("set", !!p);
  modelSel.hidden = !!p;
  effortSel.hidden = !!p;
}

/** Read the models of the target's host (once per host) and draw the dropdowns */
export function loadModels(plan: PickPlan) {
  const hostId = hostIdOf(plan);
  drawn = plan;
  if (!hostId) return renderModels(plan);
  if (!modelsByHost.has(hostId)) {
    modelsByHost.set(hostId, "loading");
    api
      .listModels(hostId)
      .then((list) => modelsByHost.set(hostId, list))
      .catch((e) => {
        modelsByHost.set(hostId, "error");
        showError(`${t("Model")}: ${errMsg(e)}`);
      })
      .finally(() => drawn && renderModels(drawn));
  }
  renderModels(plan);
}

export function renderModels(plan: PickPlan) {
  drawn = plan;
  const hostId = hostIdOf(plan);
  const entry = hostId ? modelsByHost.get(hostId) : undefined;
  const prev = keepSession(plan) ? "" : state.touched ? modelSel.value : readStore(LAST_MODEL) || "";
  // "default" = PiBar's default for new sessions (Settings) if set, otherwise Pi's own
  const ui = state.config?.ui;
  const defPreset = state.config?.presets?.find((p) => p.id === ui?.defaultPreset);
  const defName =
    defPreset?.name ?? (ui?.defaultModel ? shortModel(ui.defaultModel.split("/").slice(1).join("/")) : "");
  const opts: HTMLElement[] = [
    option(
      "",
      existingTarget(plan)
        ? t("Model: as in the session")
        : defName
          ? `${t("Model: default")} (${defName})`
          : t("Model: default"),
    ),
  ];
  if (entry === "loading") opts.push(option("", t("Loading models …")));
  if (Array.isArray(entry)) {
    const keys = new Set(entry.map((m) => `${m.provider}/${m.id}`));
    const recent = (readStore(RECENT_MODELS) || "").split("\n").filter((k) => keys.has(k));
    if (recent.length) {
      const g = document.createElement("optgroup");
      g.label = t("Recent");
      recent.forEach((k) => g.append(option(k, shortModel(k.split("/").slice(1).join("/")))));
      opts.push(g);
    }
    const groups = new Map<string, HTMLOptGroupElement>();
    for (const m of entry) {
      let g = groups.get(m.provider);
      if (!g) {
        g = document.createElement("optgroup");
        g.label = m.provider;
        groups.set(m.provider, g);
        opts.push(g);
      }
      g.append(option(`${m.provider}/${m.id}`, shortModel(m.id)));
    }
  }
  modelSel.replaceChildren(...opts);
  const values = [...modelSel.options].map((o) => o.value);
  modelSel.value = values.includes(prev) ? prev : "";
  renderEffort();
}

/** The thinking-level dropdown; it needs the plan of the last render (`drawn`), which every render sets */
export function renderEffort() {
  const plan = drawn;
  if (!plan) return;
  const prev = keepSession(plan) ? "" : state.touched ? effortSel.value : readStore(LAST_EFFORT) || "";
  const m = selectedModel();
  const levels = levelsFor(m ? `${m.provider}/${m.id}` : null, {
    hostId: hostIdOf(plan),
    thinking: m?.thinking,
  });
  effortSel.replaceChildren(
    option("", existingTarget(plan) ? t("Thinking: as in the session") : t("Thinking: default")),
    ...levels.map((l) => option(l, `${t("Thinking")}: ${thinkingLabel(l)}`)),
  );
  effortSel.value = levels.includes(prev) ? prev : "";
  modelSel.classList.toggle("set", !!modelSel.value);
  effortSel.classList.toggle("set", !!effortSel.value);
}

/** Wire the three dropdowns: a pick is stored, and `onChange` redraws the bar and gives the input its focus */
export function wireModels(onChange: () => void) {
  presetSel.addEventListener("change", () => {
    state.touched = true;
    writeStore(LAST_PRESET, presetSel.value);
    showPresetChoice();
    onChange();
  });
  modelSel.addEventListener("change", () => {
    state.touched = true;
    writeStore(LAST_MODEL, modelSel.value);
    renderEffort();
    onChange();
  });
  effortSel.addEventListener("change", () => {
    state.touched = true;
    writeStore(LAST_EFFORT, effortSel.value);
    renderEffort();
    onChange();
  });
}
