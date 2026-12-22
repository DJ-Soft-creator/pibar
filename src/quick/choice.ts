// The model choice of the bar that stays: a preset, or a model with its thinking level, picked in the bar once and
// used again at every opening until something else is picked. Pure logic, tested in choice.test.ts; models.ts draws
// it and stores it. The main window reads the same storage for the collected notes (src/main/index.ts).
import { splitModelKey } from "../shared/presets";
import type { SendChoice } from "./send";

/** localStorage key of the choice (JSON) */
export const CHOICE = "pibar.quick.choice";

/** What the three dropdowns stand for; "" = the session (or the default for new ones) decides */
export interface BarChoice {
  preset: string;
  /** "<provider>/<id>" */
  model: string;
  thinking: string;
}

export const NO_CHOICE: BarChoice = { preset: "", model: "", thinking: "" };

/** The stored choice; null = nothing was ever picked, or it cannot be read */
export function readChoice(raw: string | null): BarChoice | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<Record<keyof BarChoice, unknown>> | null;
    if (!v || typeof v !== "object") return null;
    const text = (x: unknown) => (typeof x === "string" ? x : "");
    return { preset: text(v.preset), model: text(v.model), thinking: text(v.thinking) };
  } catch {
    return null;
  }
}

/**
 * What goes along with a message. `known` are the models of the target's host, null while they are not loaded: the
 * choice then goes out as it is, so a quick Enter does not fall back to the old model without a word. A model the
 * host does not have stays out.
 */
export function choiceToSend(
  choice: BarChoice,
  presets: { id: string; model: string; thinking: string }[],
  known: { provider: string; id: string }[] | null,
): SendChoice {
  const preset = presets.find((p) => p.id === choice.preset);
  if (preset) return { model: splitModelKey(preset.model), thinking: preset.thinking || null, preset: preset.id };
  const model = splitModelKey(choice.model);
  const usable = model && (!known || known.some((m) => m.provider === model.provider && m.id === model.id));
  if (model && !usable) return { model: null, thinking: null, preset: null }; // its level belongs to that model
  return { model, thinking: choice.thinking || null, preset: null };
}
