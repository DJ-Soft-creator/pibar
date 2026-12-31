import { execFile } from "node:child_process";
import { createHmac, randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import {
  AccessStore,
  effective,
  localAccountError,
  localAccountConflict,
  modes,
  validIdentity,
  validRoom,
  type Line,
  type Policy,
  type Room,
  type VisibleRoom,
  type Speaker,
  defaults,
} from "./access.js";
import { validKey, type Notify } from "./pushover.js";
import { change, conversation, context, invocation } from "./conversation.js";
import { createStoreUserHelpers } from "./helpers.js";
import type { Store } from "./store.js";
import { vaultRoutes } from "./vault.js";
import { profileRoutes } from "./workspaceProfile.js";
import { delegation } from "./delegation.js";
import { delegatedSsh } from "./delegatedSsh.js";
import { userHostRuntime, userProfile } from "./userHosts.js";
import type { DelegatedRuntime } from "./delegationTypes.js";
import { isRecord } from "./validation.js";

interface Turn {
  instructions?: string;
  speaker?: Speaker;
  roomId: string;
  history: Line[];
  prompt: string;
  modelId: string;
  tools: Policy["tools"];
  mcpUrl?: string;
}
export interface RoomRuntime {
  configured?: boolean;
  delegated?: DelegatedRuntime;
  userHostPath?: string;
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
    configured: !!sdk && isAbsolute(sdk) && !!baseUrl,
    delegated: delegatedSsh(env),
    userHostPath: env.PATH,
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

function activeMode(room: Room, limit: Policy["ai"]) {
  return modes[Math.min(modes.indexOf(room.aiMode ?? room.policy.ai), modes.indexOf(limit))]!;
}

export function roomRoutes(store: Store, access: AccessStore, runtime: RoomRuntime, notify?: Notify) {
  const router = express.Router();
  const { requireAuth, requireAdmin } = createStoreUserHelpers(store);
  const running = new Map<string, { job: AbortController; current: () => boolean }>();
  const { workspaces } = store;
  const remote = runtime.delegated ?? delegatedSsh({});
  const userHosts = userHostRuntime(store.hostRequests, runtime.userHostPath);
  const hosts = delegation(store, remote, requireAdmin, userHosts);
  const enabled = (owner: string, grantId: string) => !!hosts.resolve(owner, grantId);
  function invalidate() {
    for (const { job, current } of running.values()) if (!current()) job.abort();
  }
  store.grants.onChange(invalidate);
  store.onAuthChange(invalidate);
  // Bind open drafts to this exact set of readers without exposing account IDs.
  const key = randomUUID();
  const audience = (room: Room, grantId?: string) =>
    createHmac("sha256", key)
      .update(JSON.stringify([room.id, grantId, ...room.members]))
      .digest("base64url");
  router.use(requireAuth, (req, res, next) => {
    res.set("Cache-Control", "no-store");
    const expected = req.get("X-PiBar-Account");
    if (expected !== undefined && expected !== encodeURIComponent(req.authUser!.id)) return res.sendStatus(401);
    next();
  });
  access.onChange(() => {
    for (const { job } of running.values()) job.abort();
    workspaces.prune(access.state);
  });
  router.use(hosts.router);
  router.use("/vault", vaultRoutes(store.vault));
  router.use("/profile", profileRoutes(store.profiles));
  router.get("/workspace", (req, res) => {
    res.json(workspaces.view(req.authUser!.id, access.state, store.users, hosts.view(req.authUser!.id)));
  });
  router.post("/workspace", (req, res) => {
    const result = workspaces.mutate(
      req.authUser!.id,
      req.body,
      access.state,
      store.users,
      hosts.view(req.authUser!.id),
      enabled,
    );
    if (result.status !== 200) return res.sendStatus(result.status);
    // Inheritance can change any descendant. Do not interrupt unrelated turns.
    for (const { job, current } of running.values()) if (!current()) job.abort();
    res.json({ id: result.id });
  });
  const hostChecks = new Map<string, { job: AbortController; current: () => boolean }>();
  const invalidateHosts = () => {
    hosts.invalidate();
    invalidate();
    for (const { job, current } of hostChecks.values()) if (!current()) job.abort();
  };
  store.onAuthChange(invalidateHosts);
  store.grants.onChange(invalidateHosts);
  router.get("/host-requests", (req, res) => {
    const user = req.authUser!.id;
    res.json(
      store.hostRequests.list(user).map((r) => {
        const grant = store.grants.active(user).find((g) => g.requestId === r.id);
        const binding = grant && hosts.resolve(user, grant.id);
        return { ...r, files: r.login ? binding?.g.files : undefined };
      }),
    );
  });
  router.post("/host-requests", async (req, res) => {
    const body: unknown = req.body;
    if (!isRecord(body)) return res.sendStatus(400);
    const actor = req.authUser!;
    const row = typeof body.id === "string" ? store.hostRequests.byId(body.id) : undefined;
    const p = row && userProfile(row);
    const grant =
      row &&
      p &&
      store.grants
        .active(row.userId)
        .find((g) => g.requestId === row.id && g.profile === p.id && g.fingerprint === p.fingerprint);
    const nativeApproval = body.action === "approve-native";
    try {
      if (nativeApproval || (body.action === "approve" && p) || body.action === "test") {
        const approve = nativeApproval || body.action === "approve";
        if (Object.keys(body).length !== 2) return res.sendStatus(400);
        if (approve && actor.role !== "admin") return res.sendStatus(403);
        if (!row || !p || (!approve && row.userId !== actor.id)) return res.sendStatus(404);
        if (nativeApproval ? row.status === "declined" || row.native : approve ? row.status !== "pending" : row.status !== "approved" || !grant)
          return res.sendStatus(409);
        if ((nativeApproval || row.native) && p.uid < 1000)
          return res.status(400).json({ error: "Normal Pi sessions require a dedicated unprivileged SSH login (UID 1000 or higher)." });
        if (!store.users.has(row.userId) || (approve && !grant && !store.grants.available(p, row.userId)))
          return res.sendStatus(409);
        if (hostChecks.has(row.id)) return res.sendStatus(409);
        if (hostChecks.size >= 4) return res.sendStatus(429);
        const job = new AbortController();
        const current = () =>
          !job.signal.aborted &&
          store.userForToken(req.authToken!) === actor &&
          store.users.has(row.userId) &&
          store.hostRequests.byId(row.id) === row &&
          (!grant || store.grants.active(row.userId).some((g) => g.id === grant.id)) &&
          (approve ? actor.role === "admin" : row.native || !!hosts.resolve(actor.id, grant?.id));
        hostChecks.set(row.id, { job, current });
        try {
          if (nativeApproval || row.native) await userHosts.verifyNative(row, job.signal);
          else await userHosts.verify(row, job.signal);
          if (!current()) return res.sendStatus(409);
          if (!approve) return res.json({ ok: true });
          // Until approved, even a persisted grant cannot be resolved. A failed second write can be retried.
          if (!grant && !store.grants.assign(p, row.userId, "none", row.id)) return res.sendStatus(409);
          if (nativeApproval) {
            if (!store.hostRequests.enableNative(actor, row)) return res.sendStatus(409);
            invalidateHosts();
            return res.json({ ok: true });
          }
        } finally {
          hostChecks.delete(row.id);
        }
      }
      if (body.action === "configure-files") {
        const { files } = body;
        if (Object.keys(body).length !== 3 || (files !== "none" && files !== "read" && files !== "write"))
          return res.sendStatus(400);
        if (!grant || row?.userId !== actor.id || !hosts.resolve(actor.id, grant.id)) return res.sendStatus(404);
        store.grants.configureFiles(grant.id, actor.id, files);
        return res.json({ ok: true });
      }
      const status = store.hostRequests.change(actor, body);
      if (status !== 200) return res.sendStatus(status);
      if (body.action === "withdraw" || body.action === "decline") store.grants.retire((g) => g.requestId === body.id);
      invalidateHosts();
      res.json({ ok: true });
    } catch {
      res
        .status(503)
        .json({ error: nativeApproval || row?.native
          ? "Pi host verification failed. Check the SSH credentials, verified host key, UID and the Pi installation. A worker-only login cannot start normal Pi sessions."
          : "Host operation failed. Check the SSH credentials, verified host key, UID and PiBar worker." });
    }
  });
  router.get("/access", requireAdmin, (_req, res) => {
    res.json({
      ...access.state,
      dev: runtime.dev,
      hostRequests: store.hostRequests.list(),
      pushoverAvailable: !!notify,
      users: [...store.users.values()].map(({ id, username }) => ({ id, username, pushover: store.pushover.has(id) })),
    });
  });
  router.post("/access/pushover/:id", requireAdmin, (req, res) => {
    const id = req.params.id ?? "";
    if (!store.users.has(id)) return res.sendStatus(404);
    const b: unknown = req.body;
    if (!isRecord(b)) return res.sendStatus(400);
    if (b.action === "test") {
      if (!notify || !store.pushover.has(id)) return res.sendStatus(400);
      void store.pushover.send(id, "test", notify).then((ok) => res.status(ok ? 200 : 502).json({ ok }));
      return;
    }
    if (b.action === "remove") store.pushover.set(id);
    else if (b.action === "save" && validKey(b.key)) store.pushover.set(id, b.key);
    else return res.sendStatus(400);
    res.json({ ok: true });
  });
  const pair = (room: Room, a: string, b: string) => room.dm && room.members.includes(a) && room.members.includes(b);
  // Blind request: the response must not tell the sender whether a login exists.
  router.post("/contacts", (req, res) => {
    const body: unknown = req.body;
    if (!isRecord(body) || typeof body.username !== "string" || !body.username.trim() || body.username.length > 128)
      return res.sendStatus(400);
    const from = req.authUser!.id,
      to = store.findUserByName(body.username.trim())?.id;
    const { requests, rooms } = access.state;
    if (
      to &&
      from !== to &&
      !rooms.some((r) => pair(r, from, to)) &&
      requests.filter((c) => c.from === from).length < 20 &&
      !requests.some((c) => c.from === from && c.to === to)
    )
      access.request({ from, to, id: randomUUID() });
    res.status(202).json({ ok: true });
  });
  router.post("/access/contacts", requireAdmin, (req, res) => {
    const body: unknown = req.body;
    if (!isRecord(body) || typeof body.approve !== "boolean") return res.sendStatus(400);
    const contact = access.state.requests.find((c) => c.id === body.id);
    if (!contact) return res.sendStatus(404);
    const { from, to } = contact,
      members = [from, to];
    const rooms = [...access.state.rooms];
    if (body.approve) {
      if (!members.every((id) => store.users.has(id))) return res.sendStatus(404);
      if (!rooms.some((r) => pair(r, from, to)))
        rooms.push({
          name: "DM",
          members,
          id: randomUUID(),
          dm: true,
          aiMode: "off",
          policy: { ...defaults(), ai: "mention" },
        });
    }
    const requests = access.state.requests.filter(
      (c) => c.id !== contact.id && !(body.approve && c.from === to && c.to === from),
    );
    access.save({ ...access.state, rooms, requests });
    res.json({ ok: true });
  });
  router.put("/access/users/:id", requireAdmin, (req, res) => {
    const item = req.body as unknown;
    if (!validIdentity(item) || item.userId !== req.params.id || !store.users.has(item.userId)) {
      const local = isRecord(item) && isRecord(item.local) ? item.local : undefined;
      const error = local && localAccountError(local.login, local.uid);
      return res.status(400).json({ error: error ?? "Invalid user or permissions" });
    }
    const identities = access.state.identities.filter((i) => i.userId !== item.userId);
    if (
      item.local &&
      identities.some((i) => i.local && (i.local.uid === item.local?.uid || i.local.login === item.local?.login))
    )
      return res.status(409).json({ error: localAccountConflict });
    access.save({ ...access.state, identities: [...identities, item] });
    res.json({ ok: true });
  });
  router.post("/access/rooms", requireAdmin, (req, res) => {
    const body: unknown = req.body;
    if (!isRecord(body)) return res.sendStatus(400);
    const room = { ...body, id: body.id ?? randomUUID() };
    if (!validRoom(room) || !room.members.every((id) => store.users.has(id))) return res.sendStatus(400);
    const previous = access.state.rooms.find((r) => r.id === room.id);
    if (body.id !== undefined && !previous) return res.sendStatus(404);
    // Never repurpose a DM or swap its participants, even through the generic editor.
    if (
      previous &&
      (previous.dm !== room.dm || (room.dm && !previous.members.every((id) => room.members.includes(id))))
    )
      return res.sendStatus(409);
    if (room.dm && access.state.rooms.some((r) => r.id !== room.id && pair(r, room.members[0]!, room.members[1]!)))
      return res.sendStatus(409);
    // Editing grants must not undo a participant's simultaneous switch to AI off.
    if (previous) room.aiMode = activeMode(previous, room.policy.ai);
    else if (room.dm) room.aiMode = "off";
    const requests = access.state.requests.filter((c) => !pair(room, c.from, c.to));
    access.save({ ...access.state, requests, rooms: [...access.state.rooms.filter((r) => r.id !== room.id), room] });
    res.json(room);
  });
  router.delete("/access/rooms/:id", requireAdmin, (req, res) => {
    access.save({ ...access.state, rooms: access.state.rooms.filter((r) => r.id !== req.params.id) });
    res.json({ ok: true });
  });
  const visible = (id: string) => access.state.rooms.filter((r) => r.members.includes(id));
  function view(room: Room, user: string, p = effective(room, access.state.identities)): VisibleRoom {
    const ai = activeMode(room, p.models.length ? p.ai : "off");
    return {
      id: room.id,
      name: room.dm ? (store.users.get(room.members.find((id) => id !== user)!)?.username ?? "DM") : room.name,
      folder: room.folder,
      dm: room.dm,
      experts: room.experts,
      project: room.project,
      ai,
      voice: !!runtime.transcribe && p.voice,
      attachments: p.attachments,
      models: ai === "off" ? [] : p.models.map((role) => ({ role, id: role === "prod" ? "code-vt" : runtime.dev })),
    };
  }
  router.get("/", (req, res) => {
    res.json(visible(req.authUser!.id).map((room) => view(room, req.authUser!.id)));
  });
  // Shared rooms never use the owner’s private SSH credentials.
  function sessionPolicy(room: Room, workspace: boolean) {
    const policy = effective(room, access.state.identities);
    const offline = workspace && room.members.length > 1 && runtime.configured === false;
    if (offline) policy.models = [];
    return { policy, offline };
  }
  router.get("/:id", (req, res) => {
    const ws = workspaces.resolve(req.authUser!.id, req.params.id!, access.state);
    const room = ws?.room ?? visible(req.authUser!.id).find((r) => r.id === req.params.id);
    if (!room) return res.sendStatus(404);
    const user = req.authUser!.id;
    const { policy, offline } = sessionPolicy(room, !!ws);
    const unavailable = !!ws && !hosts.resolve(ws.owner, ws.grantId);
    if (unavailable) policy.models = [];
    res.json({
      ...view(room, user, policy),
      workspace: ws
        ? {
            offline,
            readOnly: unavailable || ws.role === "read",
            shared: room.members.length > 1,
            audience: audience(room, ws.grantId),
          }
        : undefined,
      aiLimit: policy.models.length ? policy.ai : "off",
      ...conversation(access.read(room), user, (id) =>
        room.members.includes(id) ? store.users.get(id)?.username : undefined,
      ),
    });
  });
  router.post("/:id/:action", async (req, res) => {
    const user = req.authUser!;
    const ws = workspaces.resolve(user.id, req.params.id!, access.state);
    const binding = ws && hosts.resolve(ws.owner, ws.grantId);
    if (ws && (!binding || ws.role === "read")) return res.sendStatus(403);
    const room = ws?.room ?? visible(user.id).find((r) => r.id === req.params.id);
    if (!room) return res.sendStatus(404);
    const { policy: p } = sessionPolicy(room, !!ws);
    const personal = ws?.role === "owner" && room.members.length === 1;
    const hostScope = personal ? binding!.g.id : undefined;
    const body: unknown = req.body;
    if (!isRecord(body)) return res.sendStatus(400);
    if (ws && body.audience !== audience(room, ws.grantId)) return res.sendStatus(409);
    if (running.has(room.id) || running.size >= 3) return res.sendStatus(409);
    if (req.params.action === "ai") {
      const mode = modes.find((m) => m === body.mode);
      if (!mode) return res.sendStatus(400);
      if (modes.indexOf(mode) > modes.indexOf(p.ai) || (mode !== "off" && !p.models.length)) return res.sendStatus(403);
      try {
        if (ws) workspaces.setMode(room.id, mode);
        else access.setMode(room, mode);
      } catch {
        return res.sendStatus(503);
      }
      return res.json({ ok: true });
    }
    const job = new AbortController();
    const current = () => {
      if (job.signal.aborted || store.userForToken(req.authToken!) !== user) return false;
      if (!ws) return access.state.rooms.includes(room);
      const fresh = workspaces.resolve(user.id, room.id, access.state);
      const currentBinding = fresh && hosts.resolve(fresh.owner, fresh.grantId);
      return (
        !!fresh &&
        fresh.role !== "read" &&
        audience(fresh.room, fresh.grantId) === body.audience &&
        fresh.grantId === ws.grantId &&
        !!currentBinding &&
        currentBinding.request === binding?.request
      );
    };
    running.set(room.id, { job, current });
    const timeout = setTimeout(() => job.abort(), 125000);
    try {
      if (req.params.action === "voice") {
        if (!p.voice || !runtime.transcribe) return res.sendStatus(403);
        if (typeof body.audio !== "string" || body.audio.length > 2000000 || !/^[a-zA-Z0-9+/]+=*$/.test(body.audio))
          return res.sendStatus(400);
        const text = await runtime.transcribe(body.audio, job.signal);
        return current() ? res.json({ text }) : res.sendStatus(403);
      }
      const data = access.read(room);
      const ai = activeMode(room, p.models.length ? p.ai : "off");
      if (req.params.action !== "send") {
        const before = data.lines.length;
        // Project mode takes an explicit text snapshot, never notes from a hidden parent or operator host.
        if (ws && req.params.action === "thread" && body.action === "create" && body.mode === "project") {
          if (typeof body.project !== "string" || !body.project.trim() || body.project.length > 8000)
            return res.sendStatus(400);
          room.project = body.project;
        }
        const status = change(data, room, user.id, req.params.action!, body);
        if (status !== 200) return res.sendStatus(status);
        if (personal && req.params.action === "thread" && body.action === "create")
          data.threads.at(-1)!.hostScope = hostScope;
        if (ai === "off") for (const line of data.lines.slice(before)) line.noAI = true;
        access.store(room, data);
        return res.json({
          ok: true,
          id: req.params.action === "thread" && body.action === "create" ? data.threads.at(-1)?.id : undefined,
        });
      }
      if (
        Object.keys(body).some((k) => !["text", "model", "attachment", "thread", "expectedAi", "audience"].includes(k))
      )
        return res.sendStatus(400);
      if (typeof body.text !== "string" || !body.text.trim() || body.text.length > 16000) return res.sendStatus(400);
      const topic = data.threads.find((t) => t.id === body.thread && !t.archived);
      if (body.thread !== undefined && !topic) return res.sendStatus(404);
      // Do not hand a draft to AI when another member switched it on since the last poll.
      if (body.expectedAi !== undefined && body.expectedAi !== ai) return res.sendStatus(409);
      const intent = invocation(body.text, room.experts, ai !== "off");
      if (!intent || (intent.privateTurn && ai === "off")) return res.sendStatus(403);
      let text = intent.prompt;
      if (body.attachment !== undefined) {
        if (!p.attachments) return res.sendStatus(403);
        if (typeof body.attachment !== "string" || body.attachment.length > 32000) return res.sendStatus(400);
        text += `\n\n---\n${body.attachment}`;
      }
      const ask = ai === "always" || (ai === "mention" && intent.requested);
      const model = view(room, user.id, p).models.find(
        (m) => m.role === (body.model === undefined ? p.models[0] : body.model),
      );
      if ((ask || body.model !== undefined) && !model) return res.sendStatus(403);
      const scope = {
        hostScope,
        thread: topic?.id,
        owner: intent.privateTurn ? user.id : undefined,
        noAI: ai === "off" ? true : undefined,
      };
      const lines: Line[] = [{ id: randomUUID(), ...scope, role: "user", author: user.id, text }];
      if (ask && model) {
        const mcpUrl = p.tools.includes("lookup") ? runtime.lookup?.[user.id] : undefined;
        const tools = p.tools.filter((t) => t !== "lookup" || mcpUrl);
        const history = context(data, topic, hostScope);
        const turn: Turn = {
          roomId: room.id,
          history,
          prompt: text,
          speaker: intent.speaker,
          modelId: model.id,
          tools,
          mcpUrl,
        };
        if (personal) turn.instructions = store.profiles.instructions(user.id);
        // Private turns only run on the immutable grant. No operator/service fallback.
        const answer = personal
          ? await binding!.runtime.answer(
              binding!.profile,
              {
                roomId: turn.roomId,
                prompt: text,
                modelId: model.id,
                history: history.map(({ role, text }) => ({ role, text })),
                instructions: turn.instructions,
                speaker: intent.speaker,
                tools: tools.filter((t) => t === "clock"),
              },
              job.signal,
            )
          : await runtime.answer(turn, job.signal);
        lines.push({
          id: randomUUID(),
          ...scope,
          speaker: intent.speaker,
          role: "assistant",
          author: "",
          text: answer,
        });
      }
      if (!current()) return res.sendStatus(403);
      data.lines.push(...lines);
      access.store(room, data);
      // One alert per committed human DM, never for a private turn, AI reply or room action.
      if (room.dm && !intent.privateTurn && notify) {
        const recipient = room.members.find((id) => id !== user.id);
        if (recipient && store.pushover.has(recipient))
          void store.pushover.send(recipient, "dm", notify).then((ok) => {
            if (!ok) console.warn("[pibar] Pushover delivery failed");
          });
      }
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
