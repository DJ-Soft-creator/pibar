// Pure journal logic of the webapp (spec 2.8), no imports so it is testable in webapp/test (NodeNext): which
// projects get the journal button (the main project behind every `daily`), the night answer of this device, a
// find-or-create serialisation per project (rule 2b: a second tap reuses the running operation) and whether the
// chat already shows a day session that has no file yet. The name pattern, the journal day and finding the day
// session live in src/shared/daily.ts – tested in webapp/test/journalPlan.test.ts.

/** A project as far as the journal cares (structural, like Project in src/shared/api.ts) */
export interface JournalProjectLike {
  id: string;
  parentId?: string | null;
  daily?: unknown;
}

/** A chat target as far as the reuse check cares (structural, like ChatTarget in state.ts) */
export interface DayChatLike {
  hostId: string;
  /** null = a session without a file yet */
  path: string | null;
  cwd: string;
  title: string;
}

/**
 * The projects the journal button offers: the main project of every project with `daily` (day sessions live in
 * the folder of the main project and subprojects share it), deduplicated, in the given order. A broken parent
 * chain stops at the last project that exists; a cycle ends at the project it came back to.
 */
export function journalProjects<T extends JournalProjectLike>(projects: T[]): T[] {
  const byId = new Map(projects.map((p) => [p.id, p]));
  const out: T[] = [];
  const seen = new Set<string>();
  for (const p of projects) {
    if (p.daily === undefined || p.daily === null) continue;
    let main = p;
    const walked = new Set([p.id]);
    while (main.parentId) {
      const up = byId.get(main.parentId);
      if (!up || walked.has(up.id)) break;
      walked.add(up.id);
      main = up;
    }
    if (seen.has(main.id)) continue;
    seen.add(main.id);
    out.push(main);
  }
  return out;
}

/** Storage key of a night answer on this device (localStorage), given the night's date (src/shared/daily.ts nightKey) */
export function nightStoreKey(date: string): string {
  return `pibar.night.${date}`;
}

/** A stored night answer, cleaned: "keep"/"new"; anything else (missing, broken) = no answer */
export function cleanNightAnswer(raw: string | null | undefined): "keep" | "new" | null {
  return raw === "keep" || raw === "new" ? raw : null;
}

/**
 * Run `task` once per key (rule 2b): while an operation for the key runs, a second call reuses its promise instead
 * of starting a second one (a double tap must not create the day session twice). The entry is removed as soon as
 * the task settles – success or failure alike – so a failed operation leaves nothing behind and the next tap
 * tries again. The error reaches every caller of the reused promise (no empty fallback); the caller turns it
 * into a toast.
 */
export function serialize<T>(map: Map<string, Promise<unknown>>, key: string, task: () => Promise<T>): Promise<T> {
  const running = map.get(key);
  if (running) return running as Promise<T>;
  const op = task().finally(() => map.delete(key));
  map.set(key, op);
  return op;
}

/**
 * Does the chat already show a day session that this device started but that has no file yet (path null, the
 * project's folder, the day's name)? Then a tap reopens it instead of starting a second one (rule 2b: count open
 * sessions before creating).
 */
export function isDayChatOpen(chat: DayChatLike | null | undefined, hostId: string, dir: string, name: string): boolean {
  if (!chat || chat.path !== null) return false;
  return chat.hostId === hostId && chat.cwd === dir && chat.title === name;
}
