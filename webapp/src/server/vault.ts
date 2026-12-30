import { createHash, randomUUID } from "node:crypto";
import {
  chmodSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import express from "express";
import { isRecord } from "./validation.js";

const limits = { file: 2 * 1024 ** 2, total: 16 * 1024 ** 2, count: 64 };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
interface Entry {
  id: string;
  name: string;
  size: number;
}

function validName(name: unknown): name is string {
  return (
    typeof name === "string" &&
    name.length > 0 &&
    name.length <= 150 &&
    Buffer.byteLength(name) <= 150 &&
    name === name.trim() &&
    !name.startsWith(".") &&
    !name.endsWith(".") &&
    !/[\p{C}\p{Zl}\p{Zp}<>:"/\\|?*]/u.test(name) &&
    !/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name)
  );
}

// A single directory entry is both the metadata and the payload. Rename never
// needs to rewrite the contents or commit a second index. No client path segments.
function key(id: string, name: string) {
  return id + "." + Buffer.from(name).toString("base64url");
}
function directory(path: string) {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat) return false;
  if (!stat.isDirectory()) throw Error("Invalid vault directory");
  if (stat.mode & 0o077) chmodSync(path, 0o700);
  return true;
}
function entries(path: string): Entry[] {
  return readdirSync(path)
    .filter((k) => k !== ".upload")
    .map((k) => {
      const id = k.slice(0, 36);
      const name = Buffer.from(k.slice(37), "base64url").toString();
      const info = lstatSync(join(path, k));
      if (
        !uuid.test(id) ||
        !validName(name) ||
        key(id, name) !== k ||
        !info.isFile() ||
        info.nlink !== 1 ||
        info.size > limits.file ||
        info.mode & 0o077
      )
        throw Error("Invalid vault entry");
      return { id, name, size: info.size };
    });
}
class Rejected extends Error {
  constructor(readonly status: number) {
    super();
  }
}

type Action =
  | { action: "upload"; name: string; data: string }
  | { action: "rename"; id: string; name: string }
  | { action: "delete" | "download"; id: string };

function parseAction(body: unknown): Action {
  if (!isRecord(body)) throw new Rejected(400);
  const { action, id, name, data } = body;
  const keys = Object.keys(body);
  const exact = (...fields: string[]) => keys.length === fields.length && fields.every((field) => keys.includes(field));
  if (
    action === "upload" &&
    exact("action", "data", "name") &&
    validName(name) &&
    typeof data === "string" &&
    data.length % 4 === 0
  )
    return { action, name, data };
  if (typeof id !== "string" || !uuid.test(id)) throw new Rejected(400);
  if (action === "rename" && exact("action", "id", "name") && validName(name)) return { action, id, name };
  if ((action === "download" || action === "delete") && exact("action", "id")) return { action, id };
  throw new Rejected(400);
}

// Like the account store, a single trusted server owns this data directory.
// Keep quota check + mutation synchronous so concurrent requests can't race.
export class Vault {
  private readonly root: string;
  constructor(dir: string) {
    this.root = join(dir, "vault");
    if (!directory(this.root)) mkdirSync(this.root, { recursive: true, mode: 0o700 });
  }
  private path(userId: string) {
    if (typeof userId !== "string" || !userId) throw new Rejected(401);
    if (!directory(this.root)) throw Error("Missing vault directory");
    return join(this.root, createHash("sha256").update(JSON.stringify(userId)).digest("hex"));
  }
  removeUser(userId: string) {
    const path = this.path(userId);
    if (directory(path)) rmSync(path, { recursive: true, force: true });
  }
  list(userId: string) {
    const path = this.path(userId);
    return { limits, files: directory(path) ? entries(path) : [] };
  }
  mutate(userId: string, body: unknown) {
    const request = parseAction(body);
    const path = this.path(userId);
    const exists = directory(path);
    const files = exists ? entries(path) : [];
    if (request.action === "upload") {
      const { name, data } = request;
      if (data.length > Math.ceil(limits.file / 3) * 4 || files.length >= limits.count) throw new Rejected(413);
      const bytes = Buffer.from(data, "base64");
      if (bytes.toString("base64") !== data) throw new Rejected(400);
      if (bytes.length > limits.file || files.reduce((n, f) => n + f.size, bytes.length) > limits.total)
        throw new Rejected(413);
      if (files.some((f) => f.name === name)) throw new Rejected(409);
      if (!exists) mkdirSync(path, { mode: 0o700 });
      const next = randomUUID();
      // Reclaim the single staging slot even after a crash.
      const temp = join(path, ".upload");
      rmSync(temp, { force: true });
      try {
        writeFileSync(temp, bytes, { mode: 0o600, flag: "wx" });
        renameSync(temp, join(path, key(next, name)));
      } finally {
        rmSync(temp, { force: true });
      }
      return { id: next };
    }
    const { id, action } = request;
    const file = files.find((f) => f.id === id);
    if (!file) throw new Rejected(404);
    const source = join(path, key(id, file.name));
    if (action === "download") return { ...file, data: readFileSync(source).toString("base64") };
    if (action === "delete") unlinkSync(source);
    else if (request.action === "rename") {
      const { name } = request;
      if (files.some((f) => f.name === name && f.id !== id)) throw new Rejected(409);
      renameSync(source, join(path, key(id, name)));
    }
    return { id };
  }
}

export function vaultRoutes(vault: Vault): express.Router {
  const router = express.Router();
  router.use((req, res) => {
    res.set({ "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" });
    if (req.url !== "/" || (req.method !== "GET" && req.method !== "POST")) return res.sendStatus(404);
    if (!req.authUser) return res.sendStatus(401);
    try {
      const userId = req.authUser.id;
      res.json(req.method === "GET" ? vault.list(userId) : vault.mutate(userId, req.body));
    } catch (e) {
      res.sendStatus(e instanceof Rejected ? e.status : 500);
    }
  });
  return router;
}
