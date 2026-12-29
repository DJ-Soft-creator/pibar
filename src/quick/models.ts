// The bar's model choice: the preset dropdown, the model and thinking-level dropdowns and the model cache per
// host. A chosen preset hides the two dropdowns. What is picked here stays: it is stored on the device
// (choice.ts) and used again at every opening, for both targets of the bar and for new sessions, until something
// else is picked. A session chosen by hand keeps its own model unless something is picked in this opening.
//
// Rule 2a: what is picked in the bar survives a change of the target (text, attachment, preset, model and
// thinking level stay). Rule 2b: a host whose models cannot be read says so in the hint line instead of looking
// like "no models".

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
  fillSelect,
  input,
  readStore,
  showError,
  writeStore,
} from "./dom";
import { CHOICE, choiceToSend, NO_CHOICE, readChoice, type BarChoice } from "./choice";
import type { PickPlan } from "./pick";
import type { SendChoice } from "./send";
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

/** The choice that stays, as it is stored (null = nothing was ever picked in the bar) */
let kept: BarChoice | null = readChoice(readStore(CHOICE));

/**
 * The choice that counts for what the bar shows. A session picked by hand keeps its own model until something is
 * picked in this opening. Nothing ever picked: the configured target leaves the model to the main window (target →
 * project → host → settings), a new session starts with what the older versions of the bar remembered.
 */
export function choiceFor(plan: PickPlan): BarChoice {
  if (existingTarget(plan) && !state.touched) return NO_CHOICE;
  if (kept) return kept;
  if (plan.value === CONFIGURED) return NO_CHOICE;
  return {
    preset: readStore(LAST_PRESET) ?? state.config?.presets?.[0]?.id ?? "",
    model: readStore(LAST_MODEL) ?? "",
    thinking: readStore(LAST_EFFORT) ?? "",
  };
}

/** What the next message takes along for the plan drawn last */
export function currentChoice(): SendChoice {
  if (!drawn) return { model: null, thinking: null, preset: null };
  const entry = modelsByHost.get(hostIdOf(drawn) ?? "");
  return choiceToSend(choiceFor(drawn), state.config?.presets ?? [], Array.isArray(entry) ? entry : null);
}

/** Whose models the dropdown shows: the configured target's host, the picked session's or the current one */
export function hostIdOf(plan: PickPlan): string | undefined {
  if (plan.value === "active") return state.activeSession?.hostId;
  if (plan.value === CONFIGURED) return plan.hostId || undefined;
  return parts(plan).hostId || undefined;
}

/** The preset the bar shows; undefined when the model is picked individually */
function currentPreset(): ModelPreset | undefined {
  return state.config?.presets?.find((p) => p.id === presetSel.value);
}

/** The model the dropdown shows; null when the preset or the session decides */
function selectedModel(): ModelInfo | null {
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
  const prev = choiceFor(plan).preset;
  fillSelect(
    presetSel,
    [...presets.map((p) => option(p.id, p.name)), option("", t("Custom"))],
    presets.some((p) => p.id === prev) ? prev : "",
  );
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
  const prev = choiceFor(plan).model;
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
  const qs = option("", t("QS (unassigned)"));
  qs.disabled = true;
  opts.push(qs);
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
  // while the list is loading the kept model already shows: it is the one that will be sent
  if (prev && !Array.isArray(entry)) opts.push(option(prev, shortModel(prev.split("/").slice(1).join("/"))));
  fillSelect(modelSel, opts, prev);
  renderEffort();
}

/** The thinking-level dropdown; it needs the plan of the last render (`drawn`), which every render sets */
export function renderEffort() {
  const plan = drawn;
  if (!plan) return;
  const prev = choiceFor(plan).thinking;
  const m = selectedModel();
  const levels = [
    ...levelsFor(m ? `${m.provider}/${m.id}` : null, {
      hostId: hostIdOf(plan),
      thinking: m?.thinking,
    }),
  ];
  // a level this model is not known to have still shows: it goes out, and Pi takes the nearest one it has
  if (prev && !levels.includes(prev)) levels.push(prev);
  fillSelect(
    effortSel,
    [
      option("", existingTarget(plan) ? t("Thinking: as in the session") : t("Thinking: default")),
      ...levels.map((l) => option(l, `${t("Thinking")}: ${thinkingLabel(l)}`)),
    ],
    prev,
  );
  modelSel.classList.toggle("set", !!modelSel.value);
  effortSel.classList.toggle("set", !!effortSel.value);
}

/**
 * Wire the three dropdowns: a pick is stored for the next openings, the input gets the focus back – so typing and
 * Enter work at once and the bar closes again when it loses the focus – and `onChange` redraws the bar.
 */
export function wireModels(onChange: () => void) {
  const pick = (part: Partial<BarChoice>) => {
    const before = drawn ? choiceFor(drawn) : (kept ?? NO_CHOICE);
    kept = { ...before, ...part };
    state.touched = true;
    if (part.model) remember(part.model);
    try {
      writeStore(CHOICE, JSON.stringify(kept));
    } catch (e) {
      showError(errMsg(e)); // it counts until the app is closed
    }
    input.focus();
    onChange();
  };
  presetSel.addEventListener("change", () => pick({ preset: presetSel.value }));
  modelSel.addEventListener("change", () => pick({ model: modelSel.value }));
  effortSel.addEventListener("change", () => pick({ thinking: effortSel.value }));
}

/** The models picked last stand at the top of the dropdown */
function remember(model: string) {
  const recent = [model, ...(readStore(RECENT_MODELS) ?? "").split("\n").filter((k) => k && k !== model)].slice(0, 5);
  writeStore(RECENT_MODELS, recent.join("\n"));
}
