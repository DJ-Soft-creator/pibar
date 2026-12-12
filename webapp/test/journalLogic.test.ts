// Pure logic of the webapp's journal button (client/src/views/journalLogic.ts): journal projects, where a new day
// session starts, the night answer kept per device, and recognising an opened day chat that has no file yet.
import { test } from "node:test";
import assert from "node:assert/strict";
import { journalProjects, journalStart, type JournalProject, readNightAnswer, sameFreshChat, saveNightAnswer } from "../client/src/views/journalLogic.js";

const proj = (over: Partial<JournalProject> & { id: string }): JournalProject => ({ hostId: "h1", dir: "~/notes", ...over });
const daily = { pattern: "YYYY-MM-DD_Journal", switchAt: "06:00", night: "ask" as const };

test("only projects with day sessions offer a journal", () => {
  const list = [proj({ id: "a" }), proj({ id: "b", daily }), proj({ id: "c", daily })];
  assert.deepEqual(journalProjects(list).map((p) => p.id), ["b", "c"]);
  assert.deepEqual(journalProjects([proj({ id: "a" })]), []);
});

test("a day session starts in the folder of the main project; a subproject receives it", () => {
  const main = proj({ id: "m", dir: "~/diary", hostId: "h2", daily });
  assert.deepEqual(journalStart(main, main, "2026-12-11_Journal"), { hostId: "h2", cwd: "~/diary", meta: { name: "2026-12-11_Journal" } });
  const sub = proj({ id: "s", parentId: "m", dir: "~/diary", hostId: "h2", daily });
  assert.deepEqual(journalStart(sub, main, "x").meta, { name: "x", subproject: "s" });
});

function memory(): { getItem(k: string): string | null; setItem(k: string, v: string): void } {
  const m = new Map<string, string>();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v) };
}

test("the night answer is kept per night key and only keep/new count", () => {
  const store = memory();
  assert.equal(readNightAnswer(store, "k1"), undefined);
  assert.equal(saveNightAnswer(store, "k1", "keep"), true);
  assert.equal(readNightAnswer(store, "k1"), "keep");
  assert.equal(readNightAnswer(store, "k2"), undefined);
  store.setItem("k3", "maybe");
  assert.equal(readNightAnswer(store, "k3"), undefined);
});

test("a missing or failing storage never breaks the button", () => {
  assert.equal(readNightAnswer(null, "k"), undefined);
  assert.equal(saveNightAnswer(null, "k", "new"), false);
  const broken = {
    getItem: () => {
      throw new Error("denied");
    },
    setItem: () => {
      throw new Error("denied");
    },
  };
  assert.equal(readNightAnswer(broken, "k"), undefined);
  assert.equal(saveNightAnswer(broken, "k", "new"), false);
});

test("an open day chat without a file is recognised, anything else is not", () => {
  const chat = { hostId: "h1", path: null, cwd: "~/d", title: "2026-12-11_Journal" };
  assert.equal(sameFreshChat(chat, "h1", "~/d", "2026-12-11_Journal"), true);
  assert.equal(sameFreshChat({ ...chat, path: "/s/a.jsonl" }, "h1", "~/d", "2026-12-11_Journal"), false);
  assert.equal(sameFreshChat(chat, "h1", "~/d", "2026-12-12_Journal"), false);
  assert.equal(sameFreshChat(chat, "h2", "~/d", "2026-12-11_Journal"), false);
  assert.equal(sameFreshChat(null, "h1", "~/d", "x"), false);
});
