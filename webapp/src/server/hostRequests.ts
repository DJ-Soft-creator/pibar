import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { isIP } from "node:net";
import { join } from "node:path";
import type { HostRequest } from "./roomTypes.js";
import { isRecord } from "./validation.js";
import { materializeUserHost, validHostKey, validLogin, validSecret } from "./userHosts.js";

function validEndpoint(b: Record<string, unknown>) {
  const { name, address, port } = b;
  if (typeof name !== "string" || !name || name !== name.trim() || name.length > 80 || /\p{C}/u.test(name))
    return false;
  if (typeof port !== "number" || !Number.isInteger(port) || port < 1 || port > 65535) return false;
  if (typeof address !== "string" || !address || address.length > 253) return false;
  return (
    isIP(address) !== 0 ||
    (!/^[.0-9]+$/.test(address) &&
      address.split(".").every((part) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(part)))
  );
}

function validCredentials(b: Record<string, unknown>) {
  if (!validLogin(b.login)) return false;
  if (b.authType !== "password" && b.authType !== "key") return false;
  if (!validSecret(b.authType, b.secret)) return false;
  if (b.uid !== undefined && (!Number.isSafeInteger(b.uid) || (b.uid as number) < 501 || (b.uid as number) >= 60000))
    return false;
  if (b.hostKey !== undefined && !validHostKey(b.hostKey)) return false;
  return true;
}

function valid(v: unknown): v is HostRequest {
  if (!isRecord(v)) return false;
  const keys = Object.keys(v);
  if (!keys.every((k) => ["id", "userId", "name", "address", "port", "login", "authType", "uid", "hostKey", "status"].includes(k)))
    return false;
  if (!validEndpoint(v) || !validLogin(v.login)) return false;
  if (v.authType !== "password" && v.authType !== "key") return false;
  if (v.uid !== undefined && (!Number.isSafeInteger(v.uid) || (v.uid as number) < 501 || (v.uid as number) >= 60000))
    return false;
  if (v.hostKey !== undefined && !validHostKey(v.hostKey)) return false;
  return (
    typeof v.id === "string" &&
    !!v.id &&
    typeof v.userId === "string" &&
    !!v.userId &&
    ["pending", "approved", "declined"].some((s) => s === v.status)
  );
}

export class HostRequests {
  private path: string;
  private secretsPath: string;
  private rows: HostRequest[] = [];
  /** Secret (password or private key) per request id – kept out of host-requests.json and never returned by list(). */
  private secrets = new Map<string, string>();

  constructor(private readonly dir: string) {
    this.path = join(dir, "host-requests.json");
    this.secretsPath = join(dir, "host-secrets.json");
    if (existsSync(this.path)) {
      const data: unknown = JSON.parse(readFileSync(this.path, "utf8"));
      if (!Array.isArray(data) || !data.every(valid) || new Set(data.map((r) => r.id)).size !== data.length)
        throw Error("Invalid host requests");
      this.rows = data;
    }
    if (existsSync(this.secretsPath)) {
      const data: unknown = JSON.parse(readFileSync(this.secretsPath, "utf8"));
      if (!isRecord(data) || !Object.values(data).every((v) => typeof v === "string"))
        throw Error("Invalid host secrets");
      this.secrets = new Map(Object.entries(data as Record<string, string>));
    }
  }

  private save(rows: HostRequest[]) {
    const tmp = this.path + "." + randomUUID() + ".tmp";
    try {
      writeFileSync(tmp, JSON.stringify(rows), { mode: 0o600, flag: "wx" });
      renameSync(tmp, this.path);
      this.rows = rows;
    } finally {
      rmSync(tmp, { force: true });
    }
  }

  private saveSecrets() {
    const tmp = this.secretsPath + "." + randomUUID() + ".tmp";
    try {
      writeFileSync(tmp, JSON.stringify(Object.fromEntries(this.secrets)), { mode: 0o600, flag: "wx" });
      renameSync(tmp, this.secretsPath);
    } finally {
      rmSync(tmp, { force: true });
    }
  }

  /** Public view: never includes the secret. */
  list(userId?: string) {
    return this.rows.filter((r) => userId === undefined || r.userId === userId);
  }

  byId(id: string) {
    return this.rows.find((r) => r.id === id);
  }

  secretFor(id: string) {
    return this.secrets.get(id);
  }

  removeUser(id: string) {
    if (this.rows.some((r) => r.userId === id)) {
      this.save(this.rows.filter((r) => r.userId !== id));
      for (const r of this.rows.filter((x) => x.userId === id)) this.secrets.delete(r.id);
      this.saveSecrets();
    }
  }

  private activate(row: HostRequest) {
    const secret = this.secrets.get(row.id);
    if (secret) materializeUserHost(this.dir, row, secret);
  }

  change(user: { id: string; role: string }, b: unknown) {
    if (!isRecord(b)) return 400;
    if (b.action === "submit") {
      const allowed = ["action", "name", "address", "port", "login", "authType", "secret", "uid", "hostKey"];
      if (!allowed.every((k) => k in b || ["uid", "hostKey"].includes(k)) || Object.keys(b).some((k) => !allowed.includes(k)))
        return 400;
      if (!validEndpoint(b) || !validCredentials(b)) return 400;
      const mine = this.list(user.id);
      if (mine.length >= 10 || this.rows.length >= 5000) return 429;
      if (mine.some((r) => r.address.toLowerCase() === String(b.address).toLowerCase() && r.port === b.port))
        return 409;
      const row: HostRequest = {
        id: randomUUID(),
        userId: user.id,
        name: b.name as string,
        address: b.address as string,
        port: b.port as number,
        login: b.login as string,
        authType: b.authType as "password" | "key",
        ...(b.uid !== undefined ? { uid: b.uid as number } : {}),
        ...(b.hostKey !== undefined ? { hostKey: b.hostKey as string } : {}),
        status: "pending",
      };
      if (!valid(row)) return 400;
      this.save([...this.rows, row]);
      this.secrets.set(row.id, b.secret as string);
      this.saveSecrets();
      return 200;
    }
    if (typeof b.id !== "string") return 400;
    if (b.action === "withdraw") {
      const next = this.rows.filter((r) => r.userId !== user.id || r.id !== b.id);
      if (next.length === this.rows.length) return 404;
      this.save(next);
      this.secrets.delete(b.id);
      this.saveSecrets();
      return 200;
    }
    if (b.action === "rename") {
      if (Object.keys(b).length !== 3 || typeof b.name !== "string") return 400;
      const row = this.rows.find((r) => r.id === b.id && r.userId === user.id);
      if (!row) return 404;
      if (!validEndpoint({ ...row, name: b.name })) return 400;
      const updated = { ...row, name: (b.name as string).trim() };
      this.save(this.rows.map((r) => (r === row ? updated : r)));
      if (updated.status === "approved") this.activate(updated);
      return 200;
    }
    if (b.action === "replace-secret") {
      if (Object.keys(b).length !== 4 || (b.authType !== "password" && b.authType !== "key")) return 400;
      const row = this.rows.find((r) => r.id === b.id && r.userId === user.id);
      if (!row || row.status !== "approved") return 404;
      if (!validSecret(b.authType, b.secret)) return 400;
      const updated = { ...row, authType: b.authType as "password" | "key" };
      this.save(this.rows.map((r) => (r === row ? updated : r)));
      this.secrets.set(row.id, b.secret as string);
      this.saveSecrets();
      this.activate(updated);
      return 200;
    }
    if (b.action === "configure-files") {
      // File role lives on the grant; the request itself only carries the intent for the rooms handler.
      if (Object.keys(b).length !== 3 || !["none", "read", "write"].includes(b.files as string)) return 400;
      const row = this.rows.find((r) => r.id === b.id && r.userId === user.id);
      if (!row || row.status !== "approved") return 404;
      return 200;
    }
    if (Object.keys(b).length !== 2) return 400;
    if (b.action !== "approve" && b.action !== "decline") return 400;
    if (user.role !== "admin") return 403;
    const row = this.rows.find((r) => r.id === b.id);
    if (!row) return 404;
    if (row.status !== "pending") return 409;
    const status: HostRequest["status"] = b.action === "approve" ? "approved" : "declined";
    const updated = { ...row, status };
    this.save(this.rows.map((r) => (r === row ? updated : r)));
    if (status === "approved") this.activate(updated);
    return 200;
  }
}
