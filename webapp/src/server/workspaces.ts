import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { GrantView } from "./delegationTypes.js";
import { modes, type Access, type Policy, type Room } from "./roomTypes.js";
import { isRecord } from "./validation.js";
import type { GrantRole, WorkspaceAction, WorkspaceItem, WorkspaceRole, WorkspaceView } from "./workspaceTypes.js";

type Users = ReadonlyMap<string, { username: string }>;
type Mark = Pick<WorkspaceItem, "pinned" | "archived" | "color" | "reminder">;
interface Entry extends Pick<WorkspaceItem, "id" | "kind" | "name" | "parent" | "day" | "grantId"> {
  owner: string;
  aiMode?: Policy["ai"];
  grants: { userId: string; role: GrantRole; dm: string }[];
  marks: (Mark & { userId: string })[];
}
type Index = Map<string, Entry>;
const rank = { read: 1, write: 2, edit: 3, manage: 4, owner: 5 };
const maxItems = 2000,
  maxTotal = 20_000,
  maxRelations = 100_000,
  maxDepth = 16,
  maxMembers = 100;

// Bound the aggregate index too: many participants can mark the same tree.
function withinBudget(index: Index) {
  let count = 0;
  for (const e of index.values()) {
    count += e.grants.length + e.marks.length;
    if (count > maxRelations) return false;
  }
  return true;
}

function only(value: Record<string, unknown>, ...keys: string[]) {
  return Object.keys(value).every((key) => keys.includes(key));
}
function uuid(x: unknown): x is string {
  return typeof x === "string" && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x);
}
function label(x: unknown, limit: number) {
  return typeof x === "string" && x.length <= limit && !!x.trim() && !/\p{Cc}/u.test(x);
}
function day(x: unknown) {
  if (typeof x !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(x) || x.startsWith("0000")) return false;
  const date = new Date(x);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === x;
}
function kind(x: unknown) {
  return x === "folder" || x === "project" || x === "session";
}
function grantRole(x: unknown) {
  return x === "read" || x === "write" || x === "edit" || x === "manage";
}
function validMark(m: Record<string, unknown>) {
  return (
    (m.pinned === undefined || typeof m.pinned === "boolean") &&
    (m.archived === undefined || typeof m.archived === "boolean") &&
    (m.color === undefined || m.color === "" || (typeof m.color === "string" && /^#[0-9a-f]{6}$/i.test(m.color))) &&
    (m.reminder === undefined ||
      (typeof m.reminder === "number" && Number.isSafeInteger(m.reminder) && m.reminder >= 0 && m.reminder <= 8.64e15))
  );
}
function validAction(b: unknown): b is WorkspaceAction {
  if (!isRecord(b) || (Object.getPrototypeOf(b) !== Object.prototype && Object.getPrototypeOf(b) !== null))
    return false;
  if (b.action === "create")
    return (
      only(b, "action", "kind", "name", "parent", "confirmShare", "grantId") &&
      label(b.grantId, 128) &&
      (b.confirmShare === undefined || typeof b.confirmShare === "boolean") &&
      kind(b.kind) &&
      label(b.name, 80) &&
      (b.parent === undefined || uuid(b.parent))
    );
  if (b.action === "journal") return only(b, "action", "day", "grantId") && label(b.grantId, 128) && day(b.day);
  if (!uuid(b.id)) return false;
  switch (b.action) {
    case "migrate":
      return (
        only(b, "action", "id", "grantId", "confirm", "replace") &&
        (b.replace === undefined || label(b.replace, 128)) &&
        label(b.grantId, 128) &&
        b.confirm === true
      );
    case "rename":
      return only(b, "action", "id", "name") && label(b.name, 80);
    case "move":
      return (
        only(b, "action", "id", "parent", "confirmShare") &&
        (b.parent === undefined || uuid(b.parent)) &&
        (b.confirmShare === undefined || typeof b.confirmShare === "boolean")
      );
    case "mark":
      return (
        only(b, "action", "id", "pinned", "archived", "color", "reminder") && Object.keys(b).length > 2 && validMark(b)
      );
    case "share":
      return (
        only(b, "action", "id", "userId", "role") && label(b.userId, 128) && (b.role === null || grantRole(b.role))
      );
    case "delete":
      return only(b, "action", "id");
    default:
      return false;
  }
}

function validEntry(e: unknown): e is Entry {
  return (
    isRecord(e) &&
    only(e, "id", "owner", "name", "kind", "parent", "day", "aiMode", "grants", "marks", "grantId") &&
    (e.grantId === undefined || label(e.grantId, 128)) &&
    uuid(e.id) &&
    label(e.owner, 128) &&
    label(e.name, 80) &&
    kind(e.kind) &&
    (e.parent === undefined || uuid(e.parent)) &&
    (e.aiMode === undefined || (e.kind === "session" && modes.some((mode) => mode === e.aiMode))) &&
    Array.isArray(e.grants) &&
    e.grants.length < maxMembers &&
    e.grants.every(
      (g) =>
        isRecord(g) &&
        only(g, "userId", "role", "dm") &&
        label(g.userId, 128) &&
        g.userId !== e.owner &&
        grantRole(g.role) &&
        label(g.dm, 128),
    ) &&
    new Set(e.grants.map((g) => g.userId)).size === e.grants.length &&
    (e.day === undefined || (e.kind === "session" && day(e.day) && !e.parent && !e.grants.length)) &&
    Array.isArray(e.marks) &&
    e.marks.length <= maxMembers &&
    e.marks.every(
      (m) =>
        isRecord(m) &&
        only(m, "userId", "pinned", "archived", "color", "reminder") &&
        label(m.userId, 128) &&
        validMark(m),
    ) &&
    new Set(e.marks.map((m) => m.userId)).size === e.marks.length
  );
}

// A grant belongs to the owner/recipient DM, not merely the pair of account IDs.
// A replacement DM cannot revive it even if the server stopped before prune().
type Contacts = Map<string, Map<string, string>>;
function contacts(access: Access): Contacts {
  const pairs: Contacts = new Map();
  function add(a: string, b: string, dm: string) {
    if (!pairs.has(a)) pairs.set(a, new Map());
    pairs.get(a)!.set(b, dm);
  }
  for (const { dm, members, id } of access.rooms) {
    if (dm !== true || members.length !== 2 || !label(id, 128)) continue;
    const [a, b] = members;
    if (a && b && a !== b) {
      add(a, b, id);
      add(b, a, id);
    }
  }
  return pairs;
}

// Only mutual contacts may be listed or acted on. Neither party can be their own contact.
function recipient(pairs: Contacts, users: Users, owner: string, actor: string, target: string) {
  if (users.has(target) && pairs.get(actor)?.has(target)) return pairs.get(owner)?.get(target);
}

// With no contact filter, validate the entire stored chain, including stale grants.
function rights(index: Index, entry: Entry, pairs?: Contacts) {
  const result = new Map<string, WorkspaceRole>([[entry.owner, "owner"]]);
  for (let depth = 1; depth <= maxDepth; depth++) {
    for (const { userId, role, dm } of entry.grants) {
      if (pairs && pairs.get(entry.owner)?.get(userId) !== dm) continue;
      const current = result.get(userId);
      if (!current || rank[role] > rank[current]) result.set(userId, role);
    }
    if (result.size > maxMembers) return;
    if (!entry.parent) return result;
    const parent = index.get(entry.parent);
    if (!parent || parent.owner !== entry.owner || parent.kind === "session") return;
    // Migration proceeds top-down; only unbound children may differ from their parent.
    if (entry.grantId && parent.grantId !== entry.grantId) return;
    entry = parent;
  }
}

function load(data: unknown): Index {
  const invalid = new Error("Invalid workspaces.json");
  if (!Array.isArray(data) || data.length > maxTotal || !data.every(validEntry)) throw invalid;
  const index: Index = new Map(data.map((e) => [e.id, e]));
  if (index.size !== data.length || !withinBudget(index)) throw invalid;
  const journals = new Set<string>();
  const counts = new Map<string, number>();
  for (const e of index.values()) {
    const readers = rights(index, e);
    const count = (counts.get(e.owner) ?? 0) + 1;
    if (!readers || count > maxItems || e.marks.some((m) => !readers.has(m.userId))) throw invalid;
    counts.set(e.owner, count);
    if (e.day) {
      const key = JSON.stringify([e.owner, e.grantId, e.day]);
      if (journals.has(key)) throw invalid;
      journals.add(key);
    }
  }
  return index;
}

export class Workspaces {
  private readonly path: string;
  private index: Index = new Map();

  constructor(private readonly dir: string) {
    this.path = join(dir, "workspaces.json");
    if (existsSync(this.path)) this.index = load(JSON.parse(readFileSync(this.path, "utf8")));
  }

  private save(next: Index) {
    const tmp = `${this.path}.${randomUUID()}.tmp`;
    try {
      writeFileSync(tmp, JSON.stringify([...next.values()]), { mode: 0o600, flag: "wx" });
      renameSync(tmp, this.path);
    } catch (error) {
      rmSync(tmp, { force: true });
      throw error;
    }
    const previous = this.index;
    this.index = next;
    for (const entry of previous.values()) {
      if (entry.kind === "session" && !next.has(entry.id))
        rmSync(join(this.dir, `room-${entry.id}.json`), { force: true });
    }
  }

  // Changing an ancestor can affect every descendant's room size and personal marks.
  private updateTree(next: Index, pairs?: Contacts) {
    for (const e of next.values()) {
      const readers = rights(next, e);
      if (!readers) return false;
      // A migrated ancestor may still have read-only legacy descendants.
      if (pairs && !e.grantId) {
        const before = rights(this.index, this.index.get(e.id)!, pairs)!;
        for (const [member, role] of rights(next, e, pairs)!) {
          const old = before.get(member);
          if (!old || rank[role] > rank[old]) return false;
        }
      }
      const marks = e.marks.filter((m) => readers.has(m.userId));
      if (marks.length !== e.marks.length) next.set(e.id, { ...e, marks });
    }
    this.save(next);
    return true;
  }

  view(user: string, access: Access, users: Users, grants: GrantView[]): WorkspaceView {
    const actor = users.get(user);
    if (!actor) return { username: "", items: [], grants: [] };
    const pairs = contacts(access);
    const visible = new Map<string, WorkspaceItem>();
    const choices = new Map<string, NonNullable<WorkspaceItem["contacts"]>>();
    for (const e of this.index.values()) {
      if (user !== e.owner && !pairs.get(user)?.has(e.owner)) continue;
      const owner = users.get(e.owner);
      const readers = rights(this.index, e, pairs)!;
      const role = readers.get(user);
      if (!role || !owner) continue;
      const item: WorkspaceItem = {
        id: e.id,
        ...(role === "owner" && e.grantId ? { grantId: e.grantId } : {}),
        kind: e.kind,
        name: e.name,
        ownerName: owner.username,
        role,
        shared: readers.size > 1,
      };
      if (e.day) item.day = e.day;
      const personal = e.marks.find((m) => m.userId === user);
      if (personal?.pinned) item.pinned = true;
      if (personal?.archived) item.archived = true;
      if (personal?.color) item.color = personal.color;
      if (personal?.reminder) item.reminder = personal.reminder;
      if (rank[role] >= rank.manage && !e.day) {
        if (!choices.has(e.owner)) {
          const allowed = [];
          for (const id of pairs.get(e.owner)?.keys() ?? []) {
            if (recipient(pairs, users, e.owner, user, id)) allowed.push({ id, username: users.get(id)!.username });
          }
          choices.set(e.owner, allowed);
        }
        item.contacts = choices.get(e.owner)!;
        item.grants = e.grants
          .filter((g) => recipient(pairs, users, e.owner, user, g.userId) === g.dm)
          .map(({ userId, role }) => ({ userId, role }));
      }
      visible.set(e.id, item);
    }
    // Parents can appear later after a move. Never disclose a hidden ancestor's ID.
    for (const item of visible.values()) {
      const parent = this.index.get(item.id)!.parent;
      if (parent && visible.has(parent)) item.parent = parent;
    }
    return {
      username: actor.username,
      items: [...visible.values()],
      grants: grants.map(({ id, name, files }) => ({ id, name, files })),
    };
  }

  resolve(
    user: string,
    id: string,
    access: Access,
  ): { room: Room; role: WorkspaceRole; owner: string; grantId?: string } | undefined {
    const entry = this.index.get(id);
    if (entry?.kind !== "session") return;
    const readers = rights(this.index, entry, contacts(access))!;
    const role = readers.get(user);
    if (!role) return;
    const room: Room = {
      id,
      name: entry.name,
      members: [...readers.keys()],
      experts: ["coach", "experte"],
      policy: {
        models: ["prod", "dev"],
        tools: ["clock", "lookup"],
        mcp: true,
        voice: true,
        attachments: true,
        ai: "always",
      },
      aiMode: entry.aiMode ?? "always",
    };
    return { room, role, owner: entry.owner, grantId: entry.grantId };
  }

  mutate(
    user: string,
    body: unknown,
    access: Access,
    users: Users,
    grants: GrantView[],
    ownerActive: (owner: string, grantId: string) => boolean = () => true,
  ): { status: number; id?: string } {
    if (!users.has(user) || !label(user, 128)) return { status: 403 };
    if (!validAction(body)) return { status: 400 };
    const active = (grantId: string) => grants.some((g) => g.id === grantId);
    if (body.action === "create" || body.action === "journal") {
      if (!active(body.grantId)) return { status: 403 };
      const owned = [...this.index.values()].filter((e) => e.owner === user);
      if (body.action === "journal") {
        const existing = owned.find((e) => e.day === body.day && e.grantId === body.grantId);
        if (existing) return { status: 200, id: existing.id };
      } else if (body.parent && this.index.get(body.parent)?.owner !== user) return { status: 404 };
      if (owned.length >= maxItems || this.index.size >= maxTotal) return { status: 413 };
      const id = randomUUID();
      const entry: Entry = {
        id,
        owner: user,
        grantId: body.grantId,
        grants: [],
        marks: [],
        ...(body.action === "journal"
          ? { kind: "session" as const, day: body.day, name: `Journal ${body.day}` }
          : { kind: body.kind, name: body.name.trim(), parent: body.parent }),
      };
      const next = new Map(this.index).set(id, entry);
      const readers = rights(next, entry);
      if (!readers) return { status: 400 };
      if (body.action === "create" && readers.size > 1 && !body.confirmShare) return { status: 409 };
      this.save(next);
      return { status: 200, id };
    }

    const { id } = body;
    const entry = this.index.get(id);
    if (!entry || !users.has(entry.owner)) return { status: 404 };
    const pairs = contacts(access);
    const readers = rights(this.index, entry, pairs)!;
    const role = readers.get(user);
    if (!role) return { status: 404 };
    // Only the actor's active grants are supplied. The route checks the owner's
    // binding separately for delegated editors and managers.
    const cleanup = role === "owner" && (body.action === "delete" || (body.action === "share" && body.role === null));
    if (
      body.action !== "mark" &&
      body.action !== "migrate" &&
      !cleanup &&
      (!entry.grantId || (role === "owner" ? !active(entry.grantId) : !ownerActive(entry.owner, entry.grantId)))
    )
      return { status: 403 };
    const next = new Map(this.index);
    switch (body.action) {
      case "migrate":
        if (role !== "owner" || !active(body.grantId)) return { status: 403 };
        if (entry.grantId !== body.replace || (entry.parent && this.index.get(entry.parent)?.grantId !== body.grantId))
          return { status: 409 };
        if (entry.grantId) {
          if (active(entry.grantId) || entry.parent) return { status: 409 };
          // Replace an unavailable generation only with explicit owner confirmation.
          // Keep the hierarchy intact. Never implicitly migrate unbound descendants.
          for (const child of this.index.values()) {
            if (child.owner !== user || child.grantId !== entry.grantId) continue;
            let parent = child.parent;
            while (parent && parent !== id) parent = this.index.get(parent)?.parent;
            if (parent === id) next.set(child.id, { ...child, grantId: body.grantId });
          }
        }
        if (
          entry.day &&
          [...this.index.values()].some((e) => e.owner === user && e.grantId === body.grantId && e.day === entry.day)
        )
          return { status: 409 };
        next.set(id, { ...entry, grantId: body.grantId });
        break;
      case "rename":
        if (rank[role] < rank.edit) return { status: 403 };
        next.set(id, { ...entry, name: body.name.trim() });
        break;
      case "mark": {
        const marks = entry.marks.filter((m) => m.userId !== user);
        const old = entry.marks.find((m) => m.userId === user);
        const mark = {
          userId: user,
          pinned: body.pinned ?? old?.pinned,
          archived: body.archived ?? old?.archived,
          color: (body.color ?? old?.color) || undefined,
          reminder: (body.reminder ?? old?.reminder) || undefined,
        };
        if (mark.pinned || mark.archived || mark.color || mark.reminder) marks.push(mark);
        next.set(id, { ...entry, marks });
        break;
      }
      case "share": {
        const { userId } = body;
        const dm = recipient(pairs, users, entry.owner, user, userId);
        if (rank[role] < rank.manage || entry.day || !dm) return { status: 403 };
        const grants = entry.grants.filter((g) => g.userId !== userId);
        if (body.role) grants.push({ userId, role: body.role, dm });
        next.set(id, { ...entry, grants });
        break;
      }
      case "move": {
        if (role !== "owner" || entry.day) return { status: 403 };
        if (body.parent && this.index.get(body.parent)?.owner !== user) return { status: 404 };
        const moved = { ...entry, parent: body.parent };
        next.set(id, moved);
        const after = rights(next, moved, pairs);
        if (!after) return { status: 400 };
        // Descendants inherit at least these rights. An upgrade also needs consent.
        for (const [member, level] of after) {
          const before = readers.get(member);
          if ((!before || rank[level] > rank[before]) && !body.confirmShare) return { status: 409 };
        }
        break;
      }
      case "delete":
        if (role !== "owner") return { status: 403 };
        if ([...this.index.values()].some((e) => e.parent === id)) return { status: 409 };
        next.delete(id);
        break;
    }
    if ((body.action === "mark" || body.action === "share") && !withinBudget(next)) return { status: 413 };
    if (body.action === "move" || body.action === "share") {
      if (!this.updateTree(next, pairs)) return { status: 400 };
    } else this.save(next);
    return { status: 200, id };
  }

  setMode(id: string, mode: Policy["ai"]): void {
    const entry = this.index.get(id);
    if (entry?.kind !== "session" || !entry.grantId || !modes.includes(mode))
      throw new Error("Invalid workspace mode or session");
    this.save(new Map(this.index).set(id, { ...entry, aiMode: mode }));
  }

  removeUser(id: string): void {
    const next = new Map(this.index);
    for (const e of this.index.values()) {
      if (e.owner === id) next.delete(e.id);
      else
        next.set(e.id, {
          ...e,
          grants: e.grants.filter((g) => g.userId !== id),
          marks: e.marks.filter((m) => m.userId !== id),
        });
    }
    this.save(next);
  }

  prune(access: Access): void {
    const pairs = contacts(access);
    const next = new Map(this.index);
    let changed = false;
    for (const e of this.index.values()) {
      const grants = e.grants.filter((g) => pairs.get(e.owner)?.get(g.userId) === g.dm);
      if (grants.length !== e.grants.length) {
        next.set(e.id, { ...e, grants });
        changed = true;
      }
    }
    if (changed) this.updateTree(next);
  }
}
