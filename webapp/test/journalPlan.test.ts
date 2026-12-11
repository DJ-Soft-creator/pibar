// Pure journal logic of the webapp (spec 2.8), tested here without a browser: journalProjects
// (webapp/client/src/views/journalPlan.ts) – which projects get the journal button, the main project behind
// every `daily`, deduplicated – and the night answer of the device (cleaned value, storage key).
// The shared functions the view uses (dailyDate, dailyName, findDailySession from src/shared/daily.ts, the same
// ones as the desktop) cannot be imported here – the webapp tsconfig is NodeNext and src/shared is written for
// the bundler – like the notifyRule copy they are covered by the root vitest (src/shared/daily.test.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanNightAnswer, journalProjects, nightStoreKey } from "../client/src/views/journalPlan.js";

const daily = { pattern: "YYYY-MM-DD_Journal", switchAt: "06:00", night: "ask" } as const;
const proj = (id: string, extra: Record<string, unknown> = {}) => ({ id, ...extra });

test("journalProjects: only projects with daily, as their main project, deduplicated and in order", () => {
  const plain = proj("a");
  const journal = proj("b", { daily });
  const sub = proj("b.1", { parentId: "b", daily });
  assert.deepEqual(journalProjects([plain, journal, sub]).map((p) => p.id), ["b"]);
  // the order of the list is kept; a project without daily never shows up
  const other = proj("c", { daily });
  assert.deepEqual(journalProjects([other, plain, journal]).map((p) => p.id), ["c", "b"]);
});

test("journalProjects: a subproject without daily still brings the journal of its main project", () => {
  const main = proj("m");
  const sub = proj("m.1", { parentId: "m", daily });
  assert.deepEqual(journalProjects([main, sub]).map((p) => p.id), ["m"]);
});

test("journalProjects: a broken parent chain stops at the last project that exists, a cycle ends", () => {
  const top = proj("t", { daily });
  const orphan = proj("o", { parentId: "gone", daily });
  const cyc1 = proj("x", { parentId: "y", daily });
  const cyc2 = proj("y", { parentId: "x" });
  assert.deepEqual(journalProjects([top, orphan]).map((p) => p.id), ["t", "o"]);
  assert.deepEqual(journalProjects([cyc1, cyc2]).map((p) => p.id), ["y"]);
});

test("night answer: cleaned value and the storage key of the night", () => {
  assert.equal(cleanNightAnswer("keep"), "keep");
  assert.equal(cleanNightAnswer("new"), "new");
  for (const raw of [null, undefined, "", "yes", "KEEP"]) assert.equal(cleanNightAnswer(raw), null);
  assert.equal(nightStoreKey("2026-12-12"), "pibar.night.2026-12-12");
});