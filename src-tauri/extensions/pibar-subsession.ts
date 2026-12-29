// pibar-subsession.ts — subagents as sessions of their own, installed by PiBar (subsession_install in
// src-tauri/src/subsession.rs). Registers the tool "subsession" next to Pi's own "subagent" tool (both can be loaded):
// the same agent definitions and modes (single, parallel, chain), but every run is a real Pi session with a session
// file. Its header carries "pibarParent" (the session file of the calling session) and "pibarAgent", so PiBar shows
// the run indented under its parent; it can be opened like any session – tool calls, context, and once the run is
// done, the user can write in it. While a run works, it holds PiBar's session lock (~/.pibar/<hash>.lock), so PiBar
// opens it read only (or takes it over, which stops the run).
//
// Each task can choose its model and thinking level (else the agent's, else the calling session's).
// How many runs of one call work at once: "/subsession-parallel N" (PiBar sends it, from the session's setting
// "Subagents at once"), or the flag --subsession-parallel N; default 4. Also works in Pi's own terminal.

import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

const MAX_TASKS = 16;
const DEFAULT_PARALLEL = 4;
/** Characters of a run's final answer that go back to the calling model (the whole answer stays in its session) */
const OUTPUT_LIMIT = 6000;

type Status = "pending" | "running" | "completed" | "failed" | "aborted";

interface Agent {
  name: string;
  description: string;
  tools?: string[];
  model?: string;
  thinking?: string;
  systemPrompt: string;
  source: "user" | "project";
}

interface Usage {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  cost: number;
  contextTokens: number;
  turns: number;
}

/** One run as PiBar reads it from the tool's details (src/shared/subagents.ts) */
interface Run {
  agent: string;
  task: string;
  status: Status;
  step?: number;
  /** Session file of the run – PiBar opens it */
  sessionFile: string;
  sessionId: string;
  model?: string;
  thinking?: string;
  /** Something the caller should know, e.g. a model that was not found */
  note?: string;
  usage: Usage;
  exitCode?: number;
  error?: string;
  /** Start of the final answer (the whole answer is in the run's session) */
  preview?: string;
}

interface Details {
  mode: "single" | "parallel" | "chain";
  results: Run[];
  isError?: boolean;
}

// ---------- agent definitions (~/.pi/agent/agents, nearest .pi/agents above the working folder) ----------

function agentDir(): string {
  return process.env.PI_CODING_AGENT_DIR || path.join(os.homedir(), ".pi", "agent");
}

function frontmatter(text: string): { meta: Record<string, string>; body: string } {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
  if (!m) return { meta: {}, body: text };
  const meta: Record<string, string> = {};
  for (const line of m[1].split(/\r?\n/)) {
    const i = line.indexOf(":");
    if (i <= 0) continue;
    meta[line.slice(0, i).trim()] = line
      .slice(i + 1)
      .trim()
      .replace(/^["']|["']$/g, "");
  }
  return { meta, body: m[2] };
}

function loadAgents(dir: string, source: "user" | "project"): Agent[] {
  let names: string[] = [];
  try {
    names = fs.readdirSync(dir).filter((n) => n.endsWith(".md"));
  } catch {
    return [];
  }
  const out: Agent[] = [];
  for (const n of names) {
    let text = "";
    try {
      text = fs.readFileSync(path.join(dir, n), "utf-8");
    } catch {
      continue;
    }
    const { meta, body } = frontmatter(text);
    if (!meta.name) continue;
    const tools = (meta.tools ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    out.push({
      name: meta.name,
      description: meta.description ?? "",
      tools: tools.length ? tools : undefined,
      model: meta.model || undefined,
      thinking: meta.thinking || undefined,
      systemPrompt: body,
      source,
    });
  }
  return out;
}

function projectAgentsDir(cwd: string): string | null {
  let dir = cwd;
  for (;;) {
    const c = path.join(dir, ".pi", "agents");
    try {
      if (fs.statSync(c).isDirectory()) return c;
    } catch {
      /* go up */
    }
    const up = path.dirname(dir);
    if (up === dir) return null;
    dir = up;
  }
}

/** User agents, overridden by project agents of the same name */
function discoverAgents(cwd: string): Agent[] {
  const map = new Map<string, Agent>();
  for (const a of loadAgents(path.join(agentDir(), "agents"), "user")) map.set(a.name, a);
  const pdir = projectAgentsDir(cwd);
  if (pdir) for (const a of loadAgents(pdir, "project")) map.set(a.name, a);
  return [...map.values()];
}

// ---------- helpers ----------

/** FNV-1a 64 as hex – the same hash as PiBar's src-tauri/src/bg.rs, names the lock file of a session */
function fnv(s: string): string {
  let h = 0xcbf29ce484222325n;
  for (const b of Buffer.from(s, "utf-8")) {
    h ^= BigInt(b);
    h = (h * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return h.toString(16).padStart(16, "0");
}

function lockPath(sessionFile: string): string {
  return path.join(os.homedir(), ".pibar", `${fnv(sessionFile)}.lock`);
}

function parseLimit(raw: unknown): number | undefined {
  const s = String(raw ?? "")
    .trim()
    .toLowerCase();
  if (!s) return undefined;
  if (["all", "max", "unlimited", "parallel"].includes(s)) return MAX_TASKS;
  const n = Number(s);
  return Number.isInteger(n) && n >= 1 ? Math.min(n, MAX_TASKS) : undefined;
}

function finalText(messages: any[]): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m?.role !== "assistant" || !Array.isArray(m.content)) continue;
    const text = m.content
      .filter((p: any) => p?.type === "text")
      .map((p: any) => p.text)
      .join("\n")
      .trim();
    if (text) return text;
  }
  return "";
}

function clip(s: string, n: number): string {
  return s.length > n ? `${s.slice(0, n)} …` : s;
}

/** The Pi binary of this process (same version, also when started through node) */
function piInvocation(args: string[]): { command: string; args: string[] } {
  const script = process.argv[1];
  if (script && !script.startsWith("/$bunfs/") && fs.existsSync(script))
    return { command: process.execPath, args: [script, ...args] };
  if (!/^(node|bun)(\.exe)?$/i.test(path.basename(process.execPath))) return { command: process.execPath, args };
  return { command: "pi", args };
}

async function mapLimited<T, R>(items: T[], limit: number, fn: (x: T, i: number) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const n = Math.max(1, Math.min(limit, items.length));
  await Promise.all(
    Array.from({ length: n }, async () => {
      for (;;) {
        const i = next++;
        if (i >= items.length) return;
        out[i] = await fn(items[i], i);
      }
    }),
  );
  return out;
}

// ---------- one run: a Pi process with a session file of its own ----------

interface RunInput {
  agent?: string;
  task: string;
  cwd?: string;
  /** Model for this run ("provider/id" or a model pattern), overrides the agent's and the caller's */
  model?: string;
  /** Thinking level for this run, overrides the agent's and the caller's */
  thinking?: string;
  step?: number;
}

const THINKING_LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];

/** A thinking level the tool accepts; anything else counts as not given */
function cleanThinking(v: unknown): string | undefined {
  const s = typeof v === "string" ? v.trim().toLowerCase() : "";
  return THINKING_LEVELS.includes(s) ? s : undefined;
}

/** A model the tool accepts ("provider/id" or a pattern without spaces); anything else counts as not given */
function cleanModel(v: unknown): string | undefined {
  const s = typeof v === "string" ? v.trim() : "";
  return s && !/\s/.test(s) ? s : undefined;
}

interface InheritedContext {
  mode: "public" | "private";
  stripped: string[];
}

function contextValue(raw: string): InheritedContext {
  const value = JSON.parse(raw);
  if ((value?.mode !== "public" && value?.mode !== "private") || !Array.isArray(value.stripped) ||
      !value.stripped.every((name: unknown) => typeof name === "string" && /^[a-z][a-z0-9_]*$/i.test(name)))
    throw Error("Invalid subsession context");
  return { mode: value.mode, stripped: [...new Set<string>(value.stripped)] };
}

/** RPC input is attached AFTER session_start. Never send the task until mode-guard actually reports the
 * requested status. A missing command must not fall through to a model as an ordinary slash prompt. */
export function contextHandshake(context: InheritedContext, task: string, send: (cmd: any) => void) {
  let id = 0;
  let status = "";
  let phase: "commands" | "public" | "sections" | "private" | "context" | "task" | "running" = "commands";
  const commands: string[] = [];
  const prompt = (message: string) => send({ type: "prompt", id: String(++id), message });
  const forward = () => {
    phase = "context";
    prompt("/subsession-context " + JSON.stringify(context));
  };
  const stripped = () => {
    const names = status.match(/\bpublic\b.*?\b(?:ohne|without)\s+(.+)$/i)?.[1];
    if (!names) throw Error("No public mode-guard confirmation");
    return names === "—" ? [] : names.split(",").map(x => x.trim());
  };
  send({ type: "get_commands", id: "0" });
  return (event: any) => {
    if (event.method === "setStatus" && event.statusKey === "mode-guard") status = event.statusText ?? "";
    if (event.type === "agent_settled" && phase === "running") return "done";
    if (event.type !== "response" || event.id !== String(id)) return;
    if (!event.success) throw Error("Subsession RPC failed");
    if (phase === "commands") {
      const available = new Set(event.data.commands.map((c: any) => c.name));
      if (!["mode", "strip", "keep", "subsession-context"].every(c => available.has(c)))
        throw Error("Missing mode-guard or outdated subsession extension");
      phase = "public";
      status = "";
      prompt("/mode public");
      return;
    }
    if (phase === "task") {
      if (event.data?.disposition === "handled") throw Error("Task was handled as a command");
      phase = "running";
      return "started";
    }
    if (event.data?.disposition !== "handled") throw Error("Context command not handled");
    if (phase === "context") {
      phase = "task";
      prompt(task.trimStart().startsWith("/") ? "Task: " + task : task);
      return;
    }
    if (phase === "private") {
      if (!/\bprivate\b/.test(status)) throw Error("No private mode-guard confirmation");
      forward();
      return;
    }
    if (phase === "public") {
      const initial = stripped();
      for (const s of context.stripped) if (!initial.includes(s)) commands.push("/strip " + s);
      for (const s of initial) if (!context.stripped.includes(s)) commands.push("/keep " + s);
      phase = "sections";
    }
    const command = commands.shift();
    if (command) { prompt(command); return; }
    const actual = stripped();
    if (actual.length !== context.stripped.length || !context.stripped.every(s => actual.includes(s)))
      throw Error("Subsession strip list did not match");
    if (context.mode === "private") { phase = "private"; prompt("/mode private"); }
    else forward();
  };
}

interface Parent {
  context?: InheritedContext;
  file: string | undefined;
  cwd: string;
  model: string | undefined;
  thinking: string | undefined;
  limit: number;
  /** Models Pi knows on this host ("provider/id"); empty = unknown (older Pi), names then go to Pi unchecked */
  models: string[];
}

/**
 * Turn a model name into an exact "provider/id" Pi knows: exact "provider/id", exact id, then a unique part of a
 * name ("sonnet" → "anthropic/claude-sonnet-4-5"). null = not found or ambiguous – the run then must not fall back to
 * Pi's default model silently. Without a model list the name goes through unchanged.
 */
export function resolveModelName(spec: string, models: string[]): string | null {
  const want = spec.trim().toLowerCase();
  if (!want) return null;
  if (!models.length) return spec.trim();
  const exact = models.find((m) => m.toLowerCase() === want);
  if (exact) return exact;
  const byId = models.filter((m) => m.slice(m.indexOf("/") + 1).toLowerCase() === want);
  if (byId.length === 1) return byId[0];
  const part = models.filter((m) => m.toLowerCase().includes(want));
  return part.length === 1 ? part[0] : null;
}

/** "provider/id" → Pi's flags; the provider separately, so ids with "/" or ":" stay whole */
function modelArgs(model: string): string[] {
  const i = model.indexOf("/");
  return i > 0 ? ["--provider", model.slice(0, i), "--model", model.slice(i + 1)] : ["--model", model];
}

/** Create the session file with PiBar's link in the header; Pi then continues it (--session) */
function createSessionFile(parent: Parent, cwd: string, agent: string, task: string): { file: string; id: string } {
  const dir = parent.file ? path.dirname(parent.file) : path.join(agentDir(), "sessions", "pibar-subsessions");
  fs.mkdirSync(dir, { recursive: true });
  const id = randomUUID();
  const timestamp = new Date().toISOString();
  const file = path.join(dir, `${timestamp.replace(/[:.]/g, "-")}_${id}.jsonl`);
  const header = {
    type: "session",
    version: 3,
    id,
    timestamp,
    cwd,
    pibarParent: parent.file ?? null,
    pibarContext: parent.context,
    pibarAgent: agent || null,
    pibarTask: clip(task, 300),
  };
  fs.writeFileSync(file, `${JSON.stringify(header)}\n`, { mode: 0o600 });
  return { file, id };
}

async function runOne(
  input: RunInput,
  agents: Agent[],
  parent: Parent,
  signal: AbortSignal | undefined,
  update: (r: Run) => void,
): Promise<Run> {
  const name = (input.agent ?? "").trim();
  const agent = name ? agents.find((a) => a.name === name) : undefined;
  const cwd = input.cwd ? path.resolve(parent.cwd, input.cwd) : parent.cwd;
  const usage: Usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0, contextTokens: 0, turns: 0 };
  if (name && !agent) {
    const list = agents.map((a) => a.name).join(", ") || "none";
    return {
      agent: name,
      task: input.task,
      status: "failed",
      step: input.step,
      sessionFile: "",
      sessionId: "",
      usage,
      error: `Unknown agent "${name}". Available: ${list}. Leave "agent" empty for a general session.`,
    };
  }
  const { file, id } = createSessionFile(parent, cwd, name, input.task);
  // the task's own choice, else the agent's, else the calling session's – never Pi's default: a name Pi does not
  // know falls back to the calling session's model, with a note in the result
  let note = "";
  let model = parent.model;
  const wanted = cleanModel(input.model) || agent?.model;
  if (wanted) {
    const found = resolveModelName(wanted, parent.models);
    if (found) model = found;
    else note = `Model "${wanted}" is not known on this host (or not unique) – ran with ${parent.model ?? "Pi's default"}.`;
  }
  const thinking = cleanThinking(input.thinking) || agent?.thinking || parent.thinking;
  const run: Run = {
    agent: name || "session",
    task: input.task,
    status: "running",
    step: input.step,
    sessionFile: file,
    sessionId: id,
    model,
    thinking,
    usage,
  };
  if (note) run.note = note;
  update(run);

  const args = parent.context ? ["--mode", "rpc"] : ["--mode", "json", "-p"];
  args.push("--session", file, "--subsession-parallel", String(parent.limit));
  if (model) args.push(...modelArgs(model));
  if (thinking) args.push("--thinking", thinking);
  if (agent?.tools?.length) args.push("--tools", agent.tools.join(","));
  let promptFile: string | null = null;
  if (agent?.systemPrompt.trim()) {
    const dir = path.join(os.homedir(), ".pibar", "agent-prompts");
    fs.mkdirSync(dir, { recursive: true });
    promptFile = path.join(dir, `subsession-${id}.md`);
    fs.writeFileSync(promptFile, agent.systemPrompt, { mode: 0o600 });
    args.push("--append-system-prompt", promptFile);
  }
  const task = agent ? `Task: ${input.task}` : input.task;
  if (!parent.context) args.push(task);

  const messages: any[] = [];
  let stderr = "";
  let aborted = false;
  const lock = lockPath(file);
  try {
    const code = await new Promise<number>((resolve) => {
      const inv = piInvocation(args);
      const proc = spawn(inv.command, inv.args, { cwd, shell: false, stdio: ["pipe", "pipe", "pipe"],
        env: parent.context ? { ...process.env, PI_MODE: parent.context.mode } : process.env });
      let complete = !parent.context;
      const fail = (why: string) => { run.error = why; proc.kill("SIGKILL"); };
      const startup = parent.context ? setTimeout(() => fail("Subsession context timed out"), 30000) : undefined;
      proc.stdin.on("error", () => { if (!complete) fail("Subsession input closed"); });
      const handshake = parent.context ? contextHandshake(parent.context, task,
        cmd => proc.stdin.write(JSON.stringify(cmd) + "\n")) : undefined;
      if (!handshake) proc.stdin.end();
      // PiBar's session lock: the run's pid, so PiBar opens the session read only while it works
      try {
        fs.mkdirSync(path.dirname(lock), { recursive: true });
        if (proc.pid) fs.writeFileSync(lock, `subsession:${id.slice(0, 8)} ${proc.pid} ${Math.floor(Date.now() / 1000)}\n`);
      } catch {
        /* no lock – PiBar may then start a second Pi on the file; the run still works */
      }
      let buf = "";
      const line = (l: string) => {
        if (!l.trim()) return;
        let ev: any;
        try {
          ev = JSON.parse(l);
        } catch {
          return;
        }
        if (handshake) {
          try {
            const result = handshake(ev);
            if (result === "started") clearTimeout(startup);
            if (result === "done") { complete = true; proc.stdin.end(); }
          } catch (e) { fail(String(e)); return; }
        }
        if (handshake && ev.type === "extension_ui_request" && ["select","confirm","input","editor"].includes(ev.method)) {
          fail("Subsession needs interactive confirmation");
          return;
        }
        if (ev.type !== "message_end" || !ev.message) return;
        const msg = ev.message;
        messages.push(msg);
        if (msg.role === "assistant") {
          usage.turns++;
          const u = msg.usage;
          if (u) {
            usage.input += u.input || 0;
            usage.output += u.output || 0;
            usage.cacheRead += u.cacheRead || 0;
            usage.cacheWrite += u.cacheWrite || 0;
            usage.cost += u.cost?.total || 0;
            usage.contextTokens = u.totalTokens || usage.contextTokens;
          }
          if (msg.model) run.model = msg.provider ? `${msg.provider}/${msg.model}` : msg.model;
          if (msg.errorMessage) run.error = msg.errorMessage;
          if (msg.stopReason === "aborted") aborted = true;
        }
        run.preview = clip(finalText(messages), 400);
        update(run);
      };
      proc.stdout.setEncoding("utf8");
      proc.stdout.on("data", (d) => {
        buf += d.toString();
        const parts = buf.split("\n");
        buf = parts.pop() ?? "";
        for (const p of parts) line(p);
      });
      proc.stderr.on("data", (d) => {
        stderr = clip(stderr + d.toString(), 4000);
      });
      proc.on("close", (c) => {
        if (buf.trim()) line(buf);
        clearTimeout(startup);
        resolve(complete ? (c ?? 1) : 1);
      });
      proc.on("error", (e) => {
        stderr += String(e);
        resolve(1);
      });
      if (signal) {
        const kill = () => {
          aborted = true;
          proc.kill("SIGTERM");
          setTimeout(() => {
            if (proc.exitCode === null) proc.kill("SIGKILL");
          }, 5000);
        };
        if (signal.aborted) kill();
        else signal.addEventListener("abort", kill, { once: true });
      }
    });
    run.exitCode = code;
    // Pi answers with the model it really used; say so when that is not the one asked for
    if (model && run.model && run.model.toLowerCase() !== model.toLowerCase() && !run.note)
      run.note = `Asked for ${model}, Pi used ${run.model}.`;
    run.status = aborted ? "aborted" : code === 0 && !run.error ? "completed" : "failed";
    if (run.status === "failed" && !run.error) run.error = clip(stderr.trim(), 1000) || `Pi ended with code ${code}`;
    run.preview = clip(finalText(messages), 400);
    (run as Run & { output?: string }).output = finalText(messages);
    return run;
  } finally {
    try {
      const held = fs.readFileSync(lock, "utf-8");
      if (held.startsWith(`subsession:${id.slice(0, 8)} `)) fs.unlinkSync(lock);
    } catch {
      /* gone already */
    }
    if (promptFile)
      try {
        fs.unlinkSync(promptFile);
      } catch {
        /* ignore */
      }
  }
}

/** "provider/id" of every model Pi can use on this host (with credentials); [] when Pi does not tell */
function knownModels(ctx: any): string[] {
  try {
    const reg = ctx.modelRegistry;
    const list: any[] = reg?.getAvailable?.() ?? reg?.getAll?.() ?? [];
    return list.filter((m) => m?.provider && m?.id).map((m) => `${m.provider}/${m.id}`);
  } catch {
    return [];
  }
}

// ---------- the tool ----------

const modelProp = {
  type: "string",
  description:
    'Model for this session, "provider/id" (optional). Use it when the user names a model for a task; otherwise ' +
    "leave it out: the agent's model, else the current session's applies.",
};
const thinkingProp = {
  type: "string",
  enum: THINKING_LEVELS,
  description:
    "Thinking level for this session (optional). Use the user's choice; otherwise match the task: off/minimal/low " +
    "for lookups and simple edits, medium/high for normal implementation and reviews, xhigh/max only for hard " +
    "reasoning. Omitted: the agent's level, else the current session's. Pi clamps levels the model lacks.",
};

const taskItem = {
  type: "object",
  properties: {
    agent: { type: "string", description: "Agent name (optional; empty = a general session with the caller's model)" },
    task: { type: "string", description: "The task for this session" },
    model: modelProp,
    thinking: thinkingProp,
    cwd: { type: "string", description: "Working folder (optional, default: the caller's)" },
  },
  required: ["task"],
};

const parameters = {
  type: "object",
  properties: {
    agent: { type: "string", description: "Single mode: agent name (optional, see above)" },
    task: { type: "string", description: "Single mode: the task" },
    tasks: { type: "array", items: taskItem, description: "Parallel mode: several independent tasks" },
    chain: {
      type: "array",
      items: taskItem,
      description: "Chain mode: tasks one after another; {previous} in a task is replaced by the previous answer",
    },
    model: { ...modelProp, description: `Single mode: ${modelProp.description}` },
    thinking: { ...thinkingProp, description: `Single mode: ${thinkingProp.description}` },
    cwd: { type: "string", description: "Single mode: working folder (optional)" },
  },
};

export default function (pi: any) {
  let limit: number | undefined;
  let context: InheritedContext | undefined;
  pi.registerCommand("subsession-context", {
    description: "PiBar: context mode and stripped sections for child sessions",
    handler: async (args: string) => { context = contextValue(args); },
  });

  pi.registerFlag("subsession-context", {
    description: "PiBar: context mode and stripped sections for detached runs", type: "string", default: "",
  });
  pi.registerFlag("subsession-parallel", {
    description: "How many subsessions of one call work at once (1–16, default 4)",
    type: "string",
    default: "",
  });

  pi.on("session_start", () => {
    const raw = pi.getFlag?.("subsession-context");
    context = raw ? contextValue(raw) : undefined;
    const v = parseLimit(pi.getFlag?.("subsession-parallel"));
    if (v !== undefined) limit = v;
  });

  pi.registerCommand("subsession-parallel", {
    description: "How many subsessions work at once: /subsession-parallel 2",
    handler: async (args: string, ctx: any) => {
      const raw = (args ?? "").trim();
      if (!raw) {
        ctx.ui.notify(`Subsessions at once: ${limit ?? DEFAULT_PARALLEL}`, "info");
        return;
      }
      const v = parseLimit(raw);
      if (v === undefined) {
        ctx.ui.notify(`Subsessions at once: "${raw}" is not a number from 1 to ${MAX_TASKS}.`, "warning");
        return;
      }
      // silent: PiBar sends it at every start
      limit = v;
    },
  });

  pi.registerTool({
    name: "subsession",
    label: "Subsession",
    description: [
      "Run tasks in subsessions: each task becomes a separate, persistent Pi session under the current one, which",
      "the user can open, inspect (tool calls, context use) and continue writing in.",
      "Use this tool whenever the user asks for subsessions, separate/own/independent sessions, or subagents they",
      "want to look into or continue later (e.g. 'work through the todos in separate subsessions').",
      "Modes: single (task, optional agent), parallel (tasks), chain (chain, {previous} = prior answer).",
      "agent is optional: empty = a general session with the caller's model; otherwise an agent from",
      "~/.pi/agent/agents or .pi/agents. Each task can set its own model and thinking level (e.g. when the user says",
      "'todo 1 with sonnet, high thinking'). Each task must be self-contained – the session does not see this conversation.",
    ].join(" "),
    parameters,

    async execute(_id: string, params: any, signal: AbortSignal | undefined, onUpdate: any, ctx: any) {
      const agents = discoverAgents(ctx.cwd);
      const parent: Parent = {
        context,
        file: ctx.sessionManager?.getSessionFile?.() ?? undefined,
        cwd: ctx.cwd,
        model: ctx.model ? `${ctx.model.provider}/${ctx.model.id}` : undefined,
        models: knownModels(ctx),
        thinking: pi.getThinkingLevel?.() || undefined,
        limit: limit ?? DEFAULT_PARALLEL,
      };
      const chain: RunInput[] = Array.isArray(params.chain) ? params.chain : [];
      const tasks: RunInput[] = Array.isArray(params.tasks) ? params.tasks : [];
      const single = typeof params.task === "string" && params.task.trim() !== "";
      const modes = Number(chain.length > 0) + Number(tasks.length > 0) + Number(single);
      const mode: Details["mode"] = chain.length ? "chain" : tasks.length ? "parallel" : "single";
      const fail = (text: string) => ({
        content: [{ type: "text", text }],
        details: { mode, results: [], isError: true } as Details,
        isError: true,
      });
      if (modes !== 1) {
        const list = agents.map((a) => `${a.name}: ${a.description}`).join("; ") || "none";
        return fail(`Give exactly one of task, tasks or chain. Agents: ${list}`);
      }
      const inputs: RunInput[] = single
        ? [{ agent: params.agent, task: params.task, cwd: params.cwd, model: params.model, thinking: params.thinking }]
        : chain.length ? chain : tasks;
      if (inputs.length > MAX_TASKS) return fail(`Too many tasks (${inputs.length}), at most ${MAX_TASKS}.`);

      const runs: Run[] = inputs.map((t, i) => ({
        agent: (t.agent ?? "").trim() || "session",
        task: t.task,
        status: "pending",
        step: mode === "chain" ? i + 1 : undefined,
        sessionFile: "",
        sessionId: "",
        usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0, contextTokens: 0, turns: 0 },
      }));
      const emit = () => {
        const done = runs.filter((r) => r.status !== "pending" && r.status !== "running").length;
        onUpdate?.({
          content: [{ type: "text", text: `Subsessions: ${done}/${runs.length} done` }],
          details: { mode, results: runs.map((r) => ({ ...r, output: undefined })) } as Details,
        });
      };
      emit();

      if (mode === "chain") {
        let previous = "";
        for (let i = 0; i < inputs.length; i++) {
          const task = inputs[i].task.replace(/\{previous\}/g, previous);
          runs[i].task = task;
          const r = await runOne({ ...inputs[i], task, step: i + 1 }, agents, parent, signal, (x) => {
            runs[i] = x;
            emit();
          });
          runs[i] = r;
          emit();
          if (r.status !== "completed") {
            for (let j = i + 1; j < runs.length; j++) runs[j].status = "aborted";
            break;
          }
          previous = (r as Run & { output?: string }).output ?? "";
        }
      } else {
        await mapLimited(inputs, parent.limit, async (t, i) => {
          const r = await runOne(t, agents, parent, signal, (x) => {
            runs[i] = x;
            emit();
          });
          runs[i] = r;
          emit();
          return r;
        });
      }

      const isError = runs.some((r) => r.status !== "completed");
      const text = runs
        .map((r, i) => {
          const head =
            `## ${i + 1}. ${r.agent} – ${r.status}${r.sessionId ? ` (session ${r.sessionId.slice(0, 8)})` : ""}` +
            `${r.model ? ` · ${r.model}` : ""}${r.thinking ? ` · thinking ${r.thinking}` : ""}${r.note ? `\n${r.note}` : ""}`;
          const out = (r as Run & { output?: string }).output ?? "";
          const body = r.status === "completed" ? clip(out, OUTPUT_LIMIT) || "(no answer)" : r.error || "(no answer)";
          return `${head}\n${body}`;
        })
        .join("\n\n");
      const results = runs.map((r) => ({ ...r, output: undefined }));
      if (signal?.aborted) throw new Error("Subsessions were aborted");
      return { content: [{ type: "text", text }], details: { mode, results, isError } as Details, isError };
    },
  });
}
