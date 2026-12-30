// Independent of browser push. No DM contents, participant names, IDs or URLs leave the server.
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isRecord } from "./validation.js";

export type Notify = (key: string, kind: "dm" | "test") => Promise<boolean>;
export const validKey = (key: unknown): key is string => typeof key === "string" && /^[a-zA-Z0-9]{30}$/.test(key);

export function pushover(token: string | undefined, request = fetch): Notify | undefined {
  if (!validKey(token)) return undefined;
  return async (key, kind) => {
    const response = await request("https://api.pushover.net/1/messages.json", {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(6000),
      body: new URLSearchParams({
        token,
        user: key,
        title: "PiBar",
        message: kind === "test" ? "PiBar · Pushover-Test" : "Neue Direktnachricht · New direct message",
      }),
    });
    const data: unknown = await response.json();
    return response.ok && isRecord(data) && data.status === 1;
  };
}

// Separate from access.json (which is returned to admins) and all syncable user settings.
export class PushoverKeys {
  private readonly path: string;
  private keys = new Map<string, string>();
  constructor(dir: string) {
    this.path = join(dir, "pushover.json");
    if (!existsSync(this.path)) return;
    const data: unknown = JSON.parse(readFileSync(this.path, "utf8"));
    if (!isRecord(data)) throw Error("Invalid pushover.json");
    for (const [id, key] of Object.entries(data)) {
      if (!validKey(key)) throw Error("Invalid pushover.json");
      this.keys.set(id, key);
    }
  }
  has(id: string) {
    return this.keys.has(id);
  }
  set(id: string, key?: string) {
    if (!key && !this.has(id)) return;
    const next = new Map(this.keys);
    if (key) next.set(id, key);
    else next.delete(id);
    const tmp = this.path + "." + randomUUID() + ".tmp";
    writeFileSync(tmp, JSON.stringify(Object.fromEntries(next)), { mode: 0o600, flag: "wx" });
    renameSync(tmp, this.path);
    this.keys = next;
  }
  async send(id: string, kind: "dm" | "test", notify?: Notify) {
    const key = this.keys.get(id);
    if (!key || !notify) return false;
    try {
      return await notify(key, kind);
    } catch {
      return false;
    }
  }
}
