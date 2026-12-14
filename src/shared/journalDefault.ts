// The default journal project of the 📓 buttons: which project the button opens its day session in when nothing
// more specific says so. The desktop takes it in src/main/toolbarJournal.ts (pickProject: an active session's
// project still comes first), the webapp in webapp/client/src/views/journal.ts (pickJournal). Both share this
// module so the two cannot drift apart, and it stays import-free (no DOM, no Tauri) so it is tested on both sides
// (src/shared/journalDefault.test.ts, webapp/test/journalPlan.test.ts).
//
// The choice lives on the project itself (Project.journalDefault, ticked in the project dialog while day sessions
// are on), so it travels with the project through the webapp sync (src/shared/metaSync.ts) – there is no separate
// setting that could get out of step. Only one project keeps the flag (clearJournalDefault).

/** A project as far as the default flag cares (structural, like Project in src/shared/api.ts) */
export interface JournalDefaultLike {
  id: string;
  /** Parent of a subproject; the flag is read from the main project */
  parentId?: string | null;
  /** This project is the default journal project (the 📓 buttons); unset = no */
  journalDefault?: boolean;
}

/**
 * The project that carries the default flag, else null. A subproject's flag is read from its main project (day
 * sessions live there); a broken parent chain stops at the last project that exists and a cycle ends at the
 * project it came back to, like journalProjects in webapp/client/src/views/journalPlan.ts.
 */
export function defaultJournalProject<T extends JournalDefaultLike>(projects: T[] | undefined): T | null {
  const list = projects ?? [];
  const byId = new Map(list.map((p) => [p.id, p]));
  const main = (p: T): T => {
    let at = p;
    const walked = new Set([p.id]);
    while (at.parentId) {
      const up = byId.get(at.parentId);
      if (!up || walked.has(up.id)) break;
      walked.add(up.id);
      at = up;
    }
    return at;
  };
  for (const p of list) if (p.journalDefault) return main(p);
  return null;
}

/**
 * The project a 📓 tap starts without asking: the default journal project, else the only project of `list` (the
 * day projects), else null – the caller shows its choice then. The desktop asks about the active session's project
 * first (src/main/toolbarJournal.ts pickProject), the webapp not at all (webapp/client/src/views/journal.ts).
 */
export function journalStart<T extends JournalDefaultLike>(list: T[] | undefined): T | null {
  const def = defaultJournalProject(list);
  if (def) return def;
  return list && list.length === 1 ? (list[0] ?? null) : null;
}

/**
 * The projects that lose the flag when `id` takes it, in the list's order: only one project is the default journal
 * project. `id` itself is never in the result (ticking it keeps its own flag), and `undefined` clears every flag.
 */
export function clearJournalDefault<T extends JournalDefaultLike>(projects: T[] | undefined, id: string): T[] {
  return (projects ?? []).filter((p) => p.journalDefault && p.id !== id);
}
