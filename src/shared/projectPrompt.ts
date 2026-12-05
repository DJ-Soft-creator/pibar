// Pi's system prompt in a project's sessions, pure logic: Pi's default with the project specification appended, an
// own system prompt of the project instead of Pi's default, or none – then the specification alone is the system
// prompt. A subproject (src/shared/subprojects.ts resolveProject) brings the specifications of its chain.
// src/main/sessionTab.ts turns the plan into a prompt file on the host and Pi's flag; tested in projectPrompt.test.ts.

import type { Project } from "./api";
import type { Msg } from "./i18n";
import type { SpecPart } from "./subprojects";

/** Which system prompt Pi starts with: its own default, the project's own one or none */
export type SystemPromptMode = "default" | "custom" | "none";

/** Prompt file of a session: its parts and whether it replaces Pi's default */
export interface PromptPlan {
  /** Before the agent prompt of a subagent session: the project's own system prompt (mode "custom") */
  lead: string;
  /** After the agent prompt: the project specification */
  content: string;
  /** true = `--system-prompt` (replaces Pi's default), false = `--append-system-prompt` */
  replace: boolean;
}

/** Choices of the project dialogs (desktop and webapp): saved value and label */
export const SYSTEM_PROMPTS: ["" | "custom" | "none", Msg][] = [
  ["", "Pi's default"],
  ["custom", "Own system prompt"],
  ["none", "None – only the project specification"],
];

/** Label key of the system prompt a project chose (for its menu); Pi's default without a choice */
export function systemPromptLabel(p: Pick<Project, "systemPrompt">): Msg {
  return (
    SYSTEM_PROMPTS.find(([k]) => k === (isSystemPromptChoice(p.systemPrompt) ? p.systemPrompt : ""))?.[1] ??
    "Pi's default"
  );
}

/** Mode of a project; "custom" without text falls back to Pi's default */
export function systemPromptMode(p?: Pick<Project, "systemPrompt" | "customPrompt">): SystemPromptMode {
  if (p?.systemPrompt === "none") return "none";
  if (p?.systemPrompt === "custom" && p.customPrompt?.trim()) return "custom";
  return "default";
}

/** Is the saved value one of the modes that replace Pi's default? */
export function isSystemPromptChoice(v: unknown): v is "custom" | "none" {
  return v === "custom" || v === "none";
}

/** The project specification as a section of the system prompt; empty without one */
export function specSection(p: Pick<Project, "name" | "spec">): string {
  const spec = p.spec?.trim();
  return spec ? `# Project specification: ${p.name}\n\n${spec}\n` : "";
}

/** What promptPlan needs: a project, or a resolved subproject with the specifications of its chain */
export type PromptSource = Pick<Project, "name" | "spec" | "systemPrompt" | "customPrompt"> & { specs?: SpecPart[] };

/**
 * Prompt file of a session in project `p`; null = nothing from the project (Pi's default, plus the agent prompt of a
 * subagent session if any). With "none" the text is never empty: Pi would fall back to its default.
 */
export function promptPlan(p: PromptSource | undefined): PromptPlan | null {
  if (!p) return null;
  const content = p.specs ? p.specs.map((x) => specSection(x)).join("\n") : specSection(p);
  switch (systemPromptMode(p)) {
    case "custom":
      return { lead: `${(p.customPrompt ?? "").trim()}\n`, content, replace: true };
    case "none":
      return { lead: "", content: content || `# Project: ${p.name}\n`, replace: true };
    default:
      return content ? { lead: "", content, replace: false } : null;
  }
}
