// Local accounts and protected Pi sessions. No host paths, host credentials or legacy metadata here.
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isRecord } from "./validation.js";

export const modes = ["off", "mention", "always"] as const;
export const roles = ["prod", "dev"] as const; // QS deliberately unbound
export const tools = ["clock", "lookup"] as const;
export interface Policy {
  models: (typeof roles)[number][];
  tools: (typeof tools)[number][];
  mcp: boolean;
  voice: boolean;
  attachments: boolean;
  ai: (typeof modes)[number];
}
export function defaults(): Policy {
  return { models: ["prod"], tools: [], mcp: false, voice: false, attachments: false, ai: "always" };
}
export interface Identity {
  userId: string;
  policy: Policy;
  // Optional external subject, never a login mechanism or the source of a grant.
  local?: { login: string; uid: number };
}
export interface Room {
  id: string;
  name: string;
  members: string[];
  policy: Policy;
}
export interface Access {
  identities: Identity[];
  rooms: Room[];
}
export interface Line {
  role: "user" | "assistant";
  text: string;
  author: string;
}
export interface VisibleRoom {
  id: string;
  name: string;
  ai: Policy["ai"];
  models: { role: Policy["models"][number]; id: string }[];
  voice: boolean;
  attachments: boolean;
}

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
  return (
    l === undefined ||
    (isRecord(l) &&
      Object.keys(l).length === 2 &&
      typeof l.login === "string" &&
      /^pibar_[a-z][a-z0-9_]{0,23}$/.test(l.login) &&
      typeof l.uid === "number" &&
      Number.isSafeInteger(l.uid) &&
      l.uid >= 1000 &&
      l.uid < 60000)
  );
}
export function validRoom(x: unknown): x is Room {
  return (
    isRecord(x) &&
    Object.keys(x).length === 4 &&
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
  private current: Access = { identities: [], rooms: [] };
  get state() {
    return this.current;
  }
  constructor(private readonly dir: string) {
    this.path = join(dir, "access.json");
    if (!existsSync(this.path)) return;
    const data: unknown = JSON.parse(readFileSync(this.path, "utf8"));
    if (
      !isRecord(data) ||
      !Array.isArray(data.identities) ||
      !data.identities.every(validIdentity) ||
      !Array.isArray(data.rooms) ||
      !data.rooms.every(validRoom) ||
      new Set(data.identities.map((i) => i.userId)).size !== data.identities.length ||
      new Set(data.rooms.map((r) => r.id)).size !== data.rooms.length
    )
      throw new Error("Invalid access.json");
    this.current = { identities: data.identities, rooms: data.rooms };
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
      .filter((r) => r.members.length);
    this.save({ identities, rooms });
  }
  history(room: Room): Line[] {
    const file = join(this.dir, `room-${room.id}.json`);
    return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : [];
  }
  append(room: Room, lines: Line[]) {
    const next = [...this.history(room), ...lines];
    if (JSON.stringify(next).length > 2_000_000) throw new Error("Session full");
    write(join(this.dir, `room-${room.id}.json`), next);
  }
}
