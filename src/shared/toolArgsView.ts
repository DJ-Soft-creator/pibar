// Tool calls readable: the arguments of a tool call as labelled code blocks instead of one JSON string (bash commands,
// the old/new text of an edit, the content of a write, highlighted by the file's language) and short values as
// "key: value" lines; a read result is highlighted by the file's language. Used by sessionTab.ts and the webapp's
// chatRender.ts; the pure part (toolArgParts, langForPath) is tested in toolArgsView.test.ts.
import hljs from "highlight.js/lib/common";
import { h } from "./dom";
import { followAfterScroll } from "./followEnd";
import type { ToolArgs } from "./piProtocol";

/** One piece of a tool call's input: a short value line or a code block */
export type ToolArgPart =
  | { kind: "meta"; key: string; value: string }
  | { kind: "code"; label: string; code: string; lang: string; tone?: "del" | "add" };

/** Above this size a block is shown without highlighting (keeps the chat responsive) */
const HIGHLIGHT_MAX = 60_000;

/** Fields whose text is code or a file's content */
const CODE_KEYS = new Set(["command", "content", "code", "script", "text", "patch", "diff"]);
const OLD_KEYS = ["oldText", "old_text", "old_string", "oldString"];
const NEW_KEYS = ["newText", "new_text", "new_string", "newString"];

const EXT_LANG: Record<string, string> = {
  sh: "bash",
  zsh: "bash",
  command: "bash",
  mjs: "javascript",
  cjs: "javascript",
  jsx: "javascript",
  tsx: "typescript",
  mts: "typescript",
  yml: "yaml",
  toml: "ini",
  conf: "ini",
  env: "bash",
  htm: "xml",
  html: "xml",
  svg: "xml",
  vue: "xml",
  svelte: "xml",
  jsonl: "json",
  rs: "rust",
  kt: "kotlin",
  md: "markdown",
};

/** highlight.js language of a file path ("" when unknown) */
export function langForPath(path: unknown): string {
  if (typeof path !== "string") return "";
  const base = path.split(/[\\/]/).pop() ?? "";
  if (/^dockerfile$/i.test(base)) return "dockerfile";
  if (/^makefile$/i.test(base)) return "makefile";
  const m = /\.([a-z0-9]+)$/i.exec(base);
  if (!m) return "";
  const ext = m[1].toLowerCase();
  const lang = EXT_LANG[ext] ?? ext;
  return hljs.getLanguage(lang) ? lang : "";
}

function str(v: unknown): string | undefined {
  return typeof v === "string" ? v : undefined;
}

function pick(o: Record<string, unknown>, keys: string[]): string | undefined {
  for (const k of keys) if (typeof o[k] === "string") return o[k] as string;
  return undefined;
}

/** The fields of an edit that `pick` does not show as old or new text; undefined = none */
function otherFields(e: Record<string, unknown>): Record<string, unknown> | undefined {
  const shown = [OLD_KEYS, NEW_KEYS].map((keys) => keys.find((k) => typeof e[k] === "string"));
  const rest = Object.entries(e).filter(([k]) => !shown.includes(k));
  return rest.length || !Object.keys(e).length ? Object.fromEntries(rest) : undefined;
}

/** The input of a tool call as parts: short values first, then the code blocks */
export function toolArgParts(name: string, args: ToolArgs | undefined): ToolArgPart[] {
  if (!args || typeof args !== "object") return [];
  const a = args as Record<string, unknown>;
  const path = str(a.path) ?? str(a.file_path);
  const fileLang = langForPath(path);
  const meta: ToolArgPart[] = [];
  const code: ToolArgPart[] = [];
  const used = new Set<string>();

  // edits: a list of {oldText, newText} or one pair at the top level
  const addPair = (e: Record<string, unknown>, n: string) => {
    const oldT = pick(e, OLD_KEYS);
    const newT = pick(e, NEW_KEYS);
    if (oldT !== undefined) code.push({ kind: "code", label: `−${n}`, code: oldT, lang: fileLang, tone: "del" });
    if (newT !== undefined) code.push({ kind: "code", label: `+${n}`, code: newT, lang: fileLang, tone: "add" });
  };
  if (Array.isArray(a.edits) && a.edits.length) {
    used.add("edits");
    a.edits.forEach((e: unknown, i, all) => {
      const n = all.length > 1 ? ` ${i + 1}` : "";
      const isObject = !!e && typeof e === "object" && !Array.isArray(e);
      if (isObject) addPair(e as Record<string, unknown>, n);
      // whatever is not the old or new text stays visible as JSON (other field names, replaceAll, a plain string)
      const rest = isObject ? otherFields(e as Record<string, unknown>) : e;
      if (rest !== undefined)
        code.push({ kind: "code", label: `edits${n}`, code: JSON.stringify(rest, null, 2), lang: "json" });
    });
  }
  if (pick(a, OLD_KEYS) !== undefined || pick(a, NEW_KEYS) !== undefined) {
    addPair(a, "");
    const rest = otherFields(a) ?? {};
    for (const k of Object.keys(a)) if (!(k in rest)) used.add(k);
  }

  for (const [key, v] of Object.entries(a)) {
    if (used.has(key) || v === undefined || v === null) continue;
    if (typeof v === "string") {
      if (key === "command" || (name === "bash" && CODE_KEYS.has(key)))
        code.push({ kind: "code", label: key, code: v, lang: "bash" });
      else if (CODE_KEYS.has(key) || v.includes("\n") || v.length > 160)
        code.push({ kind: "code", label: key, code: v, lang: CODE_KEYS.has(key) ? fileLang : "" });
      else meta.push({ kind: "meta", key, value: v });
    } else if (typeof v === "number" || typeof v === "boolean") {
      meta.push({ kind: "meta", key, value: String(v) });
    } else {
      code.push({ kind: "code", label: key, code: JSON.stringify(v, null, 2), lang: "json" });
    }
  }
  return [...meta, ...code];
}

/** A code block, highlighted when the language is known */
export function codeBlock(text: string, lang: string, cls = ""): HTMLElement {
  const code = h("code", { class: "hljs" });
  if (lang && text.length <= HIGHLIGHT_MAX && hljs.getLanguage(lang)) {
    try {
      code.innerHTML = hljs.highlight(text, { language: lang, ignoreIllegals: true }).value;
    } catch {
      code.textContent = text;
    }
  } else code.textContent = text;
  return h("pre", { class: `tool-code ${cls}`.trim() }, code);
}

/** Fill a tool card's input box with the formatted arguments */
export function renderToolArgs(target: HTMLElement, name: string, args: ToolArgs | undefined) {
  const parts = toolArgParts(name, args);
  if (!parts.length) {
    target.replaceChildren(codeBlock(JSON.stringify(args ?? {}, null, 2), "json"));
    return;
  }
  const metas = parts.filter((p) => p.kind === "meta");
  const nodes: HTMLElement[] = [];
  if (metas.length)
    nodes.push(
      h(
        "div",
        { class: "tool-meta" },
        ...metas.map((m) =>
          h("div", {}, h("span", { class: "k" }, `${m.key}:`), " ", h("span", { class: "v" }, m.value)),
        ),
      ),
    );
  for (const p of parts) {
    if (p.kind !== "code") continue;
    nodes.push(
      h(
        "div",
        { class: `tool-block ${p.tone ?? ""}`.trim() },
        h("span", { class: "tool-label" }, p.label),
        codeBlock(p.code, p.lang),
      ),
    );
  }
  target.replaceChildren(...nodes);
}

/** Boxes of running tool calls: their text node, and whether the user scrolled to the end and wants to stay there */
const liveBoxes = new WeakMap<HTMLElement, { pre: HTMLElement; text: Text; follow: boolean }>();

/**
 * Text that still grows (arguments streaming in, output of a running command). The box stays the same element and only
 * its text changes: a new box per update would jump to its start and cut off the scroll gesture on it.
 */
export function renderLiveText(target: HTMLElement, raw: string) {
  let box = liveBoxes.get(target);
  if (!box || box.pre.parentElement !== target) {
    const text = document.createTextNode("");
    const pre = h("pre", { class: "tool-code" }, text);
    const made = { pre, text, follow: false };
    let last = 0;
    pre.addEventListener("wheel", (e) => e.deltaY < 0 && (made.follow = false), { passive: true });
    pre.addEventListener("scroll", () => {
      const top = pre.scrollTop;
      made.follow = followAfterScroll(made.follow, { top, last, gap: pre.scrollHeight - top - pre.clientHeight });
      last = top;
    });
    target.replaceChildren(pre);
    liveBoxes.set(target, made);
    box = made;
  }
  const { pre, text } = box;
  if (raw.startsWith(text.data)) text.appendData(raw.slice(text.length));
  else text.data = raw;
  if (box.follow) pre.scrollTop = pre.scrollHeight;
}

/** Language of a tool's result: a read is shown in the file's language, everything else plain */
export function resultLang(name: string, args: ToolArgs | undefined): string {
  if (name !== "read" || !args || typeof args !== "object") return "";
  const a = args as Record<string, unknown>;
  return langForPath(a.path ?? a.file_path);
}
