// Sessions (port of sessions.rs): parsing with the Rust test cases, listing/outlines/delete/copy on the fake host.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import {
  copyFileName,
  copyHeader,
  copyInfoLine,
  copySession,
  deleteSessions,
  leafId,
  firstText,
  isSessionFile,
  listSessions,
  parseList,
  parseOutlines,
  sessionOutlines,
} from "../src/server/host/sessions.js";
import { fakeHost } from "./fakeHost.js";

const userMsg = (id: string, text: string) => ({
  type: "message",
  id,
  parentId: null,
  message: { role: "user", content: [{ type: "text", text }] },
});

test("firstText: escapes, whitespace, cut after ~120 characters (sessions.rs: extracts_text)", () => {
  const raw = String.raw`{"type":"message","message":{"role":"user","content":[{"type":"text","text":"Hallo \"Welt\"\nzweite Zeile"}]}}`;
  assert.equal(firstText(raw), 'Hallo "Welt" zweite Zeile');
  assert.equal(firstText('{"no":"text"}'), "");
  assert.equal(firstText(`{"text":"${"a".repeat(300)}"}`).length, 121);
  // a line cut by the shell in the middle of the text
  assert.equal(firstText('{"text":"abgeschnitt'), "abgeschnitt");
});

test("parseOutlines (sessions.rs: parses_outlines)", () => {
  const out =
    "__PIBAR_OUTLINE__\t/s/a.jsonl\t1730000000\n" +
    `${JSON.stringify(userMsg("u1", "Erste Frage"))}\n` +
    `${JSON.stringify({ ...userMsg("u2", "Zweite"), parentId: "a1" })}\n` +
    "__PIBAR_OUTLINE__\t/s/b.jsonl\t\n";
  const o = parseOutlines(out);
  assert.equal(o.length, 2);
  assert.equal(o[0]?.path, "/s/a.jsonl");
  assert.equal(o[0]?.mtime, 1730000000);
  assert.deepEqual(o[0]?.users, [
    { id: "u1", text: "Erste Frage" },
    { id: "u2", text: "Zweite" },
  ]);
  assert.deepEqual([o[1]?.mtime, o[1]?.users.length], [0, 0]);
});

test("isSessionFile (sessions.rs: only_session_files_can_be_deleted)", () => {
  assert.ok(isSessionFile("/home/u/.pi/agent/sessions/--home-u--/2026-10-31_abc.jsonl"));
  assert.ok(!isSessionFile("/home/u/.pi/agent/sessions/../../.bashrc"));
  assert.ok(!isSessionFile("/home/u/notes.jsonl"));
  assert.ok(!isSessionFile("relative/sessions/x.jsonl"));
  assert.ok(!isSessionFile("/home/u/.pi/agent/sessions/x.md"));
});

test("parseList: header, title, name from session_info, parent, empty sessions skipped, login noise ignored", () => {
  const header = JSON.stringify({ type: "session", id: "s1", cwd: "/work", timestamp: "2026-11-01T10:00:00Z", parentSession: "/p.jsonl" });
  const first = JSON.stringify(userMsg("u1", "Bau   die\nSuche"));
  const info = JSON.stringify({ type: "session_info", name: "Suche" });
  const out = [
    "Welcome to the login shell",
    `/x/sessions/a/1.jsonl\t1730000000\t${header}\t${first}\t${info}`,
    `/x/sessions/a/2.jsonl\t\t${header}\t\t`,
    `/x/sessions/a/3.jsonl\tnope\t{broken\t${first}\t`,
  ].join("\n");
  const list = parseList(out);
  assert.equal(list.length, 2);
  assert.deepEqual(list[0], {
    path: "/x/sessions/a/1.jsonl",
    id: "s1",
    cwd: "/work",
    timestamp: "2026-11-01T10:00:00Z",
    title: "Bau die Suche",
    name: "Suche",
    parent: "/p.jsonl",
    subParent: null,
    agent: null,
    modified: 1730000000,
  });
  assert.deepEqual([list[1]?.id, list[1]?.cwd, list[1]?.name, list[1]?.parent, list[1]?.modified], ["", "", null, null, 0]);
});

test("parseList: a subsession names its parent session and agent (header of PiBar's subsession extension)", () => {
  const header = JSON.stringify({ type: "session", id: "k1", cwd: "/work", pibarParent: "/x/sessions/a/1.jsonl", pibarAgent: "worker" });
  const general = JSON.stringify({ type: "session", id: "k2", cwd: "/work", pibarParent: "/x/sessions/a/1.jsonl", pibarAgent: null });
  const first = JSON.stringify(userMsg("u1", "Task: todo 1"));
  const list = parseList([`/x/sessions/a/k1.jsonl\t1\t${header}\t${first}\t`, `/x/sessions/a/k2.jsonl\t1\t${general}\t${first}\t`].join("\n"));
  assert.deepEqual(
    list.map((s) => [s.subParent, s.agent, s.parent]),
    [
      ["/x/sessions/a/1.jsonl", "worker", null],
      ["/x/sessions/a/1.jsonl", null, null],
    ],
  );
});

test("listSessions on the fake host: newest first, tabs inside messages do not break the columns", async (t) => {
  const f = fakeHost(t);
  const older = f.writeSession("--work--", "2026-11-01_a.jsonl", [
    { type: "session", id: "a", cwd: "/work", timestamp: "2026-11-01T10:00:00Z" },
    userMsg("u1", "Erste\tSession"),
  ]);
  f.writeSession("--work--", "2026-11-02_empty.jsonl", [{ type: "session", id: "e", cwd: "/work" }]);
  await new Promise((r) => setTimeout(r, 1100)); // mtime has a resolution of one second
  f.writeSession("--work--", "2026-11-02_b.jsonl", [
    { type: "session", id: "b", cwd: "/work" },
    userMsg("u1", "Zweite Session"),
    { type: "session_info", name: "Benannt" },
  ]);
  const list = await listSessions(f.exec, f.host);
  assert.deepEqual(
    list.map((s) => [s.id, s.title, s.name]),
    [
      ["b", "Zweite Session", "Benannt"],
      ["a", "Erste Session", null],
    ],
  );
  assert.equal(list[1]?.path, older);
  assert.ok((list[0]?.modified ?? 0) > 1_700_000_000);
});

test("listSessions: no sessions folder → empty list", async (t) => {
  const f = fakeHost(t);
  await f.exec.runShell(f.host, 'rm -rf "$HOME/.pi"');
  assert.deepEqual(await listSessions(f.exec, f.host), []);
});

test("sessionOutlines and deleteSessions on the fake host; paths outside sessions are refused", async (t) => {
  const f = fakeHost(t);
  const a = f.writeSession("--w--", "a.jsonl", [
    { type: "session", id: "a" },
    userMsg("u1", "Eins"),
    { type: "message", id: "x1", message: { role: "assistant", content: [{ type: "text", text: "Antwort" }] } },
    userMsg("u2", "Zwei"),
  ]);
  const outlines = await sessionOutlines(f.exec, f.host, [a, a.replace("a.jsonl", "missing.jsonl")]);
  assert.equal(outlines.length, 1);
  assert.deepEqual(outlines[0]?.users, [
    { id: "u1", text: "Eins" },
    { id: "u2", text: "Zwei" },
  ]);
  await assert.rejects(deleteSessions(f.exec, f.host, [`${f.home}/.bashrc`]), /Not a Pi session file/);
  await assert.rejects(sessionOutlines(f.exec, f.host, ["/etc/passwd"]), /Not a Pi session file/);
  assert.equal(await deleteSessions(f.exec, f.host, []), 0);
  assert.equal(await deleteSessions(f.exec, f.host, [a]), 1);
  assert.equal(existsSync(a), false);
});

test("copyHeader, leafId, copyInfoLine, copyFileName (sessions.rs: copy_header_is_a_session_of_its_own, …)", () => {
  const header =
    '{"type":"session","version":3,"id":"old","timestamp":"t0","cwd":"/w","parentSession":"/s/a.jsonl","pibarParent":"p","pibarAgent":"scout"}';
  assert.deepEqual(copyHeader(header, "new", "t1"), {
    line: '{"type":"session","version":3,"id":"new","timestamp":"t1","cwd":"/w","pibarAgent":"scout"}',
    cwd: "/w",
  });
  assert.throws(() => copyHeader('{"type":"message","id":"m"}', "new", "t1"), /no valid header/);
  assert.throws(() => copyHeader("not json", "new", "t1"), /no valid header/);
  assert.equal(leafId('{"type":"message","id":"a1","parentId":"u1","message":{'), "a1");
  assert.equal(leafId('{"type":"session","version":3,"id":"s"}'), null);
  assert.equal(
    copyInfoLine('Name "2"', "e1", "a1", "t1"),
    '{"type":"session_info","id":"e1","parentId":"a1","timestamp":"t1","name":"Name \\"2\\""}',
  );
  assert.equal(copyFileName("2024-12-05T20:22:01.123Z", "abc"), "2024-12-05T20-22-01-123Z_abc.jsonl");
});

test("copySession on the fake host: whole history, own id and name, the original untouched", async (t) => {
  const f = fakeHost(t);
  const src = f.writeSession("--w--", "2026-11-01_a.jsonl", [
    { type: "session", version: 3, id: "a", timestamp: "t0", cwd: "/w", parentSession: "/s/x.jsonl" },
    userMsg("u1", "Eins"),
    { type: "message", id: "a1", parentId: "u1", message: { role: "assistant", content: [{ type: "text", text: "Antwort" }] } },
  ]);
  const before = readFileSync(src, "utf8");
  const copy = await copySession(f.exec, f.host, src, "Kopie");
  assert.equal(readFileSync(src, "utf8"), before);
  assert.equal(copy.cwd, "/w");
  assert.equal(dirname(copy.path), dirname(src));
  assert.ok(copy.path.endsWith(`_${copy.id}.jsonl`));
  const lines = readFileSync(copy.path, "utf8")
    .trimEnd()
    .split("\n")
    .map((l) => JSON.parse(l) as Record<string, unknown>);
  assert.equal(lines.length, 4);
  assert.deepEqual(Object.keys(lines[0] ?? {}), ["type", "version", "id", "timestamp", "cwd"]);
  assert.equal(lines[0]?.id, copy.id);
  assert.deepEqual(lines.slice(1, 3), before.trimEnd().split("\n").slice(1).map((l) => JSON.parse(l)));
  assert.equal(lines[3]?.type, "session_info");
  assert.equal(lines[3]?.parentId, "a1");
  assert.equal(lines[3]?.name, "Kopie");
  const listed = (await listSessions(f.exec, f.host)).find((s) => s.path === copy.path);
  assert.equal(listed?.name, "Kopie");
  assert.equal(listed?.parent, null);
  assert.deepEqual(
    readdirSync(dirname(src)).filter((n) => !n.endsWith(".jsonl")),
    [],
    "no snapshot or temporary file stays behind",
  );
  await assert.rejects(copySession(f.exec, f.host, `${f.home}/.bashrc`, "x"), /Not a Pi session file/);
  await assert.rejects(copySession(f.exec, f.host, src.replace("_a.jsonl", "_gone.jsonl"), "x"), /not found/);
});
