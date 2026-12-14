// The default journal project of the 📓 buttons (src/shared/journalDefault.ts): which project the desktop toolbar
// (src/main/toolbarJournal.ts) and the webapp (webapp/client/src/views/journal.ts) open when nothing more specific
// says so, and that only one project keeps the flag.
import { describe, expect, it } from "vitest";
import { clearJournalDefault, defaultJournalProject, journalStart } from "./journalDefault";

const p = (id: string, over: { journalDefault?: boolean; parentId?: string } = {}) => ({
  id,
  journalDefault: over.journalDefault,
  parentId: over.parentId,
});

describe("defaultJournalProject", () => {
  it("is null without a flag and with no projects at all", () => {
    expect(defaultJournalProject([p("a"), p("b")])).toBeNull();
    expect(defaultJournalProject([])).toBeNull();
    expect(defaultJournalProject(undefined)).toBeNull();
  });

  it("takes the project that carries the flag, also behind others without one", () => {
    expect(defaultJournalProject([p("a"), p("b", { journalDefault: true })])?.id).toBe("b");
  });

  it("reads the flag of a subproject from its main project", () => {
    const list = [p("main"), p("sub", { parentId: "main", journalDefault: true })];
    expect(defaultJournalProject(list)?.id).toBe("main");
  });

  it("stops at the last project that exists and ends at a cycle", () => {
    const orphan = [p("top"), p("gone", { parentId: "missing", journalDefault: true })];
    expect(defaultJournalProject(orphan)?.id).toBe("gone");
    const cycle = [p("x", { parentId: "y" }), p("y", { parentId: "x", journalDefault: true })];
    expect(defaultJournalProject(cycle)).not.toBeNull();
  });
});

describe("journalStart (what a 📓 tap opens without asking)", () => {
  it("takes the default project even among several day projects", () => {
    const list = [p("a", { journalDefault: true }), p("b")];
    expect(journalStart(list)?.id).toBe("a");
  });

  it("takes the only day project when nothing is flagged", () => {
    expect(journalStart([p("only")])?.id).toBe("only");
  });

  it("asks (null) when several day projects are unflagged or there is none", () => {
    expect(journalStart([p("a"), p("b")])).toBeNull();
    expect(journalStart([])).toBeNull();
    expect(journalStart(undefined)).toBeNull();
  });
});

describe("clearJournalDefault", () => {
  it("keeps the project that takes the flag and returns the others that lose it", () => {
    const list = [p("a", { journalDefault: true }), p("b"), p("c", { journalDefault: true })];
    expect(clearJournalDefault(list, "c").map((x) => x.id)).toEqual(["a"]);
  });

  it("clears every flag when the dialog stores no project id (a new project)", () => {
    const list = [p("a", { journalDefault: true }), p("b", { journalDefault: true })];
    expect(clearJournalDefault(list, "").map((x) => x.id)).toEqual(["a", "b"]);
  });

  it("is empty without flags and without a list (nothing to do, no error)", () => {
    expect(clearJournalDefault([p("a")], "b")).toEqual([]);
    expect(clearJournalDefault(undefined, "b")).toEqual([]);
  });
});
