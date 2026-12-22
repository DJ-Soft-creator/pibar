// Sessions without a file yet (Pi saves only with the first message): stable keys and persistent placeholder
// entries in AppConfig.sessionMeta, so a created session survives a restart and closing its tab. Pure logic,
// tested in pendingSessions.test.ts; the rows and the migration live in src/main/sessions.ts.
import type { SessionMeta } from "./api";

/** Path part of a key that marks a session without a file: "<hostId>|new-…" (also the old in-memory counters) */
export const PENDING_PREFIX = "new-";

/**
 * Stable id of a new session without a file: time and randomness instead of a process counter, so the key (and
 * with it name, colour, group and the placeholder entry) survives a restart of PiBar.
 */
export function newPendingId(now = Date.now(), random = Math.random()): string {
  return `${PENDING_PREFIX}${now.toString(36)}-${random.toString(36).slice(2, 8).padEnd(6, "0")}`;
}

/** Is this settings key a session without a file ("<hostId>|new-…")? Such keys never take part in the webapp sync. */
export function isPendingKey(key: string): boolean {
  const i = key.indexOf("|");
  return i >= 0 && key.slice(i + 1).startsWith(PENDING_PREFIX);
}

/** The stable id in a pending key ("<hostId>|new-…" → "new-…"); undefined for a session with a file */
export function pendingIdOf(key: string): string | undefined {
  return isPendingKey(key) ? key.slice(key.indexOf("|") + 1) : undefined;
}

/**
 * A placeholder: a pending key whose meta knows its working folder. Only these render as a row without an open
 * tab (old in-memory keys had no cwd and disappear with their tab, as before).
 */
export function isPlaceholder(key: string, meta: SessionMeta | undefined): boolean {
  return isPendingKey(key) && !!meta?.cwd;
}

/** Placeholder entries of a host that have no open tab (an open tab and its placeholder never make two rows) */
export function placeholdersOf(
  all: Record<string, SessionMeta> | undefined,
  hostId: string,
  openKeys: ReadonlySet<string>,
): { key: string; meta: SessionMeta }[] {
  const prefix = `${hostId}|`;
  return Object.entries(all ?? {})
    .filter(([k, m]) => k.startsWith(prefix) && !openKeys.has(k) && isPlaceholder(k, m))
    .map(([key, meta]) => ({ key, meta }));
}

/** Meta moving from a pending key to the file key (rekey): the placeholder-only fields stay behind */
export function migratedMeta(meta: SessionMeta): SessionMeta {
  const rest = { ...meta };
  delete rest.cwd;
  delete rest.createdAt;
  return rest;
}
