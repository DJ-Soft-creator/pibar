// Organisation of the session list, one per user (UserMetaStores: DATA_DIR/meta/<user id>.json) and synced with that
// user's desktop apps: session metadata (name, colour, pin, group, model choice … – SessionMeta of src/shared/api.ts),
// groups, projects, the look of the list's folders and the places of the hosts. The older shared DATA_DIR/meta.json is only read: it seeds every user's own file once.
// Every entry carries `updatedAt` (ms); a deleted entry stays as a tombstone, so a sync can tell "deleted" from
// "never seen". Merging two states: per entry the newer one wins (last writer wins).
//
// Keys of session entries are "<webapp host id>|<session file path>". The desktop uses its own host ids; the sync
// (task D2) maps them with mapDesktopHost.
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import type { HostRecord } from "./hosts.js";
import { isRecord } from "./validation.js";

/** Session metadata as the desktop stores it (src/shared/api.ts SessionMeta); unknown fields are kept */
export type SessionMetaValue = Record<string, unknown>;

export interface GroupValue {
  id: string;
  name: string;
  color: string;
  collapsed: boolean;
  [k: string]: unknown;
}

export interface ProjectValue {
  id: string;
  name: string;
  hostId: string;
  dir: string;
  collapsed: boolean;
  [k: string]: unknown;
}

/** Colour and state of a project folder ("p:<name>") or host folder ("h:<name>"), ListFolder of src/shared/api.ts */
export interface FolderValue {
  id: string;
  color?: string;
  collapsed?: boolean;
  [k: string]: unknown;
}

/** Order and folder of a host in the user's list (HostPlace of src/shared/api.ts); id = webapp host id */
export interface PlaceValue {
  id: string;
  folder?: string;
  order?: number;
  [k: string]: unknown;
}

export interface Entry<T> {
  /** null = deleted (tombstone) */
  value: T | null;
  updatedAt: number;
}

export interface MetaState {
  sessions: Record<string, Entry<SessionMetaValue>>;
  groups: Record<string, Entry<GroupValue>>;
  projects: Record<string, Entry<ProjectValue>>;
  folders: Record<string, Entry<FolderValue>>;
  places: Record<string, Entry<PlaceValue>>;
}

/** What the client sees: only live entries */
export interface MetaView {
  sessionMeta: Record<string, SessionMetaValue>;
  groups: GroupValue[];
  projects: ProjectValue[];
  folders: FolderValue[];
  places: PlaceValue[];
}

export const emptyState = (): MetaState => ({ sessions: {}, groups: {}, projects: {}, folders: {}, places: {} });

/** "p:<name>" or "h:<name>" with a name */
export const isFolderId = (v: unknown): v is string => typeof v === "string" && /^[ph]:./.test(v);

/** Key of a session entry */
export const sessionKey = (hostId: string, path: string) => `${hostId}|${path}`;

/** Host id of a session key */
export const keyHost = (key: string) => key.slice(0, Math.max(0, key.indexOf("|")));

function isEntry(v: unknown): v is Entry<Record<string, unknown>> {
  return isRecord(v) && typeof v.updatedAt === "number" && (v.value === null || isRecord(v.value));
}

function parseSection<T>(v: unknown): Record<string, Entry<T>> {
  const out: Record<string, Entry<T>> = {};
  if (!isRecord(v)) return out;
  for (const [k, e] of Object.entries(v)) if (isEntry(e)) out[k] = e as Entry<T>;
  return out;
}

export function parseState(v: unknown): MetaState {
  if (!isRecord(v)) return emptyState();
  return {
    sessions: parseSection(v.sessions),
    groups: parseSection(v.groups),
    projects: parseSection(v.projects),
    folders: parseSection(v.folders),
    places: parseSection(v.places),
  };
}

/** Merge `incoming` into `base`: per entry the newer `updatedAt` wins (ties keep base). Returns whether base changed. */
export function mergeState(base: MetaState, incoming: MetaState): boolean {
  let changed = false;
  for (const section of ["sessions", "groups", "projects", "folders", "places"] as const) {
    const target = base[section] as Record<string, Entry<unknown>>;
    for (const [k, e] of Object.entries(incoming[section] as Record<string, Entry<unknown>>)) {
      const cur = target[k];
      if (!cur || e.updatedAt > cur.updatedAt) {
        target[k] = e;
        changed = true;
      }
    }
  }
  return changed;
}

/**
 * The webapp host of a desktop host: same name (case-insensitive), or the same SSH address ("user@target:port",
 * "user@target" or "target"). null = no match (entries of that host are not synced).
 */
export function mapDesktopHost(
  desktop: { name: string; address: string },
  hosts: Pick<HostRecord, "id" | "name" | "sshTarget" | "sshUser" | "sshPort">[],
): string | null {
  const name = desktop.name.trim().toLowerCase();
  const byName = hosts.find((h) => h.name.trim().toLowerCase() === name);
  if (byName) return byName.id;
  const addr = desktop.address.trim().toLowerCase();
  if (!addr) return null;
  const forms = (h: (typeof hosts)[number]) => {
    const t = h.sshTarget.toLowerCase();
    const u = h.sshUser ? `${h.sshUser.toLowerCase()}@` : "";
    const p = h.sshPort ? `:${h.sshPort}` : "";
    return [`${u}${t}${p}`, `${u}${t}`, t];
  };
  return hosts.find((h) => forms(h).includes(addr))?.id ?? null;
}

export class MetaStore {
  state: MetaState = emptyState();
  private readonly file: string;
  private listeners = new Set<() => void>();

  /** `dataDir/meta.json`, or the given file (a user's own store) */
  constructor(dataDir: string, file = join(dataDir, "meta.json")) {
    this.file = file;
    mkdirSync(dirname(file), { recursive: true });
    if (existsSync(this.file)) {
      try {
        this.state = parseState(JSON.parse(readFileSync(this.file, "utf8")));
      } catch (err) {
        throw new Error(`Corrupt meta file: ${this.file}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  get exists(): boolean {
    return existsSync(this.file);
  }

  /** Called after every change (WebSocket broadcast "meta/updated") */
  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  save() {
    const tmp = `${this.file}.${randomUUID()}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.state), { encoding: "utf8", mode: 0o644 });
    renameSync(tmp, this.file);
    for (const fn of this.listeners) fn();
  }

  /** Live entries, filtered to the hosts a user may use (groups and folders belong to no host) */
  view(canUse: (hostId: string) => boolean): MetaView {
    const sessionMeta: Record<string, SessionMetaValue> = {};
    for (const [k, e] of Object.entries(this.state.sessions)) if (e.value && canUse(keyHost(k))) sessionMeta[k] = e.value;
    const groups = Object.values(this.state.groups)
      .map((e) => e.value)
      .filter((g): g is GroupValue => g !== null);
    const projects = Object.values(this.state.projects)
      .map((e) => e.value)
      .filter((p): p is ProjectValue => p !== null && canUse(p.hostId));
    const folders = Object.values(this.state.folders)
      .map((e) => e.value)
      .filter((f): f is FolderValue => f !== null);
    const places = Object.values(this.state.places)
      .map((e) => e.value)
      .filter((p): p is PlaceValue => p !== null && canUse(p.id));
    return { sessionMeta, groups, projects, folders, places };
  }

  /** Replace the metadata of a session (null or {} deletes it) */
  setSession(key: string, value: SessionMetaValue | null, now = Date.now()) {
    const live = value && Object.keys(value).length > 0 ? value : null;
    this.state.sessions[key] = { value: live, updatedAt: now };
    this.save();
  }

  setGroup(id: string, value: GroupValue | null, now = Date.now()) {
    this.state.groups[id] = { value, updatedAt: now };
    if (value === null) {
      // sessions of a deleted group fall back to "no group"
      for (const [k, e] of Object.entries(this.state.sessions)) {
        if (e.value && e.value.group === id) {
          const { group: _g, ...rest } = e.value;
          this.state.sessions[k] = { value: Object.keys(rest).length ? rest : null, updatedAt: now };
        }
      }
    }
    this.save();
  }

  setProject(id: string, value: ProjectValue | null, now = Date.now()) {
    this.state.projects[id] = { value, updatedAt: now };
    this.save();
  }

  setFolder(id: string, value: FolderValue | null, now = Date.now()) {
    this.state.folders[id] = { value, updatedAt: now };
    this.save();
  }

  /** Several hosts at once: a move numbers all of them */
  setPlaces(values: PlaceValue[], now = Date.now()) {
    for (const value of values) this.state.places[value.id] = { value, updatedAt: now };
    this.save();
  }

  /** Merge another state (desktop sync); saves and notifies when something changed */
  merge(incoming: MetaState): boolean {
    const changed = mergeState(this.state, incoming);
    if (changed) this.save();
    return changed;
  }
}

/** File name of a user's store: user ids are UUIDs, anything else is cleaned so it cannot leave the folder */
export const userMetaFile = (dir: string, userId: string) => join(dir, `${userId.replace(/[^A-Za-z0-9_-]/g, "_")}.json`);

/**
 * The organisation of every user (DATA_DIR/meta/<user id>.json), opened on first use. A user without an own file
 * starts with a copy of the old shared meta.json (when there is one), so nobody loses names, groups or projects.
 */
export class UserMetaStores {
  private readonly dir: string;
  private readonly stores = new Map<string, MetaStore>();
  private listeners = new Set<(userId: string) => void>();

  constructor(
    dataDir: string,
    /** The old shared store (meta.json); null = start empty */
    private readonly legacy: MetaStore | null = null,
    namespace: "meta" | "native-meta" = "meta",
  ) {
    this.dir = join(dataDir, namespace);
    mkdirSync(this.dir, { recursive: true });
  }

  /** The store of a user */
  of(userId: string): MetaStore {
    let m = this.stores.get(userId);
    if (m) return m;
    const file = userMetaFile(this.dir, userId);
    const fresh = !existsSync(file);
    m = new MetaStore(this.dir, file);
    if (fresh && this.legacy?.exists) {
      m.state = parseState(JSON.parse(JSON.stringify(this.legacy.state)));
      m.save();
    }
    m.onChange(() => {
      for (const fn of this.listeners) fn(userId);
    });
    this.stores.set(userId, m);
    return m;
  }

  /** Called after every change of a user's store (WebSocket broadcast "meta/updated" to that user, reminders) */
  onChange(fn: (userId: string) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Forget a deleted user's store and its file */
  remove(userId: string) {
    this.stores.delete(userId);
    rmSync(userMetaFile(this.dir, userId), { force: true });
  }
}

/**
 * One-time import of the config the old config-exchange version received from the desktop (store.config): session
 * metadata, groups and projects with the desktop's host ids mapped to webapp hosts.
 */
export function importLegacyConfig(
  meta: MetaStore,
  payload: { sessions: { id: string; name: string; color: string; group?: string; pinned: boolean }[]; groups: { id: string; name: string; color: string; collapsed: boolean }[]; projects: { id: string; name: string; hostId: string; dir: string }[]; hosts?: { id: string; name: string; address: string }[] },
  receivedAt: string,
  hosts: HostRecord[],
) {
  const at = Date.parse(receivedAt) || Date.now();
  const map = new Map<string, string>();
  for (const dh of payload.hosts ?? []) {
    const id = mapDesktopHost(dh, hosts);
    if (id) map.set(dh.id, id);
  }
  const incoming = emptyState();
  for (const s of payload.sessions) {
    const bar = s.id.indexOf("|");
    const host = map.get(s.id.slice(0, bar));
    if (bar < 0 || !host) continue;
    const value: SessionMetaValue = {};
    if (s.name) value.name = s.name;
    if (s.color) value.color = s.color;
    if (s.group) value.group = s.group;
    if (s.pinned) value.pinned = true;
    if (Object.keys(value).length) incoming.sessions[sessionKey(host, s.id.slice(bar + 1))] = { value, updatedAt: at };
  }
  for (const g of payload.groups) incoming.groups[g.id] = { value: { ...g }, updatedAt: at };
  for (const p of payload.projects) {
    const host = map.get(p.hostId);
    if (host) incoming.projects[p.id] = { value: { ...p, hostId: host, collapsed: false }, updatedAt: at };
  }
  meta.merge(incoming);
  if (!meta.exists) meta.save();
}
