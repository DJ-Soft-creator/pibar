// Copying a session (desktop src/main/sessionCopy.ts, webapp sessionsCopy.ts): which settings of the original the copy
// takes along and which model it starts with. Pure, tested in sessionCopy.test.ts.
import type { ModelPreset, SessionMeta } from "./api";
import { shortModel, thinkingLabel } from "./format";
import { resolveChoice } from "./presets";

/** Model choice "like the original": the copy keeps the original's preset, model and thinking level */
export const SAME_MODEL = "=";

/**
 * The configuration of a session that goes along with a copy: colour, group, context mode, tools, background, view,
 * temperature, plan and journal mode, subagents at once, the agent of a subagent session and the subproject. Not
 * copied: name, pin, unread, runs, place in the list and the link to a parent session – the copy is a session of its
 * own.
 */
export const COPIED_SETTINGS = [
  "color",
  "group",
  "contextMode",
  "contextStripped",
  "contextKeepAll",
  "tools",
  "background",
  "chatMode",
  "temperature",
  "planMode",
  "journal",
  "parallel",
  "agentName",
  "agentPrompt",
  "subproject",
] as const satisfies readonly (keyof SessionMeta)[];

export interface CopyChoice {
  /** Name of the copy; empty = none of its own */
  name: string;
  /** Take the original's configuration along (`keys`) */
  settings: boolean;
  /** SAME_MODEL or the id of a model preset */
  model: string;
  /** Group of the copy ("" = none); undefined = the original's when its settings go along */
  group?: string;
}

/** Metadata of the copy, from the original's metadata and the choice of the copy dialog */
export function copiedMeta<M extends SessionMeta>(
  source: M,
  c: CopyChoice,
  keys: readonly (keyof M)[] = COPIED_SETTINGS,
): Partial<M> {
  const m: Partial<M> = {};
  if (c.settings) for (const k of keys) if (source[k] !== undefined) m[k] = source[k];
  if (c.group !== undefined) {
    if (c.group) m.group = c.group;
    else delete m.group;
  }
  if (c.model === SAME_MODEL) {
    if (source.preset) m.preset = source.preset;
    if (source.model) m.model = source.model;
    if (source.thinking) m.thinking = source.thinking;
  } else if (c.model) m.preset = c.model;
  const name = c.name.trim();
  if (name) m.name = name;
  return m;
}

/**
 * Short text for the model of the original (the "like the original" option): its preset, else model and thinking
 * level; "" = nothing chosen, Pi takes the model from the session file
 */
export function modelOfMeta(presets: ModelPreset[], m: Pick<SessionMeta, "preset" | "model" | "thinking">): string {
  const { preset, model, thinking } = resolveChoice(presets, m);
  if (preset) return preset.name;
  return [model ? shortModel(model.id) : "", thinking ? thinkingLabel(thinking) : ""].filter(Boolean).join(" · ");
}
