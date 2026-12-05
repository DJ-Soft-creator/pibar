// Tool groups for the "semi" chat view: consecutive tool calls (also across several tool-only answers) form one run.
// Each run shows a small closed head with the number of calls and the newest one; opening it lists the tool cards
// (headlines only, each card opens on its own). In the other views the group is invisible (CSS: display: contents),
// so the cards look as before. DOM-based, used by src/main/sessionTab.ts and the webapp (chatRender.ts).

import { t } from "./i18n";

export interface ToolGroupSelectors {
  /** An element of visible answer text (ends a run), e.g. ".part.text" */
  text: string;
  /** One tool part inside a group (counted), e.g. ".part.tool" */
  tool: string;
  /** Name and short preview of a tool part, e.g. ".label" and ".preview" */
  name: string;
  preview: string;
  /** Status of a running tool, e.g. ".status.run" */
  running: string;
}

/** Head group of each continuation group, and all groups of a run (by head) */
const headOf = new WeakMap<Element, HTMLElement>();
const members = new WeakMap<Element, Set<HTMLElement>>();
const selOf = new WeakMap<Element, ToolGroupSelectors>();

function groupsOf(head: HTMLElement): HTMLElement[] {
  return [...(members.get(head) ?? [])].filter((g) => g.isConnected || g === head);
}

/** Does `el` (or anything after `after` inside it) contain answer text? */
function textAfter(msg: Element, after: Element | null, sel: ToolGroupSelectors): boolean {
  const all = [...msg.querySelectorAll(sel.text)];
  if (!after) return all.length > 0;
  return all.some((n) => after.compareDocumentPosition(n) & Node.DOCUMENT_POSITION_FOLLOWING);
}

function lastGroup(msg: Element): HTMLElement | null {
  const list = msg.querySelectorAll<HTMLElement>(":scope > .tool-group");
  return list[list.length - 1] ?? null;
}

/** The group a new tool in `msg` continues, if no answer text came since */
function runBefore(msg: Element, sel: ToolGroupSelectors): HTMLElement | null {
  const own = lastGroup(msg);
  if (own) return textAfter(msg, own, sel) ? null : own;
  if (textAfter(msg, null, sel)) return null;
  const prev = msg.previousElementSibling;
  if (!prev?.matches(".msg.assistant")) return null;
  const g = lastGroup(prev);
  if (!g || textAfter(prev, g, sel) || prev.querySelector(".error")) return null;
  return g;
}

function makeHead(group: HTMLElement): HTMLElement {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "tg-head";
  btn.innerHTML = '<span class="tg-chev">▸</span><span class="tg-count"></span><span class="tg-latest"></span>';
  btn.addEventListener("click", () => {
    const open = !group.classList.contains("open");
    for (const g of groupsOf(group)) g.classList.toggle("open", open);
  });
  return btn;
}

/** Put a tool part into the group of its run (a new group at the end of `msg` if needed) */
export function placeTool(msg: HTMLElement, part: HTMLElement, sel: ToolGroupSelectors) {
  // a part moved again (the webapp rebuilds a finished answer) keeps its run open
  const wasOpen = !!part.closest(".tool-group.open");
  let group = msg.lastElementChild?.classList.contains("tool-group") ? (msg.lastElementChild as HTMLElement) : null;
  if (!group) {
    const before = runBefore(msg, sel);
    group = document.createElement("div");
    group.className = "tool-group";
    const body = document.createElement("div");
    body.className = "tg-body";
    const head = before ? (headOf.get(before) ?? before) : group;
    if (before) {
      group.classList.add("cont");
      headOf.set(group, head);
      if (head.classList.contains("open")) group.classList.add("open");
    } else {
      group.append(makeHead(group));
      if (wasOpen) group.classList.add("open");
      members.set(group, new Set());
      selOf.set(group, sel);
    }
    members.get(head)?.add(group);
    group.append(body);
    msg.append(group);
  }
  group.querySelector(":scope > .tg-body")?.append(part);
  refreshToolGroup(part);
}

/** Update the head of the run `part` belongs to (count, newest call, running) – after its arguments or status changed */
export function refreshToolGroup(part: Element) {
  const group = part.closest(".tool-group");
  if (!group) return;
  const head = headOf.get(group) ?? (group as HTMLElement);
  const sel = selOf.get(head);
  if (!sel) return;
  const tools = groupsOf(head).flatMap((g) => [...g.querySelectorAll(`:scope > .tg-body > ${sel.tool}`)]);
  const last = tools[tools.length - 1];
  const count = head.querySelector(".tg-count");
  const latest = head.querySelector(".tg-latest");
  if (count) count.textContent = tools.length === 1 ? t("1 tool") : t("{n} tools", { n: tools.length });
  if (latest && last) {
    const name = last.querySelector(sel.name)?.textContent?.trim() ?? "";
    const prev = last.querySelector(sel.preview)?.textContent?.trim() ?? "";
    latest.textContent = prev ? `${name} · ${prev}` : name;
  }
  head.classList.toggle("running", !!last?.querySelector(sel.running));
}
