import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import express from "express";

type Entry = { name: string; text: string };
interface Profile {
  model: "prod" | "dev";
  language: "auto" | "en" | "de";
  theme: "auto" | "light" | "dark";
  textSize: "normal" | "small" | "large";
  assistants: Entry[];
  active: number; // Index into assistants, -1 disables personal instructions.
  quickActions: Entry[];
}

function defaults(): Profile {
  return {
    model: "prod",
    language: "auto",
    theme: "auto",
    textSize: "normal",
    assistants: [],
    active: -1,
    quickActions: [],
  };
}

function exact(value: unknown, keys: string[]): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    Object.keys(value).length === keys.length &&
    keys.every((key) => Object.hasOwn(value, key))
  );
}

function plain(value: unknown, max: number): value is string {
  return (
    typeof value === "string" &&
    value.length <= max &&
    !!value.trim() &&
    Array.from(value).every((c) => c >= " " || c === "\n" || c === "\t" || c === "\r")
  );
}

function entries(value: unknown, count: number, length: number): value is Entry[] {
  return (
    Array.isArray(value) &&
    value.length <= count &&
    value.every(
      (item) =>
        exact(item, ["name", "text"]) &&
        plain(item.name, 48) &&
        !/[\r\n\t]/.test(item.name) &&
        plain(item.text, length),
    )
  );
}

function valid(p: unknown): p is Profile {
  return (
    exact(p, Object.keys(defaults())) &&
    (p.model === "prod" || p.model === "dev") &&
    (p.language === "auto" || p.language === "en" || p.language === "de") &&
    (p.theme === "auto" || p.theme === "light" || p.theme === "dark") &&
    (p.textSize === "normal" || p.textSize === "small" || p.textSize === "large") &&
    entries(p.assistants, 8, 4000) &&
    entries(p.quickActions, 12, 2000) &&
    typeof p.active === "number" &&
    Number.isInteger(p.active) &&
    p.active >= -1 &&
    p.active < p.assistants.length
  );
}

export class WorkspaceProfiles {
  private readonly dir: string;
  constructor(dir: string) {
    this.dir = join(dir, "workspace-profiles");
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
  }
  private file(userId: string) {
    if (!userId) throw Error("Missing account ID");
    // Hash exact JS code units, not path components or normalized usernames.
    const key = createHash("sha256").update(userId, "utf16le").digest("hex");
    return join(this.dir, `${key}.json`);
  }
  get(userId: string): Profile {
    const file = this.file(userId);
    let raw: string;
    try {
      raw = readFileSync(file, "utf8");
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return defaults();
      throw e;
    }
    const profile: unknown = JSON.parse(raw);
    if (!valid(profile)) throw Error("Invalid stored workspace profile");
    return profile;
  }
  save(userId: string, profile: unknown): boolean {
    if (!valid(profile)) return false;
    const file = this.file(userId);
    const tmp = `${file}.${randomUUID()}.tmp`;
    try {
      writeFileSync(tmp, JSON.stringify(profile), { flag: "wx", mode: 0o600 });
      renameSync(tmp, file);
    } finally {
      rmSync(tmp, { force: true });
    }
    return true;
  }
  removeUser(userId: string): void {
    rmSync(this.file(userId), { force: true });
  }
  // Only for unshared private sessions. Never include labels, inactive profiles or drafts.
  instructions(userId: string): string {
    const profile = this.get(userId);
    return profile.assistants[profile.active]?.text ?? "";
  }
}

/** Mount after requireAuth. POST replaces the full GET representation. */
export function profileRoutes(profiles: WorkspaceProfiles): express.Router {
  const router = express.Router({ strict: true });
  router.route("/").get(handle).post(handle);
  function handle(req: express.Request, res: express.Response) {
    res.set("Cache-Control", "private, no-store");
    const id = req.authUser?.id;
    if (!id) return res.status(401).json({ error: "Unauthorized" });
    try {
      if (req.method === "GET") return res.json(profiles.get(id));
      if (req.method !== "POST") return res.sendStatus(405);
      if (!profiles.save(id, req.body)) return res.status(400).json({ error: "Invalid workspace profile" });
      return res.json({ ok: true });
    } catch {
      return res.status(500).json({ error: "Workspace profile unavailable" });
    }
  }
  return router;
}
