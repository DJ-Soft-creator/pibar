import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import {
  AccessStore,
  effective,
  validIdentity,
  validRoom,
  type Line,
  type Policy,
  type Room,
  type VisibleRoom,
} from "./access.js";
import { createStoreUserHelpers } from "./helpers.js";
import type { Store } from "./store.js";
import { isRecord } from "./validation.js";

interface Turn {
  roomId: string;
  history: Line[];
  prompt: string;
  modelId: string;
  tools: Policy["tools"];
  mcpUrl?: string;
}
export interface RoomRuntime {
  dev: string;
  answer(turn: Turn, signal: AbortSignal): Promise<string>;
  transcribe?(audio: string, signal: AbortSignal): Promise<string>;
  lookup?: Record<string, string>;
}
function endpoint(value: string) {
  const url = new URL(value);
  if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.search || url.hash)
    throw Error("Invalid room endpoint");
  return value;
}
export function roomRuntime(env: NodeJS.ProcessEnv): RoomRuntime {
  const sdk = env.PIBAR_ROOM_SDK;
  const baseUrl = env.PIBAR_ROOM_URL && endpoint(env.PIBAR_ROOM_URL);
  const stt = env.PIBAR_ROOM_STT && endpoint(env.PIBAR_ROOM_STT);
  const dev = env.PIBAR_DEV_MODEL?.trim() || "code3-vt";
  if (!/^[\w.:-]{1,100}$/.test(dev) || dev === "code-vt") throw Error("Invalid Dev model");
  const lookup = JSON.parse(env.PIBAR_ROOM_LOOKUP || "{}") as Record<string, string>;
  for (const url of Object.values(lookup)) endpoint(url);
  return {
    dev,
    lookup,
    transcribe: stt
      ? async (audio, signal) => {
          const form = new FormData();
          form.set("file", new Blob([Buffer.from(audio, "base64")]), "voice.webm");
          form.set("model", "whisper-1");
          const res = await fetch(stt, { method: "POST", body: form, signal, redirect: "error" });
          const data: unknown = await res.json();
          if (!res.ok || !isRecord(data) || typeof data.text !== "string") throw Error();
          return data.text.slice(0, 8000);
        }
      : undefined,
    async answer(turn, signal) {
      if (!sdk || !isAbsolute(sdk) || !baseUrl) throw Error("Room runtime not configured");
      const home = mkdtempSync(join(tmpdir(), "pibar-public-"));
      try {
        const agent = join(home, "agent");
        mkdirSync(agent, { mode: 0o700 });
        const worker = fileURLToPath(new URL("./roomWorker.mjs", import.meta.url));
        const data = await new Promise<string>((resolve, reject) => {
          const child = execFile(
            process.execPath,
            ["--max-old-space-size=256", worker],
            {
              cwd: home,
              env: { HOME: home, TMPDIR: home, PI_CODING_AGENT_DIR: agent, PI_MODE: "public", PATH: "/usr/bin:/bin" },
              maxBuffer: 512 * 1024,
              timeout: 120000,
              killSignal: "SIGKILL",
              signal,
              encoding: "utf8",
            },
            (err, out) => (err ? reject(err) : resolve(out)),
          );
          child.stdin?.on("error", () => {}).end(JSON.stringify({ ...turn, baseUrl, sdk }));
        });
        const result: unknown = JSON.parse(data);
        if (!isRecord(result) || typeof result.answer !== "string" || !result.answer.trim()) throw Error();
        return result.answer.slice(0, 64000);
      } finally {
        rmSync(home, { recursive: true, force: true });
      }
    },
  };
}

export function roomRoutes(store: Store, access: AccessStore, runtime: RoomRuntime) {
  const router = express.Router();
  const { requireAuth, requireAdmin } = createStoreUserHelpers(store);
  const running = new Map<string, AbortController>();
  router.use(requireAuth, (_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  function update(next: typeof access.state) {
    access.save(next);
    for (const job of running.values()) job.abort();
  }
  router.get("/access", requireAdmin, (_req, res) => {
    res.json({ ...access.state, dev: runtime.dev });
  });
  router.put("/access/users/:id", requireAdmin, (req, res) => {
    const item = req.body as unknown;
    if (!validIdentity(item) || item.userId !== req.params.id || !store.users.has(item.userId))
      return res.sendStatus(400);
    const identities = access.state.identities.filter((i) => i.userId !== item.userId);
    if (
      item.local &&
      identities.some((i) => i.local && (i.local.uid === item.local?.uid || i.local.login === item.local?.login))
    )
      return res.sendStatus(409);
    update({ ...access.state, identities: [...identities, item] });
    res.json({ ok: true });
  });
  router.post("/access/rooms", requireAdmin, (req, res) => {
    const body: unknown = req.body;
    if (!isRecord(body)) return res.sendStatus(400);
    const room = { ...body, id: body.id ?? randomUUID() };
    if (!validRoom(room) || !room.members.every((id) => store.users.has(id))) return res.sendStatus(400);
    if (body.id !== undefined && !access.state.rooms.some((r) => r.id === body.id)) return res.sendStatus(404);
    update({ ...access.state, rooms: [...access.state.rooms.filter((r) => r.id !== room.id), room] });
    res.json(room);
  });
  router.delete("/access/rooms/:id", requireAdmin, (req, res) => {
    update({ ...access.state, rooms: access.state.rooms.filter((r) => r.id !== req.params.id) });
    res.json({ ok: true });
  });
  const visible = (id: string) => access.state.rooms.filter((r) => r.members.includes(id));
  function view(room: Room): VisibleRoom {
    const p = effective(room, access.state.identities);
    return {
      id: room.id,
      name: room.name,
      ai: p.ai,
      voice: !!runtime.transcribe && p.voice,
      attachments: p.attachments,
      models: p.ai === "off" ? [] : p.models.map((role) => ({ role, id: role === "prod" ? "code-vt" : runtime.dev })),
    };
  }
  router.get("/", (req, res) => {
    res.json(visible(req.authUser!.id).map(view));
  });
  router.get("/:id", (req, res) => {
    const room = visible(req.authUser!.id).find((r) => r.id === req.params.id);
    if (!room) return res.sendStatus(404);
    const lines = access.history(room);
    res.json({
      ...view(room),
      lines: lines.map((l) => ({ role: l.role, text: l.text, mine: l.author === req.authUser!.id })),
    });
  });
  router.post("/:id/:action", async (req, res) => {
    const user = req.authUser!;
    const room = visible(user.id).find((r) => r.id === req.params.id);
    if (!room) return res.sendStatus(404);
    const p = effective(room, access.state.identities);
    const body: unknown = req.body;
    if (!isRecord(body)) return res.sendStatus(400);
    if (running.has(room.id) || running.size >= 3) return res.sendStatus(409);
    const job = new AbortController();
    running.set(room.id, job);
    const timeout = setTimeout(() => job.abort(), 125000);
    const current = () =>
      !job.signal.aborted && store.userForToken(req.authToken!) === user && access.state.rooms.includes(room);
    try {
      if (req.params.action === "voice") {
        if (!p.voice || !runtime.transcribe) return res.sendStatus(403);
        if (typeof body.audio !== "string" || body.audio.length > 2000000 || !/^[a-zA-Z0-9+/]+=*$/.test(body.audio))
          return res.sendStatus(400);
        const text = await runtime.transcribe(body.audio, job.signal);
        return current() ? res.json({ text }) : res.sendStatus(403);
      }
      if (req.params.action !== "send" || Object.keys(body).some((k) => !["text", "model", "attachment"].includes(k)))
        return res.sendStatus(400);
      if (typeof body.text !== "string" || !body.text.trim() || body.text.length > 16000) return res.sendStatus(400);
      let text = body.text;
      if (body.attachment !== undefined) {
        if (!p.attachments) return res.sendStatus(403);
        if (typeof body.attachment !== "string" || body.attachment.length > 32000) return res.sendStatus(400);
        text += `\n\n---\n${body.attachment}`;
      }
      const ask = p.ai === "always" || (p.ai === "mention" && /(?:^|\s)@pi\b/i.test(body.text));
      const model = view(room).models.find((m) => m.role === (body.model === undefined ? "prod" : body.model));
      if ((ask || body.model !== undefined) && !model) return res.sendStatus(403);
      const lines: Line[] = [{ role: "user", author: user.id, text }];
      if (ask && model) {
        const mcpUrl = p.tools.includes("lookup") ? runtime.lookup?.[user.id] : undefined;
        const tools = p.tools.filter((t) => t !== "lookup" || mcpUrl);
        const history = access
          .history(room)
          .slice(-40)
          .map((l) => ({ ...l, author: "" }));
        const answer = await runtime.answer(
          { roomId: room.id, history, prompt: text, modelId: model.id, tools, mcpUrl },
          job.signal,
        );
        lines.push({ role: "assistant", author: "", text: answer });
      }
      if (!current()) return res.sendStatus(403);
      access.append(room, lines);
      res.json({ ok: true });
    } catch {
      res.status(503).json({ error: "Protected session unavailable" });
    } finally {
      clearTimeout(timeout);
      running.delete(room.id);
    }
  });
  return router;
}
