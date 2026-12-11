// Preset, model and thinking level of the quick bar: the three dropdowns in the bar's footer, their defaults
// (the last choice of the bar, the session's own model) and the host whose models are listed. Extracted from
// index.ts without changing behaviour; the target the choice belongs to comes from targets.ts.
import { api, ModelInfo, ModelPreset } from "../shared/api";
import { shortModel, thinkingLabel } from "../shared/format";
import { levelsFor } from "../shared/thinkingLevels";
import { t } from "../shared/i18n";
import { effortSel, modelSel, presetSel, store, targetSel } from "./dom";
import { barTargetHostId, barTargetMode, isBarPick, K, modelsByHost, S } from "./state";

/** The preset the bar's dropdown shows */
export function currentPreset(): ModelPreset | undefined {
  return S.config?.presets?.find((p) => p.id === presetSel.value);
}

const opt = (value: string, label: string) => {
  const o = document.createElement("option");
  o.value = value;
  o.textContent = label;
  return o;
};

/** Preset dropdown; a chosen preset hides the model and thinking dropdowns */
export function renderPresets() {
  const presets = S.config?.presets ?? [];
  // existing session: keep its model; otherwise the choice in this bar, else the last one, else the first preset
  const prev = keepSession() ? "" : S.touched ? presetSel.value : (store(K.preset) ?? presets[0]?.id ?? "");
  presetSel.replaceChildren(...presets.map((p) => opt(p.id, p.name)), opt("", t("Custom")));
  presetSel.value = presets.some((p) => p.id === prev) ? prev : "";
  presetSel.hidden = !presets.length;
  showPresetChoice();
}

export function showPresetChoice() {
  const p = currentPreset();
  presetSel.classList.toggle("set", !!p);
  modelSel.hidden = !!p;
  effortSel.hidden = !!p;
}

/** The message goes to a session that already exists (current, saved, or the bar's "last" target) */
export function existingTarget(): boolean {
  // the bar's day and new targets may create the session, so they are no existing session here
  if (isBarPick()) return barTargetMode() === "last";
  const v = targetSel.value;
  return v === "active" || v.startsWith("sess|");
}

/**
 * An existing session keeps its own model unless something is picked in the bar right now. The last choice of the
 * bar is only the default for new sessions – otherwise it would switch older sessions back to that model. The
 * bar's own target works the same way: its preset applies to the sessions it creates (spec 2.3), so nothing is
 * sent unless the user picked a model in the bar.
 */
export function keepSession(): boolean {
  return !S.touched && (existingTarget() || isBarPick());
}

export function targetHostId(): string | undefined {
  if (isBarPick()) return barTargetHostId();
  const v = targetSel.value;
  if (v === "active") return S.active?.hostId;
  return v.split("|")[1];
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

export function renderModels() {
  const hostId = targetHostId();
  const entry = hostId ? modelsByHost.get(hostId) : undefined;
  const prev = keepSession() ? "" : S.touched ? modelSel.value : store(K.model) || "";
  // "default" = PiBar's default for new sessions (Settings) if set, otherwise Pi's own
  const ui = S.config?.ui;
  const defPreset = S.config?.presets?.find((p) => p.id === ui?.defaultPreset);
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
    const recent = (store(K.recent) || "").split("\n").filter((k) => keys.has(k));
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

export function renderEffort() {
  const prev = keepSession() ? "" : S.touched ? effortSel.value : store(K.effort) || "";
  const m = selectedModel();
  const levels = levelsFor(m ? `${m.provider}/${m.id}` : null, {
    hostId: targetHostId(),
    thinking: m?.thinking,
  });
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

/** Models of a host again after an error (the bar opening clears failed loads) */
export function resetModelErrors() {
  for (const [k, v] of modelsByHost) if (v === "error") modelsByHost.delete(k);
}
