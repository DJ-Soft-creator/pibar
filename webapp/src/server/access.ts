// Local accounts and protected Pi sessions. No host paths, host credentials or legacy metadata here.
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isRecord } from "./validation.js";

import {
  localAccountError,
  modes,
  roles,
  tools,
  defaults,
  type Access,
  type Policy,
  type Identity,
  type Room,
  type Line,
  type Transcript,
  type Contact,
} from "./roomTypes.js";
export * from "./roomTypes.js";

function list<T extends string>(x: unknown, allowed: readonly T[]): x is T[] {
  return (
    Array.isArray(x) &&
    x.length <= allowed.length &&
    new Set(x).size === x.length &&
    x.every((v) => allowed.includes(v))
  );
}
export function validPolicy(p: unknown): p is Policy {
  return (
    isRecord(p) &&
    Object.keys(p).length === 6 &&
    list(p.models, roles) &&
    list(p.tools, tools) &&
    typeof p.voice === "boolean" &&
    typeof p.attachments === "boolean" &&
    typeof p.mcp === "boolean" &&
    modes.some((m) => m === p.ai)
  );
}
/** Everyone shares the transcript. Even the admin cannot run with a wider policy in this room. */
export function effective(room: Room, identities: Identity[]): Policy {
  const all = [room.policy, ...room.members.map((id) => identities.find((x) => x.userId === id)?.policy ?? defaults())];
  const mcp = all.every((p) => p.mcp);
  return {
    models: roles.filter((m) => all.every((p) => p.models.includes(m))),
    tools: tools.filter((t) => (t !== "lookup" || mcp) && all.every((p) => p.tools.includes(t))),
    voice: all.every((p) => p.voice),
    attachments: all.every((p) => p.attachments),
    mcp,
    ai: modes[Math.min(...all.map((p) => modes.indexOf(p.ai)))]!,
  };
}
export function validIdentity(x: unknown): x is Identity {
  if (
    !isRecord(x) ||
    Object.keys(x).some((k) => !["userId", "local", "policy"].includes(k)) ||
    typeof x.userId !== "string" ||
    !validPolicy(x.policy)
  )
    return false;
  const l = x.local;
  return l === undefined || (isRecord(l) && Object.keys(l).length === 2 && !localAccountError(l.login, l.uid));
}
export function validRoom(x: unknown): x is Room {
  return (
    isRecord(x) &&
    Object.keys(x).every((k) =>
      ["id", "name", "members", "policy", "folder", "dm", "project", "experts", "aiMode"].includes(k),
    ) &&
    (x.aiMode === undefined || modes.some((m) => m === x.aiMode)) &&
    (x.folder === undefined || (typeof x.folder === "string" && x.folder.length <= 80)) &&
    (x.project === undefined || (typeof x.project === "string" && x.project.length <= 8000)) &&
    (x.experts === undefined ||
      (Array.isArray(x.experts) &&
        x.experts.length <= 2 &&
        x.experts.every((e) => e === "coach" || e === "experte"))) &&
    (x.dm === undefined || (x.dm === true && Array.isArray(x.members) && x.members.length === 2)) &&
    typeof x.id === "string" &&
    /^[a-f0-9-]{36}$/.test(x.id) &&
    typeof x.name === "string" &&
    !!x.name.trim() &&
    x.name.length <= 80 &&
    Array.isArray(x.members) &&
    x.members.length > 0 &&
    x.members.length <= 100 &&
    x.members.every((id) => typeof id === "string" && id.length > 0) &&
    new Set(x.members).size === x.members.length &&
    validPolicy(x.policy)
  );
}
function write(path: string, value: unknown) {
  const tmp = `${path}.${randomUUID()}.tmp`;
  writeFileSync(tmp, JSON.stringify(value), { mode: 0o600, flag: "wx" });
  renameSync(tmp, path);
}
export class AccessStore {
  private readonly path: string;
  private readonly listeners = new Set<() => void>();
  private current: Access = { identities: [], rooms: [], requests: [] };
  get state() {
    return this.current;
  }
  constructor(private readonly dir: string) {
    this.path = join(dir, "access.json");
    if (!existsSync(this.path)) return;
    const data: unknown = JSON.parse(readFileSync(this.path, "utf8"));
    if (
      !isRecord(data) ||
      (data.requests !== undefined &&
        (!Array.isArray(data.requests) ||
          !data.requests.every(
            (c) => isRecord(c) && typeof c.id === "string" && typeof c.from === "string" && typeof c.to === "string",
          ))) ||
      !Array.isArray(data.identities) ||
      !data.identities.every(validIdentity) ||
      !Array.isArray(data.rooms) ||
      !data.rooms.every(validRoom) ||
      new Set(data.identities.map((i) => i.userId)).size !== data.identities.length ||
      new Set(data.rooms.map((r) => r.id)).size !== data.rooms.length
    )
      throw new Error("Invalid access.json");
    this.current = { identities: data.identities, rooms: data.rooms, requests: data.requests ?? [] };
  }
  // Contact requests grant nothing; they must not cancel other people's running turns.
  request(contact: Contact) {
    const next = { ...this.current, requests: [...this.current.requests, contact] };
    write(this.path, next);
    this.current = next;
  }
  // The caller holds this room's turn lock. No grant changes or cancellation in other rooms.
  setMode(room: Room, aiMode: Policy["ai"]) {
    const next = { ...this.current, rooms: this.current.rooms.map((r) => (r === room ? { ...room, aiMode } : r)) };
    write(this.path, next);
    this.current = next;
  }
  save(next: Access) {
    write(this.path, next);
    const previous = this.current;
    this.current = next;
    for (const listener of this.listeners) listener();
    // IDs are generated by the server, validated at load, and never reused.
    for (const room of previous.rooms)
      if (!next.rooms.some((r) => r.id === room.id)) rmSync(join(this.dir, `room-${room.id}.json`), { force: true });
  }
  onChange(listener: () => void) {
    this.listeners.add(listener);
  }
  removeUser(id: string) {
    const identities = this.current.identities.filter((i) => i.userId !== id);
    const rooms = this.current.rooms
      .map((r) => ({ ...r, members: r.members.filter((m) => m !== id) }))
      .filter((r) => (r.dm ? r.members.length === 2 : r.members.length));
    const requests = this.current.requests.filter((c) => c.from !== id && c.to !== id);
    this.save({ identities, rooms, requests });
  }
  history(room: Room): Line[] {
    return this.read(room).lines;
  }
  read(room: Room): Transcript {
    const file = join(this.dir, `room-${room.id}.json`);
    const data: Transcript | Line[] = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : [];
    // 2.3 stored an append-only array. Stable IDs even before the first write.
    if (Array.isArray(data))
      return { lines: data.map((line, i) => ({ ...line, id: "legacy-" + i })), threads: [], todos: [] };
    return data;
  }
  store(room: Room, next: Transcript) {
    if (JSON.stringify(next).length > 2_000_000) throw new Error("Session full");
    write(join(this.dir, `room-${room.id}.json`), next);
  }
}
