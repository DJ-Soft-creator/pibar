import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import express from "express";
import type { DelegatedRuntime, Grant, GrantView, Profile, FileAction } from "./delegationTypes.js";
import type { Store } from "./store.js";
import type { HostRequest } from "./roomTypes.js";
import { isRecord } from "./validation.js";
import { userHostFingerprint, userHostId } from "./userHosts.js";

// A profile is a dedicated OS identity, not a reusable operator connection.
// Keep the owner lock after revocation: reassignment could expose an old home.
type Binding = Grant & { retired?: boolean; subject: string };
function fileRole(v: unknown): v is GrantView["files"] {
  return v === "none" || v === "read" || v === "write";
}
function valid(b: unknown): b is Binding {
  return (
    isRecord(b) &&
    [b.id, b.userId, b.profile, b.fingerprint, b.name, b.subject].every((x) => typeof x === "string" && x.length > 0) &&
    fileRole(b.files) &&
    (b.requestId === undefined || typeof b.requestId === "string") &&
    (b.retired === undefined || b.retired === true)
  );
}
function subject(p: Profile) {
  return p.subject ?? JSON.stringify([p.address, p.port, p.uid]);
}
export class HostGrants {
  private path: string;
  private rows: Binding[] = [];
  private listeners = new Set<() => void>();
  constructor(dir: string) {
    this.path = join(dir, "delegation.json");
    if (!existsSync(this.path)) return;
    const data: unknown = JSON.parse(readFileSync(this.path, "utf8"));
    if (!Array.isArray(data) || !data.every(valid) || new Set(data.map((r) => r.id)).size !== data.length)
      throw Error("Invalid delegation store");
    this.rows = data;
  }
  onChange(fn: () => void) {
    this.listeners.add(fn);
  }
  private save(rows: Binding[]) {
    const tmp = this.path + "." + randomUUID() + ".tmp";
    try {
      writeFileSync(tmp, JSON.stringify(rows), { flag: "wx", mode: 0o600 });
      renameSync(tmp, this.path);
      this.rows = rows;
    } finally {
      rmSync(tmp, { force: true });
    }
    for (const fn of this.listeners) fn();
  }
  active(userId?: string) {
    return this.rows.filter((g) => !g.retired && (userId === undefined || g.userId === userId));
  }
  retire(predicate: (g: Grant) => boolean) {
    if (!this.active().some(predicate)) return false;
    this.save(this.rows.map((g) => (predicate(g) ? { ...g, retired: true } : g)));
    return true;
  }
  available(p: Profile, userId: string) {
    return !this.rows.some(
      (g) => (g.profile === p.id || g.subject === subject(p)) && (!g.retired || g.userId !== userId),
    );
  }
  assign(p: Profile, userId: string, files: GrantView["files"], requestId?: string) {
    if (!this.available(p, userId)) return false;
    this.save([
      ...this.rows,
      {
        id: randomUUID(),
        profile: p.id,
        subject: subject(p),
        fingerprint: p.fingerprint,
        userId,
        name: p.name,
        files,
        requestId,
      },
    ]);
    return true;
  }
  /** Grant for a user-supplied host whose request the admin approved. The secret stays in host-secrets.json. */
  assignUserHost(r: HostRequest) {
    if (r.status !== "approved" || this.rows.some((g) => g.requestId === r.id && !g.retired)) return false;
    this.save([
      ...this.rows,
      {
        id: randomUUID(),
        profile: userHostId(r.id),
        subject: JSON.stringify([r.address, r.port, r.login]),
        fingerprint: userHostFingerprint(r),
        userId: r.userId,
        name: r.name,
        files: "none",
        requestId: r.id,
      },
    ]);
    return true;
  }
  renameByRequest(requestId: string, name: string) {
    if (!this.active().some((g) => g.requestId === requestId)) return false;
    this.save(this.rows.map((g) => (g.requestId === requestId ? { ...g, name } : g)));
    return true;
  }
  setFilesByRequest(requestId: string, files: GrantView["files"]) {
    if (!this.active().some((g) => g.requestId === requestId)) return false;
    this.save(this.rows.map((g) => (g.requestId === requestId ? { ...g, files } : g)));
    return true;
  }
}
function fileAction(b: Record<string, unknown>): FileAction | undefined {
  const { action, name, data } = b,
    n = Object.keys(b).length;
  if (action === "list" && n === 2) return { action };
  if (
    typeof name !== "string" ||
    !name ||
    name !== name.trim() ||
    Buffer.byteLength(name) > 150 ||
    name.startsWith(".") ||
    name.endsWith(".") ||
    /[\p{C}\p{Zl}\p{Zp}<>:"/\\|?*]/u.test(name)
  )
    return;
  if ((action === "download" || action === "delete") && n === 3) return { action, name };
  if (action === "upload" && n === 4 && typeof data === "string" && data.length <= 2796204) {
    const bytes = Buffer.from(data, "base64");
    if (bytes.length <= 2097152 && bytes.toString("base64") === data) return { action, name, data };
  }
}

/** Mounted after room authentication, never on the operator command bridge. */
export function delegation(
  store: Store,
  runtime: DelegatedRuntime,
  requireAdmin: express.RequestHandler,
  userHosts?: DelegatedRuntime,
) {
  const router = express.Router(),
    grants = store.grants;
  const allProfiles = () => [...runtime.profiles(), ...(userHosts?.profiles() ?? [])];
  function approved(p: Profile, userId: string, requestId?: string) {
    return (
      store.users.has(userId) &&
      (requestId === undefined ||
        store.hostRequests
          .list(userId)
          .some(
            (r) =>
              r.status === "approved" &&
              r.address === p.address &&
              r.port === p.port &&
              r.id === requestId &&
              (!r.login || r.login === p.login),
          ))
    );
  }
  function bindings(userId: string) {
    const mine = grants.active(userId);
    const profiles = mine.length ? allProfiles() : [];
    return mine.flatMap((g) => {
      const profile = profiles.find((p) => p.id === g.profile && p.fingerprint === g.fingerprint);
      return profile && approved(profile, userId, g.requestId) ? [{ g, profile }] : [];
    });
  }
  function resolve(userId: string, id?: string) {
    return id ? bindings(userId).find((x) => x.g.id === id) : undefined;
  }
  function view(userId: string): GrantView[] {
    return bindings(userId).map(({ g: { id, name, files } }) => ({ id, name, files }));
  }
  const plans = new Map<string, { key: string; confirmation: string; until: number }>();
  const jobs = new Map<AbortController, () => boolean>();
  function invalidate() {
    for (const [job, current] of jobs) if (!current()) job.abort();
  }
  grants.onChange(invalidate);
  store.onAuthChange(invalidate);
  const busy = new Set<string>();
  router.get("/delegation", requireAdmin, (_req, res) => {
    res.json({
      profiles: allProfiles().map(({ subject, ...profile }) => profile),
      grants: grants.active().map(({ subject, ...g }) => g),
    });
  });
  router.post("/delegation", requireAdmin, async (req, res) => {
    const b: unknown = req.body;
    if (!isRecord(b)) return res.sendStatus(400);
    const { action, userId, profile, fingerprint, requestId, files } = b;
    if (action === "revoke" && typeof b.id === "string" && Object.keys(b).length === 2) {
      if (!grants.retire((g) => g.id === b.id)) return res.sendStatus(404);
      return res.json({ ok: true });
    }
    if (
      (action !== "assign" && action !== "plan" && action !== "apply" && action !== "test") ||
      typeof userId !== "string" ||
      (requestId !== undefined && typeof requestId !== "string") ||
      Object.keys(b).some(
        (k) =>
          ![
            "action",
            "profile",
            "fingerprint",
            "userId",
            "requestId",
            ...(action === "assign" ? ["files"] : action === "apply" ? ["confirmation"] : []),
          ].includes(k),
      )
    )
      return res.sendStatus(400);
    const p = allProfiles().find((q) => q.id === profile && q.fingerprint === fingerprint);
    if (!p || !approved(p, userId, requestId)) return res.sendStatus(403);
    if (action === "assign" && !fileRole(files)) return res.sendStatus(400);
    if (action !== "test" && !grants.available(p, userId)) return res.sendStatus(409);
    if ((action === "plan" || action === "apply") && !p.provision) return res.sendStatus(403);
    if (busy.has(p.id)) return res.sendStatus(409);
    const actor = req.authUser!,
      token = req.authToken!;
    const key = JSON.stringify([token, userId, p.id, p.fingerprint, requestId]);
    if (action === "apply") {
      const plan = plans.get(actor.id);
      plans.delete(actor.id);
      if (!plan || plan.key !== key || plan.until < Date.now() || plan.confirmation !== b.confirmation)
        return res.sendStatus(409);
    }
    const job = new AbortController();
    const current = () =>
      !job.signal.aborted &&
      store.userForToken(token) === actor &&
      actor.role === "admin" &&
      approved(p, userId, requestId) &&
      allProfiles().some((q) => q.id === p.id && q.fingerprint === p.fingerprint);
    jobs.set(job, current);
    busy.add(p.id);
    try {
      if (action === "plan" || action === "apply") {
        const plan = await runtime.provision(p, action === "apply", job.signal);
        if (!current() || !plan.trim() || plan.length > 4096) return res.sendStatus(409);
        console.info("[pibar] host provisioning", action, actor.id, userId, p.id);
        if (action === "plan") {
          const confirmation = randomUUID();
          plans.set(actor.id, { confirmation, key, until: Date.now() + 120000 });
          return res.json({ ok: true, plan, confirmation });
        }
      } else {
        // Assignment never trusts an earlier browser test, nor a submitted address.
        await (userHosts && p.id.startsWith("user-") ? userHosts : runtime).test(p, job.signal);
        if (!current()) return res.sendStatus(409);
        if (action === "assign" && fileRole(files) && !grants.assign(p, userId, files, requestId))
          return res.sendStatus(409);
      }
      return res.json({ ok: true });
    } catch {
      return res.sendStatus(503);
    } finally {
      jobs.delete(job);
      busy.delete(p.id);
    }
  });
  router.post("/host-files", async (req, res) => {
    const b: unknown = req.body;
    if (!isRecord(b) || typeof b.grantId !== "string") return res.sendStatus(400);
    const user = req.authUser!,
      id = b.grantId;
    const binding = resolve(user.id, id);
    if (!binding || binding.g.files === "none") return res.sendStatus(403);
    const f = fileAction(b);
    if (!f) return res.sendStatus(400);
    if (binding.g.files !== "write" && (f.action === "upload" || f.action === "delete")) return res.sendStatus(403);
    if (jobs.size >= 8) return res.sendStatus(429);
    const job = new AbortController();
    const current = () => !job.signal.aborted && store.userForToken(req.authToken!) === user && !!resolve(user.id, id);
    jobs.set(job, current);
    try {
      const result = await runtime.files(binding.profile, f, job.signal, id);
      if (!current()) return res.sendStatus(403);
      return res.json(result);
    } catch {
      return res.sendStatus(503);
    } finally {
      jobs.delete(job);
    }
  });
  return { router, resolve, view, invalidate };
}
