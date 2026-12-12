// Preset, model and thinking-level choice of the quick bar: the preset dropdown (a chosen preset hides the model and
// thinking dropdowns), the models of the target's host and the levels of the chosen model. An existing session keeps its
// own model unless something is picked in the bar right now.
import { api, ModelInfo, ModelPreset, type QuickSubmit } from "../shared/api";
import { shortModel, thinkingLabel } from "../shared/format";
import { t } from "../shared/i18n";
import { splitModelKey } from "../shared/presets";
import { levelsFor } from "../shared/thinkingLevels";
import { bar, effortSel, input, modelSel, presetSel, store } from "./state";
import { existingTarget, targetHostId, targetPreset } from "./targets";

const modelsByHost = new Map<string, ModelInfo[] | "loading" | "error">();
const LAST_MODEL = "pibar.quick.model";
const LAST_EFFORT = "pibar.quick.effort";
const RECENT_MODELS = "pibar.quick.recentModels";
const LAST_PRESET = "pibar.quick.preset";

// ---------- Presets ----------

export function currentPreset(): ModelPreset | undefined {
  return bar.config?.presets?.find((p) => p.id === presetSel.value);
}

/** Preset dropdown; a chosen preset hides the model and thinking dropdowns */
export function renderPresets() {
  const presets = bar.config?.presets ?? [];
  // existing session: keep its model; otherwise the choice in this bar, else the last one, else the first preset
  const prev = keepSession()
    ? ""
    : bar.touched
      ? presetSel.value
      : (targetPreset() ?? store(LAST_PRESET) ?? presets[0]?.id ?? "");
  const opt = (value: string, label: string) => {
    const o = document.createElement("option");
    o.value = value;
    o.textContent = label;
    return o;
  };
  presetSel.replaceChildren(...presets.map((p) => opt(p.id, p.name)), opt("", t("Custom")));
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

presetSel.addEventListener("change", () => {
  bar.touched = true;
  store(LAST_PRESET, presetSel.value);
  showPresetChoice();
  input.focus();
});

/**
 * An existing session keeps its own model unless something is picked in the bar right now. The last choice of the
 * bar is only the default for new sessions – otherwise it would switch older sessions back to that model.
 */
export function keepSession(): boolean {
  return !bar.touched && existingTarget();
}

export function loadModels() {
  const hostId = targetHostId();
  if (!hostId) return renderModels();
  if (!modelsByHost.has(hostId)) {
    modelsByHost.set(hostId, "loading");
    api
      .listModels(hostId)
      .then((list) => modelsByHost.set(hostId, list))
      .catch(() => modelsByHost.set(hostId, "error"))
      .finally(renderModels);
  }
  renderModels();
}

function renderModels() {
  const hostId = targetHostId();
  const entry = hostId ? modelsByHost.get(hostId) : undefined;
  const prev = keepSession() ? "" : bar.touched ? modelSel.value : store(LAST_MODEL) || "";
  const opt = (value: string, label: string) => {
    const o = document.createElement("option");
    o.value = value;
    o.textContent = label;
    return o;
  };
  // "default" = PiBar's default for new sessions (Settings) if set, otherwise Pi's own
  const ui = bar.config?.ui;
  const defPreset = bar.config?.presets?.find((p) => p.id === ui?.defaultPreset);
  const defName =
    defPreset?.name ?? (ui?.defaultModel ? shortModel(ui.defaultModel.split("/").slice(1).join("/")) : "");
  const opts: HTMLElement[] = [
    opt(
      "",
      existingTarget()
        ? t("Model: as in the session")
        : defName
          ? `${t("Model: default")} (${defName})`
          : t("Model: default"),
    ),
  ];
  if (entry === "loading") opts.push(opt("", t("Loading models …")));
  if (Array.isArray(entry)) {
    const keys = new Set(entry.map((m) => `${m.provider}/${m.id}`));
    const recent = (store(RECENT_MODELS) || "").split("\n").filter((k) => keys.has(k));
    if (recent.length) {
      const g = document.createElement("optgroup");
      g.label = t("Recent");
      recent.forEach((k) => g.append(opt(k, shortModel(k.split("/").slice(1).join("/")))));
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
      g.append(opt(`${m.provider}/${m.id}`, shortModel(m.id)));
    }
  }
  modelSel.replaceChildren(...opts);
  const values = [...modelSel.options].map((o) => o.value);
  modelSel.value = values.includes(prev) ? prev : "";
  renderEffort();
}

export function selectedModel(): ModelInfo | null {
  const v = modelSel.value;
  const entry = modelsByHost.get(targetHostId() ?? "");
  if (!v || !Array.isArray(entry)) return null;
  return entry.find((m) => `${m.provider}/${m.id}` === v) ?? null;
}

/** What a send says about model and thinking: the preset's, or what is picked; null = the session keeps its own */
export function modelFields(): Pick<QuickSubmit, "model" | "thinking" | "preset"> {
  const preset = currentPreset();
  const m = preset ? null : selectedModel();
  return {
    model: preset ? splitModelKey(preset.model) : m ? { provider: m.provider, id: m.id } : null,
    thinking: (preset ? preset.thinking : effortSel.value) || null,
    preset: preset?.id ?? null,
  };
}

function renderEffort() {
  const prev = keepSession() ? "" : bar.touched ? effortSel.value : store(LAST_EFFORT) || "";
  const m = selectedModel();
  const levels = levelsFor(m ? `${m.provider}/${m.id}` : null, { hostId: targetHostId(), thinking: m?.thinking });
  const o0 = document.createElement("option");
  o0.value = "";
  o0.textContent = existingTarget() ? t("Thinking: as in the session") : t("Thinking: default");
  effortSel.replaceChildren(
    o0,
    ...levels.map((l) => {
      const o = document.createElement("option");
      o.value = l;
      o.textContent = `${t("Thinking")}: ${thinkingLabel(l)}`;
      return o;
    }),
  );
  effortSel.value = levels.includes(prev) ? prev : "";
  modelSel.classList.toggle("set", !!modelSel.value);
  effortSel.classList.toggle("set", !!effortSel.value);
}

modelSel.addEventListener("change", () => {
  bar.touched = true;
  store(LAST_MODEL, modelSel.value);
  renderEffort();
  input.focus();
});
effortSel.addEventListener("change", () => {
  bar.touched = true;
  store(LAST_EFFORT, effortSel.value);
  renderEffort();
  input.focus();
});

/** Models of hosts that failed to load are asked for again the next time the bar opens */
export function forgetModelErrors() {
  for (const [k, v] of modelsByHost) if (v === "error") modelsByHost.delete(k);
}
