import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { isIP } from "node:net";
import { join } from "node:path";
import type { HostRequest } from "./roomTypes.js";
import { isRecord } from "./validation.js";

// Pure syntax checks only. A proposal is never a HostTarget or a connection grant.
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
function valid(v: unknown): v is HostRequest {
  return (
    isRecord(v) &&
    Object.keys(v).length === 6 &&
    validEndpoint(v) &&
    typeof v.id === "string" &&
    !!v.id &&
    typeof v.userId === "string" &&
    !!v.userId &&
    ["pending", "approved", "declined"].some((s) => s === v.status)
  );
}
export class HostRequests {
  private path: string;
  private rows: HostRequest[] = [];
  constructor(dir: string) {
    this.path = join(dir, "host-requests.json");
    if (!existsSync(this.path)) return;
    const data: unknown = JSON.parse(readFileSync(this.path, "utf8"));
    if (!Array.isArray(data) || !data.every(valid) || new Set(data.map((r) => r.id)).size !== data.length)
      throw Error("Invalid host requests");
    this.rows = data;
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
  list(userId?: string) {
    return this.rows.filter((r) => userId === undefined || r.userId === userId);
  }
  removeUser(id: string) {
    if (this.rows.some((r) => r.userId === id)) this.save(this.rows.filter((r) => r.userId !== id));
  }
  change(user: { id: string; role: string }, b: unknown) {
    if (!isRecord(b)) return 400;
    if (b.action === "submit") {
      if (Object.keys(b).length !== 4 || !validEndpoint(b)) return 400;
      const mine = this.list(user.id);
      if (mine.length >= 10 || this.rows.length >= 5000) return 429;
      if (mine.some((r) => r.address.toLowerCase() === String(b.address).toLowerCase() && r.port === b.port))
        return 409;
      const row = {
        id: randomUUID(),
        userId: user.id,
        name: b.name,
        address: b.address,
        port: b.port,
        status: "pending",
      };
      if (!valid(row)) return 400;
      this.save([...this.rows, row]);
      return 200;
    }
    if (Object.keys(b).length !== 2 || typeof b.id !== "string") return 400;
    if (b.action === "withdraw") {
      const next = this.rows.filter((r) => r.userId !== user.id || r.id !== b.id);
      if (next.length === this.rows.length) return 404;
      this.save(next);
      return 200;
    }
    if (b.action !== "approve" && b.action !== "decline") return 400;
    if (user.role !== "admin") return 403;
    const row = this.rows.find((r) => r.id === b.id);
    if (!row) return 404;
    if (row.status !== "pending") return 409;
    const status = b.action === "approve" ? "approved" : "declined";
    this.save(this.rows.map((r) => (r === row ? { ...row, status } : r)));
    return 200;
  }
}
