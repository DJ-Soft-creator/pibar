// Pure journal logic of the webapp (spec 2.8), tested here without a browser: journalProjects (which projects get
// the journal button, the main project behind every `daily`), the night answer of the device (cleaned value,
// storage key), isDayChatOpen (reuse an open day session without a file) and serialize (rule 2b: a second tap
// reuses the running find-or-create per project). Three async must-cases for serialize: concurrency (exactly one
// operation), rollback integrity (a failure leaves the map and the state intact) and error propagation (the error
// reaches the caller, no empty default). The shared functions the view uses (dailyDate, dailyName,
// findDailySession from src/shared/daily.ts, the same ones as the desktop) cannot be imported here – the webapp
// tsconfig is NodeNext and src/shared is written for the bundler – like the notifyRule copy they are covered by
// the root vitest (src/shared/daily.test.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanNightAnswer, isDayChatOpen, journalProjects, nightStoreKey, serialize } from "../client/src/views/journalPlan.js";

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

test("isDayChatOpen: only the very same day session without a file counts as already open", () => {
  const open = { hostId: "h", path: null, cwd: "~/p", title: "2026-12-12_Journal" };
  assert.ok(isDayChatOpen(open, "h", "~/p", "2026-12-12_Journal"));
  // another host, another folder, another name, a session with a file, or no chat: all count as not open
  assert.ok(!isDayChatOpen(open, "other", "~/p", "2026-12-12_Journal"));
  assert.ok(!isDayChatOpen(open, "h", "~/q", "2026-12-12_Journal"));
  assert.ok(!isDayChatOpen(open, "h", "~/p", "2026-12-13_Journal"));
  assert.ok(!isDayChatOpen({ ...open, path: "/s.jsonl" }, "h", "~/p", "2026-12-12_Journal"));
  assert.ok(!isDayChatOpen(null, "h", "~/p", "2026-12-12_Journal"));
});

const deferred = <T>() => {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

// 1) Concurrency: a second tap while the first find-or-create runs reuses it – the task runs exactly once
test("serialize (concurrency): the second call reuses the running operation, the task runs once", async () => {
  const map = new Map<string, Promise<unknown>>();
  const gate = deferred<string>();
  let runs = 0;
  const task = () => {
    runs += 1;
    return gate.promise;
  };
  const first = serialize(map, "h|p", task);
  const second = serialize(map, "h|p", task); // double tap while the first runs
  assert.equal(map.size, 1);
  gate.resolve("once");
  assert.equal(await first, "once");
  assert.equal(await second, "once"); // both callers get the same result
  assert.equal(runs, 1); // …and the task ran exactly once
  assert.equal(map.size, 0); // the entry is gone once it settled
});

// 2) Rollback integrity: a failure mid-operation leaves nothing behind – the map is clean, other keys keep their
// running operation, and the next call starts a fresh attempt (the existing "state" was never touched)
test("serialize (rollback): a failed operation cleans up, other keys are untouched, a retry runs again", async () => {
  const map = new Map<string, Promise<unknown>>();
  const gateA = deferred<string>();
  const gateB = deferred<string>();
  let runsA = 0;
  let runsB = 0;
  const a = serialize(map, "h|a", () => {
    runsA += 1;
    return gateA.promise;
  });
  const b = serialize(map, "h|b", () => {
    runsB += 1;
    return gateB.promise;
  });
  gateA.reject(new Error("mid-creation failure"));
  await assert.rejects(a, /mid-creation failure/);
  assert.equal(map.has("h|a"), false); // no stuck entry: a rollback leaves nothing behind
  assert.equal(map.has("h|b"), true); // the operation of the other project keeps running
  assert.equal(runsB, 1);
  gateB.resolve("b");
  await b;
  // the next tap on the failed project is a fresh attempt, not a replay of the failure
  const retry = serialize(map, "h|a", async () => {
    runsA += 1;
    return "created";
  });
  assert.equal(await retry, "created");
  assert.equal(runsA, 2);
});

// 3) Error propagation: the failure reaches every caller of the reused operation – no empty default in between
test("serialize (propagation): the error reaches the caller, both taps see it, no empty fallback", async () => {
  const map = new Map<string, Promise<unknown>>();
  const gate = deferred<string>();
  const boom = new Error("host offline");
  const first = serialize(map, "h|p", () => gate.promise);
  const second = serialize(map, "h|p", async () => "never");
  gate.reject(boom);
  await assert.rejects(first, (e: unknown) => e === boom); // the very error, not a rewritten or empty one
  await assert.rejects(second, (e: unknown) => e === boom); // the reused tap sees it too
  assert.equal(map.size, 0);
});
