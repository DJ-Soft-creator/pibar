// One turn in a fresh process, with a private HOME and an empty Pi agent directory.
// Only the server can supply the SDK path, model, tools and local endpoints (over stdin).
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

// A deliberately small MCP profile: stateless JSON HTTP, one read-only tool, no discovery or auth.
async function lookup(url, query) {
  const rpc = async (method, params, id) => {
    const response = await fetch(url, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(10000),
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", method, params, id }),
    });
    if (!response.ok) throw Error();
    if (id === undefined) return;
    const data = await response.json();
    if (data.id !== id || !data.result || data.result.isError) throw Error();
    return data.result;
  };
  await rpc(
    "initialize",
    { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "pibar", version: "2.6.0" } },
    1,
  );
  await rpc("notifications/initialized", {});
  const result = await rpc("tools/call", { name: "lookup", arguments: { query } }, 2);
  return result.content
    .filter((x) => x.type === "text")
    .map((x) => x.text)
    .join("\n")
    .slice(0, 8000);
}

async function run({ sdk, baseUrl, modelId, roomId, history, prompt, tools, mcpUrl, speaker, instructions }) {
  const pi = await import(pathToFileURL(sdk).href);
  const agentDir = process.env.PI_CODING_AGENT_DIR;
  const modelsPath = join(agentDir, "models.json");
  const provider = "pibar-public";
  writeFileSync(
    modelsPath,
    JSON.stringify({
      providers: {
        [provider]: {
          baseUrl,
          api: "openai-completions",
          apiKey: "public-local",
          models: [{ id: modelId, name: modelId, input: ["text"] }],
        },
      },
    }),
    { mode: 0o600 },
  );
  const modelRuntime = await pi.ModelRuntime.create({ modelsPath, allowModelNetwork: false });
  const model = modelRuntime.getModel(provider, modelId);
  if (!model || model.id !== modelId || model.baseUrl !== baseUrl) throw Error();
  const settingsManager = pi.SettingsManager.inMemory({ compaction: { enabled: false }, retry: { enabled: false } });
  const resourceLoader = new pi.DefaultResourceLoader({
    cwd: process.cwd(),
    agentDir,
    settingsManager,
    noExtensions: true,
    noSkills: true,
    noPromptTemplates: true,
    noContextFiles: true,
    noThemes: true,
    systemPrompt:
      "You are Pi. Only use the provided conversation and explicitly available tools. " +
      (instructions ? "Personal preferences:\n" + instructions + "\n" : "") +
      (speaker === "coach"
        ? "Act as a coach. Ask clarifying questions and suggest small next steps."
        : speaker === "experte"
          ? "Act as a subject expert. Explain tradeoffs, assumptions and uncertainties."
          : ""),
  });
  await resourceLoader.reload();
  const sessionManager = pi.SessionManager.inMemory(process.cwd(), { id: roomId });
  // Rehydrate only public text; never replay system prompts, tool calls, private reasoning or file references.
  for (const line of history) {
    const timestamp = Date.now();
    if (line.role === "user") sessionManager.appendMessage({ role: "user", content: line.text, timestamp });
    else
      sessionManager.appendMessage({
        role: "assistant",
        content: [{ type: "text", text: line.text }],
        timestamp,
        api: model.api,
        provider,
        model: modelId,
        stopReason: "stop",
        usage: {
          input: 0,
          output: 0,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: 0,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
      });
  }
  const customTools = tools.map((name) => ({
    name,
    label: name,
    description: name === "clock" ? "UTC time" : "Look up public information",
    parameters:
      name === "clock"
        ? { type: "object", properties: {} }
        : { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
    async execute(_, args) {
      let text = "Unavailable";
      if (name === "clock") text = new Date().toISOString();
      if (name === "lookup" && mcpUrl && typeof args.query === "string") {
        try {
          text = await lookup(mcpUrl, args.query.slice(0, 500));
        } catch {
          /* no upstream errors in context */
        }
      }
      return { content: [{ type: "text", text }], details: {} };
    },
  }));
  const { session, modelFallbackMessage } = await pi.createAgentSession({
    agentDir,
    modelRuntime,
    model,
    settingsManager,
    resourceLoader,
    sessionManager,
    tools,
    customTools,
    thinkingLevel: "off",
  });
  const active = session.getActiveToolNames();
  if (
    modelFallbackMessage ||
    session.model?.provider !== provider ||
    session.model.id !== modelId ||
    active.length !== tools.length ||
    active.some((t) => !tools.includes(t))
  )
    throw Error();
  await session.prompt(prompt, { expandPromptTemplates: false });
  const answer = session.messages.at(-1);
  if (answer?.role !== "assistant" || answer.model !== modelId || answer.stopReason === "error") throw Error();
  return answer.content
    .filter((x) => x.type === "text")
    .map((x) => x.text)
    .join("\n");
}

try {
  let input = "";
  for await (const chunk of process.stdin.setEncoding("utf8")) input += chunk;
  const answer = await run(JSON.parse(input));
  process.stdout.write(JSON.stringify({ answer }), () => process.exit(0));
} catch {
  process.exit(1); // never forward errors or stack traces to the room
}
