import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from "node:crypto";
import { existsSync, lstatSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { isIP } from "node:net";
import { join } from "node:path";
import type { HostRequest } from "./roomTypes.js";
import { isRecord } from "./validation.js";
import { hostPin, validLogin, validSecret } from "./userHosts.js";

function validName(name: unknown): name is string {
  return typeof name === "string" && !!name && name === name.trim() && name.length <= 80 && !/\p{C}/u.test(name);
}
function validEndpoint(b: Record<string, unknown>) {
  const { name, address, port } = b;
  return (
    validName(name) &&
    typeof port === "number" &&
    Number.isInteger(port) &&
    port >= 1 &&
    port <= 65535 &&
    typeof address === "string" &&
    address.length <= 253 &&
    !address.includes("%") &&
    (isIP(address) !== 0 ||
      (!/^[.0-9]+$/.test(address) &&
        address.split(".").every((part) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(part))))
  );
}
function validUid(v: unknown): v is number {
  return typeof v === "number" && Number.isSafeInteger(v) && v >= 501 && v < 60000;
}
function valid(b: unknown): b is HostRequest {
  return (
    isRecord(b) &&
    validEndpoint(b) &&
    typeof b.id === "string" &&
    !!b.id &&
    typeof b.userId === "string" &&
    !!b.userId &&
    ["pending", "approved", "declined"].some((s) => s === b.status) &&
    (b.native === undefined || (b.native === true && b.status === "approved" && validLogin(b.login) && validUid(b.uid) && b.uid >= 1000))
  );
}

type Row = { request: HostRequest; sealed?: string };
export class HostRequests {
  private path: string;
  private keyFile: string;
  private rows: Row[] = [];
  constructor(dir: string) {
    this.path = join(dir, "host-requests.json");
    this.keyFile = join(dir, "host-request.key");
    const oldSecrets = join(dir, "host-secrets.json");
    const oldProfiles = join(dir, "user-hosts");
    if (existsSync(this.path)) {
      const data: unknown = JSON.parse(readFileSync(this.path, "utf8"));
      if (!Array.isArray(data)) throw Error("Invalid host requests");
      if (data.every(valid)) {
        if (new Set(data.map((r) => r.id)).size !== data.length) throw Error("Duplicate host request");
        // Pre-credential requests remain usable for the static-profile flow. Unsafe c04d629
        // requests need resubmission with a verified pin; never restore their plaintext credentials.
        this.save(
          data.map(({ id, name, address, port, userId, status, login }) => ({
            request: {
              id,
              name,
              address,
              port,
              userId,
              status: login === undefined ? status : "declined",
            },
          })),
        );
      } else {
        if (
          !data.every(
            (row): row is Row =>
              isRecord(row) &&
              valid(row.request) &&
              (row.request.login === undefined
                ? row.sealed === undefined
                : validLogin(row.request.login) &&
                  validUid(row.request.uid) &&
                  !!hostPin(row.request.hostKey) &&
                  (row.request.authType === "key" || row.request.authType === "password") &&
                  (row.request.status === "declined" ? row.sealed === undefined : typeof row.sealed === "string")),
          )
        )
          throw Error("Invalid host requests");
        this.rows = data;
      }
      if (new Set(this.rows.map((r) => r.request.id)).size !== this.rows.length) throw Error("Duplicate host request");
    }
    for (const name of readdirSync(dir)) {
      if (/^\.askpass-[A-Za-z0-9]{6}$/.test(name)) rmSync(join(dir, name), { force: true, recursive: true });
    }
    rmSync(oldSecrets, { force: true });
    rmSync(oldProfiles, { force: true, recursive: true });
  }
  private key(create = false) {
    if (create && !existsSync(this.keyFile) && !this.rows.some((r) => r.sealed))
      writeFileSync(this.keyFile, randomBytes(32), { mode: 0o600, flag: "wx" });
    const st = lstatSync(this.keyFile);
    if (!st.isFile() || st.nlink !== 1 || st.mode & 0o077 || st.size !== 32) throw Error("Invalid host credential key");
    return readFileSync(this.keyFile);
  }
  private save(rows: Row[]) {
    const tmp = `${this.path}.${randomUUID()}.tmp`;
    try {
      writeFileSync(tmp, JSON.stringify(rows), { mode: 0o600, flag: "wx" });
      renameSync(tmp, this.path);
      this.rows = rows;
    } finally {
      rmSync(tmp, { force: true });
    }
  }
  private aad(r: HostRequest) {
    return Buffer.from(JSON.stringify([r.id, r.userId, r.address, r.port, r.login, r.uid, r.hostKey, r.authType]));
  }
  private seal(r: HostRequest, secret: string) {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.key(true), iv).setAAD(this.aad(r));
    const encrypted = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString("base64");
  }
  list(userId?: string) {
    return this.rows.map((r) => r.request).filter((r) => userId === undefined || r.userId === userId);
  }
  byId(id: string) {
    return this.rows.find((r) => r.request.id === id)?.request;
  }
  secretFor(request: HostRequest) {
    const row = this.rows.find((r) => r.request === request);
    if (!row?.sealed) return;
    const data = Buffer.from(row.sealed, "base64");
    const cipher = createDecipheriv("aes-256-gcm", this.key(), data.subarray(0, 12))
      .setAAD(this.aad(request))
      .setAuthTag(data.subarray(12, 28));
    return Buffer.concat([cipher.update(data.subarray(28)), cipher.final()]).toString("utf8");
  }
  enableNative(actor: { role: string }, expected: HostRequest) {
    const row = this.rows.find((r) => r.request === expected);
    if (actor.role !== "admin" || !row?.sealed || expected.status === "declined" || expected.native || (expected.uid ?? 0) < 1000)
      return false;
    this.save(this.rows.map((r) => r === row ? { ...r, request: { ...expected, status: "approved", native: true } } : r));
    return true;
  }
  revoke(id: string) {
    if (this.rows.some((r) => r.request.id === id && r.request.login))
      this.save(this.rows.map((r) => (r.request.id === id ? { request: { ...r.request, status: "declined", native: undefined } } : r)));
  }
  removeUser(id: string) {
    if (this.rows.some((r) => r.request.userId === id)) this.save(this.rows.filter((r) => r.request.userId !== id));
  }
  change(user: { id: string; role: string }, b: unknown) {
    if (!isRecord(b)) return 400;
    if (b.action === "submit") {
      if (!validEndpoint(b)) return 400;
      const legacy = Object.keys(b).length === 4;
      const pin = hostPin(b.hostKey);
      const { login, uid, authType, secret } = b;
      if (
        !legacy &&
        (Object.keys(b).length !== 9 ||
          !validLogin(login) ||
          !validUid(uid) ||
          !pin ||
          (authType !== "password" && authType !== "key") ||
          !validSecret(authType, secret))
      )
        return 400;
      const mine = this.list(user.id);
      if (mine.length >= 10 || this.rows.length >= 5000) return 429;
      if (
        mine.some(
          (r) =>
            r.status !== "declined" &&
            r.address.toLowerCase() === String(b.address).toLowerCase() &&
            r.port === b.port &&
            r.login === login,
        )
      )
        return 409;
      const request: HostRequest = {
        id: randomUUID(),
        userId: user.id,
        name: b.name as string,
        address: String(b.address).toLowerCase(),
        port: b.port as number,
        status: "pending",
        ...(!legacy
          ? { login: login as string, uid: uid as number, hostKey: pin, authType: authType as HostRequest["authType"] }
          : {}),
      };
      this.save([...this.rows, { request, sealed: legacy ? undefined : this.seal(request, secret as string) }]);
      return 200;
    }
    if (typeof b.id !== "string") return 400;
    const row = this.rows.find((r) => r.request.id === b.id);
    if (b.action === "approve" || b.action === "decline") {
      if (Object.keys(b).length !== 2) return 400;
      if (user.role !== "admin") return 403;
      if (!row) return 404;
      if (row.request.status !== "pending") return 409;
      const status: HostRequest["status"] = b.action === "approve" ? "approved" : "declined";
      this.save(
        this.rows.map((r) =>
          r === row ? { request: { ...r.request, status }, sealed: status === "approved" ? r.sealed : undefined } : r,
        ),
      );
      return 200;
    }
    if (!row || row.request.userId !== user.id) return 404;
    const request = row.request;
    if (b.action === "withdraw" && Object.keys(b).length === 2) {
      this.save(this.rows.filter((r) => r !== row));
      return 200;
    }
    if (!request.login || request.status === "declined") return 404;
    if (b.action === "rename" && Object.keys(b).length === 3 && validName(b.name)) {
      this.save(this.rows.map((r) => (r === row ? { ...r, request: { ...request, name: b.name as string } } : r)));
      return 200;
    }
    if (
      b.action === "replace-secret" &&
      Object.keys(b).length === 4 &&
      (b.authType === "password" || b.authType === "key") &&
      validSecret(b.authType, b.secret)
    ) {
      const updated: HostRequest = { ...request, authType: b.authType };
      const sealed = this.seal(updated, b.secret);
      this.save(this.rows.map((r) => (r === row ? { request: updated, sealed } : r)));
      return 200;
    }
    return 400;
  }
}
