// Pure helpers of the webapp's journal button (journal.ts), without DOM and without runtime imports, so the webapp's
// own test suite can run them: which projects offer a journal, where a new day session starts, what it is named
// and how the answer to the night question is kept per device. The rules of the journal day itself (name, switch
// time, night) are in src/shared/daily.ts.
// Types are declared here (not imported from @shared): the webapp's test suite compiles this file on its own.

/** The fields of a Project (src/shared/api.ts) the journal button reads; a Project fits */
export interface JournalProject {
  id: string;
  parentId?: string;
  hostId: string;
  dir: string;
  daily?: unknown;
}

/** Projects with day sessions (Project.daily set), in the order of the list */
export function journalProjects<P extends JournalProject>(projects: P[]): P[] {
  return projects.filter((p) => !!p.daily);
}

/** Where and how a day session is created: the folder of the main project, the subproject the session goes into */
export interface JournalStart {
  hostId: string;
  cwd: string;
  /** Metadata of the new session: its name, and the subproject if the journal project is one */
  meta: { name: string; subproject?: string };
}

/** Like the "New session" dialog: folder of the main project, name and subproject as metadata of the first message */
export function journalStart(project: JournalProject, main: JournalProject, name: string): JournalStart {
  return { hostId: main.hostId, cwd: main.dir, meta: project.parentId ? { name, subproject: project.id } : { name } };
}

/** The part of Storage the night answer needs (localStorage; a stand-in in tests) */
export interface AnswerStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** The saved answer to the night question under `key` (daily.ts nightKey); anything else than keep/new = none */
export function readNightAnswer(store: Pick<AnswerStore, "getItem"> | null, key: string): "keep" | "new" | undefined {
  try {
    const v = store?.getItem(key);
    return v === "keep" || v === "new" ? v : undefined;
  } catch {
    return undefined; // private mode
  }
}

/** Remember the answer on this device; false = could not be saved (the answer still counts for this tap) */
export function saveNightAnswer(store: AnswerStore | null, key: string, answer: "keep" | "new"): boolean {
  try {
    store?.setItem(key, answer);
    return !!store;
  } catch {
    return false;
  }
}

/** A chat that was opened for a day session but has no file yet (nothing sent): the next tap opens the same one */
export function sameFreshChat(
  chat: { hostId: string; path: string | null; cwd: string; title: string } | null,
  hostId: string,
  cwd: string,
  name: string,
): boolean {
  return !!chat && chat.path === null && chat.hostId === hostId && chat.cwd === cwd && chat.title === name;
}
