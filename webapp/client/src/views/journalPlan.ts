// Pure journal logic of the webapp (spec 2.8): which projects have day sessions and therefore the journal
// buttons (the main project behind every `daily`), and the night answer of this device (cleaned value, storage
// key). No imports – the name pattern, the journal day and finding the day session live in src/shared/daily.ts –
// tested in webapp/test/journalPlan.test.ts.

/** A project as far as the journal cares (structural, like Project in src/shared/api.ts) */
export interface JournalProjectLike {
  id: string;
  parentId?: string | null;
  daily?: unknown;
}

/**
 * The projects the journal button offers: the main project of every project with `daily` (day sessions live in
 * the folder of the main project and subprojects share it), deduplicated, in the given order. A broken parent
 * chain stops at the last project that exists.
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

/** Storage key of a night answer on this device: the date of the night (src/shared/daily.ts nightKey) */
export function nightStoreKey(date: string): string {
  return `pibar.night.${date}`;
}

/** A stored night answer, cleaned: "keep"/"new"; anything else (missing, broken) = no answer */
export function cleanNightAnswer(raw: string | null | undefined): "keep" | "new" | null {
  return raw === "keep" || raw === "new" ? raw : null;
}