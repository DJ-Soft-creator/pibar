// Subagents in the left column, indented under their session (collapsible): runs of Pi's subagent extension
// (tool events, shared/subagents.ts), runs of PiBar's subsession extension (sessions of their own, linked by the
// header `pibarParent`) and child sessions PiBar starts itself with an agent definition ("New subagent …" in the
// session menu, agents read by src-tauri/src/agents.rs).
import { roleModel, thinkingLabel } from "../shared/format";
import { api, type AgentInfo } from "../shared/api";
import { h, errMsg, openModal, toast } from "../shared/dom";
import { t } from "../shared/i18n";
import { subagentLimit } from "../shared/llmLimits";
import {
  subagentWorking,
  resolveAgentModel,
  resolveAgentThinking,
  subagentWaits,
  type SubagentCall,
  type SubagentRun,
} from "../shared/subagents";
import { levelsFor } from "../shared/thinkingLevels";
import { isWorking } from "./activity";
import { metaOf, refKey, setMeta } from "./sessionGroups";
import { activate, adoptSessionFile, openSession, tabCallbacks, type ListRow } from "./sessions";
import { SessionTab, type TabCallbacks } from "./sessionTab";
import { state } from "./state";

/** Status glyph of one run: spinner while it goes, ✓ done, ✗ failed or aborted */
function statusMark(r: SubagentRun): HTMLElement {
  const ok = r.status === "completed";
  const bad = r.status === "failed" || r.status === "aborted";
  if (!ok && !bad) return h("span", { class: "sa-status run" }, h("span", { class: "sess-state busy" }));
  return h("span", { class: `sa-status ${ok ? "ok" : "err"}` }, ok ? "✓" : "✗");
}

/**
 * One run of a subagent tool as a small row. A run of the subsession extension has a session of its own: a click
 * opens it (until the list knows the file; then it is a session row). Other runs: a click shows the tool card.
 */
function runRow(tab: SessionTab, toolCallId: string, r: SubagentRun): HTMLElement {
  const task = r.task.replace(/\s+/g, " ").trim();
  const going = r.status === "pending" || r.status === "running";
  return h(
    "div",
    {
      class: "subagent-row",
      role: "button",
      tabindex: 0,
      title: `${r.agent}${r.step ? ` · ${t("step")} ${r.step}` : ""}\n${task}`,
      onclick: () => {
        if (r.sessionFile) {
          const open = state.tabs.get(`${tab.hostId}|${r.sessionFile}`);
          if (open) activate(open);
          else void openSession(tab.hostId, r.sessionFile, tab.cwd, r.task).catch((e) => toast(errMsg(e), "err"));
          return;
        }
        activate(tab);
        tab.scrollToTool(toolCallId);
      },
    },
    statusMark(r),
    h("span", { class: "sa-agent" }, r.agent),
    r.step ? h("span", { class: "sa-step" }, `#${r.step}`) : null,
    h("span", { class: "sa-task" }, task),
    going ? stopButton(tab, t("Stop this run (aborts the session's current turn)")) : null,
  );
}

/** Small ■ that stops a running subagent: a background run is stopped, a live one aborted */
function stopButton(tab: SessionTab, title: string): HTMLElement {
  return h(
    "button",
    {
      class: "icon-btn sa-stop",
      title,
      onclick: (e: MouseEvent) => {
        e.stopPropagation();
        if (tab.bg) void tab.stopBackground();
        else tab.abort().catch((err) => toast(errMsg(err), "err"));
      },
    },
    "■",
  );
}

/**
 * The children of a session row: its subagent sessions (meta.parentKey) and the runs of the subagent extension,
 * under a small heading that folds them away (saved in the session meta). null when there is nothing to show.
 * `renderItem` renders a child session row (sessionItem in sessions.ts, passed in to keep the modules apart).
 */
export function sessionKids(
  row: ListRow,
  rows: ListRow[],
  renderItem: (r: ListRow) => HTMLElement,
): HTMLElement | null {
  const key = refKey(row.ref);
  const kids = rows.filter((r) => (r.parentKey ?? metaOf(refKey(r.ref)).parentKey) === key);
  const listed = new Set(kids.map((k) => k.ref.path));
  // runs of the subsession extension whose session is already a row are not shown twice; their state marks the row
  const going = new Set<string>();
  const calls: [string, SubagentCall][] = [];
  for (const [id, c] of row.ref.tab?.subagentCalls ?? []) {
    for (const r of c.runs)
      if (r.sessionFile && (r.status === "pending" || r.status === "running")) going.add(r.sessionFile);
    const runs = c.runs.filter((r) => !r.sessionFile || !listed.has(r.sessionFile));
    if (runs.length) calls.push([id, { ...c, runs }]);
  }
  // The live row already opens the child. The normal onSettled refresh discovers its file;
  // never poll the host's entire session list from the render path.
  const parent = row.ref.tab;
  if (parent && !parent.sessionPath && going.size && !adopting.has(parent)) {
    adopting.add(parent);
    window.setTimeout(() => void adoptSessionFile(parent), 800);
  }
  if (!kids.length && !calls.length) return null;
  const closed = !!metaOf(key).kidsCollapsed;
  const kidWorking = (k: ListRow) => !!k.running || isWorking(k.ref.tab ?? undefined) || going.has(k.ref.path);
  const working = calls.some(([, c]) => subagentWorking(c)) || kids.some(kidWorking);
  const count = kids.length + calls.reduce((n, [, c]) => n + c.runs.length, 0);
  const head = h(
    "button",
    {
      type: "button",
      class: "sess-kids-head",
      title: closed ? t("Expand") : t("Collapse"),
      "aria-expanded": closed ? "false" : "true",
      onclick: (e: MouseEvent) => {
        e.stopPropagation();
        setMeta(key, { kidsCollapsed: !closed });
      },
    },
    h("span", { class: "chev" }, closed ? "▸" : "▾"),
    t("Subagents"),
    working ? h("span", { class: "sess-state busy sa-spin", title: t("Pi is working …") }) : null,
    h("span", { class: "count" }, String(count)),
  );
  return h(
    "div",
    { class: "sess-kids" },
    head,
    ...(closed
      ? []
      : [
          ...kids.map((k) =>
            h(
              "div",
              { class: "sess-kid" },
              renderItem(going.has(k.ref.path) ? { ...k, running: true } : k),
              k.ref.tab && isWorking(k.ref.tab)
                ? stopButton(k.ref.tab, t("Stop this subagent"))
                : going.has(k.ref.path) && row.ref.tab
                  ? stopButton(row.ref.tab, t("Stop this run (aborts the session's current turn)"))
                  : null,
            ),
          ),
          ...calls.flatMap(([id, c]) => c.runs.map((r) => runRow(row.ref.tab!, id, r))),
        ]),
  );
}

/**
 * Install the subsession extension on the session's host and restart the session so Pi loads it. It adds the tool
 * "subsession" next to Pi's own "subagent": every run becomes a session of its own under this one.
 */
export async function installSubsession(tab: SessionTab): Promise<void> {
  if (isWorking(tab)) return toast(t("Wait until Pi is done – the session restarts for the extension."), "err");
  try {
    await api.subsessionInstall(tab.hostId);
    toast(t("Subsession extension installed – restarting the session."));
    await tab.restart();
  } catch (e) {
    toast(`${t("Subsessions")}: ${errMsg(e)}`, "err");
  }
}

const adopting = new WeakSet<SessionTab>();

// ---------- Concurrency: one after another (default) or several at the same time ----------
// Small hardware often cannot run several jobs at once, so by default a new subagent waits until the running one of
// its session is done. How many may run at once is chosen per session (SessionMeta.parallel, "Subagents at once" in
// the session menu); without a choice the setting "Subagents" (settings.ts, ui.subagentMode) decides. Only PiBar's
// own child sessions are gated here; the runs of Pi's subagent extension happen inside Pi's process.
/** Running subagent tabs (they hold a slot until their first task settles) → the session that started them */
const active = new Map<SessionTab, SessionTab>();
const waiting: Array<{ parent: SessionTab; run: () => void }> = [];

/** Subagents of one session that hold a slot now */
function activeOf(parent: SessionTab): number {
  let n = 0;
  for (const p of active.values()) if (p === parent) n++;
  return n;
}

/** How many subagents of this session may run at once */
export function parallelOf(parent: SessionTab): number {
  return subagentLimit(metaOf(parent.key).parallel, state.config.ui.subagentMode, state.config.ui.subagentLimit);
}

/** Forget subagent tabs that are gone */
function prune(): void {
  for (const tab of [...active.keys()]) if (!tab.alive) active.delete(tab);
}

/** Start queued subagents as slots free up, in the order they were asked for */
function pump(): void {
  prune();
  for (const q of [...waiting]) {
    if (subagentWaits(parallelOf(q.parent), activeOf(q.parent))) continue;
    waiting.splice(waiting.indexOf(q), 1);
    q.run(); // takes its slot at once (openAgentSession), so the next one in the loop sees it
  }
}

/** A subagent tab was closed (no settle event comes then): free its slot so the queue moves on. */
export function subagentClosed(tab: SessionTab): void {
  if (active.delete(tab)) pump();
}

/** Start a subagent now, or queue it when its session already runs as many as it may at once. */
export function requestSubagent(
  parent: SessionTab,
  agent: AgentInfo,
  task: string,
  modelChoice = "",
  thinkingChoice = "",
): void {
  prune();
  const run = () => {
    openAgentSession(parent, agent, task, modelChoice, thinkingChoice).catch((e) => toast(errMsg(e), "err"));
  };
  if (!subagentWaits(parallelOf(parent), activeOf(parent))) {
    run();
  } else {
    waiting.push({ parent, run });
    toast(t("Subagent queued – it starts when the running one is done."));
  }
}

/**
 * Start a subagent as a session of its own: the agent's tools and system prompt, indented under its parent.
 * The model is the dialog's choice (`modelChoice`): "session" = the parent's, "agent"/"" = the agent's with the
 * parent's as fallback, otherwise "provider/id" – never Pi's default (resolveAgentModel in shared/subagents.ts).
 * The thinking level likewise (`thinkingChoice`, resolveAgentThinking).
 * The tab takes a concurrency slot (active) until its first task settles; requestSubagent queues it beforehand.
 */
export async function openAgentSession(
  parent: SessionTab,
  agent: AgentInfo,
  task: string,
  modelChoice = "",
  thinkingChoice = "",
): Promise<void> {
  const cb: TabCallbacks = {
    ...tabCallbacks,
    onSettled: (x) => {
      tabCallbacks.onSettled(x);
      if (active.delete(x)) pump();
    },
  };
  const tab = new SessionTab(parent.hostId, parent.cwd, null, agent.name, cb);
  active.set(tab, parent);
  try {
    const prompt = await api.agentPromptFile(parent.hostId, agent.path);
    tab.toolset = agent.tools ?? null;
    tab.agentPromptFile = prompt;
    // the link to the parent and the agent belong to the session from the start; rekey carries them to its file key;
    // cwd + createdAt make it a persistent placeholder, so it survives a restart before its first message
    setMeta(tab.key, {
      name: agent.name,
      parentKey: parent.key,
      contextMode: parent.contextMode || parent.startContextMode() || undefined,
      contextKeepAll: parent.contextMode === "public" && !parent.contextStripped.length,
      contextStripped: parent.contextMode ? [...parent.contextStripped] : undefined,
      agentName: agent.name,
      agentPrompt: prompt,
      tools: agent.tools ?? undefined,
      cwd: parent.cwd,
      createdAt: Date.now(),
    });
    activate(tab);
    await tab.start();
    // the parent's live model, or the one saved with it when its process does not know it yet
    const saved = metaOf(parent.key).model ?? "";
    const si = saved.indexOf("/");
    const parentModel = parent.model ?? (si > 0 ? { provider: saved.slice(0, si), id: saved.slice(si + 1) } : null);
    const m = resolveAgentModel(modelChoice, agent.model, parentModel, tab.models);
    if (m && (tab.model?.provider !== m.provider || tab.model?.id !== m.id))
      await tab.setModel(m.provider, m.id).catch((e) => toast(`${t("Model")}: ${errMsg(e)}`, "err"));
    const level = resolveAgentThinking(thinkingChoice, agent.thinking, parent.thinkingLevel);
    if (level && tab.thinkingLevel !== level)
      await tab.setThinking(level).catch((e) => toast(`${t("Thinking")}: ${errMsg(e)}`, "err"));
    if (parent.contextMode === "public" && (!tab.contextAvailable() || tab.contextMode !== "public"))
      throw new Error(t("Public context not confirmed"));
    await tab.send(task);
  } catch (e) {
    if (active.delete(tab)) pump();
    throw e;
  }
}

/** "New subagent …" of the session menu: pick an agent of the host and give it a task */
export function subagentDialog(parent: SessionTab): void {
  api
    .listAgents(parent.hostId, parent.cwd)
    .then((agents) => {
      if (!agents.length) {
        toast(t("No agents found. Put Markdown definitions in ~/.pi/agent/agents on the host."), "err");
        return;
      }
      const sel = h(
        "select",
        {},
        ...agents.map((a) => h("option", { value: a.name }, `${a.name} (${a.source}) – ${a.description}`)),
      ) as HTMLSelectElement;
      const task = h("textarea", { rows: 4, placeholder: t("Task for the agent …") }) as HTMLTextAreaElement;
      // model of the child session: the agent's, the parent's or one of the host's models (never Pi's default)
      const modelSel = h("select", {}) as HTMLSelectElement;
      const fillModels = () => {
        const a = agents.find((x) => x.name === sel.value);
        const prev = modelSel.value;
        const opts: HTMLElement[] = [];
        if (a?.model) opts.push(h("option", { value: "agent" }, `${t("Model of the agent")}: ${a.model}`));
        opts.push(h("option", { value: "session" }, t("Same model as this session")));
        const groups = new Map<string, HTMLElement>();
        for (const m of parent.models) {
          let g = groups.get(m.provider);
          if (!g) {
            g = h("optgroup", { label: m.provider });
            groups.set(m.provider, g);
            opts.push(g);
          }
          g.append(h("option", { value: `${m.provider}/${m.id}` }, roleModel(m.id, m.name || m.id)));
        }
        opts.push(h("option", { disabled: true }, t("QS (unassigned)")));
        modelSel.replaceChildren(...opts);
        const keep = prev && [...modelSel.options].some((o) => o.value === prev);
        modelSel.value = keep ? prev : a?.model ? "agent" : "session";
        fillThinking();
      };
      // thinking level: the agent's, the parent's, the model's default or one the chosen model supports
      const thinkSel = h("select", {}) as HTMLSelectElement;
      const fillThinking = () => {
        const a = agents.find((x) => x.name === sel.value);
        const prev = thinkSel.value;
        const m = resolveAgentModel(modelSel.value, a?.model ?? "", parent.model, parent.models);
        const levels = levelsFor(m ? `${m.provider}/${m.id}` : null, { hostId: parent.hostId });
        const opts: HTMLElement[] = [];
        if (a?.thinking)
          opts.push(h("option", { value: "agent" }, `${t("Thinking of the agent")}: ${thinkingLabel(a.thinking)}`));
        if (parent.thinkingLevel)
          opts.push(
            h("option", { value: "session" }, `${t("Same as this session")}: ${thinkingLabel(parent.thinkingLevel)}`),
          );
        opts.push(h("option", { value: "default" }, t("Default of the model")));
        for (const l of levels) opts.push(h("option", { value: l }, thinkingLabel(l)));
        thinkSel.replaceChildren(...opts);
        const keep = prev && [...thinkSel.options].some((o) => o.value === prev);
        thinkSel.value = keep ? prev : a?.thinking ? "agent" : parent.thinkingLevel ? "session" : "default";
      };
      sel.onchange = fillModels;
      modelSel.onchange = fillThinking;
      fillModels();
      const start = () => {
        const a = agents.find((x) => x.name === sel.value);
        const text = task.value.trim();
        if (!a || !text) return;
        close();
        requestSubagent(parent, a, text, modelSel.value, thinkSel.value);
      };
      const close = openModal(
        t("New subagent"),
        h(
          "div",
          {},
          h("div", { class: "row" }, h("label", {}, t("Agent")), sel),
          h("div", { class: "row" }, h("label", {}, t("Model")), modelSel),
          h("div", { class: "row" }, h("label", {}, t("Thinking")), thinkSel),
          task,
          h(
            "p",
            { class: "hint" },
            t(
              "Starts a session of its own in the folder of this session, with the agent's tools and system prompt and the chosen model (default: the agent's model, otherwise this session's model). It appears indented under this session.",
            ),
          ),
        ),
        [
          h("button", { class: "ghost", onclick: () => close() }, t("Cancel")),
          h("button", { class: "primary", onclick: start }, t("Start")),
        ],
      );
      task.focus();
    })
    .catch((e) => toast(errMsg(e), "err"));
}
