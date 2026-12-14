// The default journal project of the webapp 📓 button (src/shared/journalDefault.ts, the same module the desktop
// uses): the project ticked in the project dialog goes straight in, an unflagged single day project still does, and
// several unflagged ones return null so journal.ts shows its choice sheet. Imported by relative path because the
// @shared alias exists only in the client build (webapp/vite.config.ts), not under node:test.
import { test } from "node:test";
import assert from "node:assert/strict";
import { clearJournalDefault, defaultJournalProject, journalStart } from "../../src/shared/journalDefault.js";

const p = (id: string, over: { journalDefault?: boolean; parentId?: string } = {}) => ({
  id,
  journalDefault: over.journalDefault,
  parentId: over.parentId,
});

test("defaultJournalProject: null without a flag, the flagged one with one", () => {
  assert.equal(defaultJournalProject([p("a"), p("b")]), null);
  assert.equal(defaultJournalProject([p("a"), p("b", { journalDefault: true })])?.id, "b");
});

test("defaultJournalProject: a subproject's flag is read from its main project", () => {
  const list = [p("main"), p("sub", { parentId: "main", journalDefault: true })];
  assert.equal(defaultJournalProject(list)?.id, "main");
});

test("journalStart: the default wins over several day projects, the only one wins when nothing is flagged", () => {
  assert.equal(journalStart([p("a", { journalDefault: true }), p("b")])?.id, "a");
  assert.equal(journalStart([p("only")])?.id, "only");
  assert.equal(journalStart([p("a"), p("b")]), null);
  assert.equal(journalStart([]), null);
});

test("clearJournalDefault: the project that takes the flag keeps it, the others are listed", () => {
  const list = [p("a", { journalDefault: true }), p("b"), p("c", { journalDefault: true })];
  assert.deepEqual(
    clearJournalDefault(list, "c").map((x) => x.id),
    ["a"],
  );
  assert.deepEqual(
    clearJournalDefault(list, "").map((x) => x.id),
    ["a", "c"],
  );
});