import { test } from "node:test";
import assert from "node:assert/strict";
import { chatFolderPaths, chatTree, readChatLayout } from "../client/src/chatFolders.js";
import type { VisibleRoom } from "../src/server/roomTypes.js";

const chat = (id: string, extra: Partial<VisibleRoom> = {}): VisibleRoom => ({
  id, name: id, ai: "off", models: [], voice: false, attachments: false, ...extra,
});

test("builds personal nested chat folders, treating project notes as context only", () => {
  const layout = readChatLayout({ folders: [["Personal", "Friends"]], placements: { direct: ["Personal", "Friends"] }, collapsed: ["[]"] });
  const rooms = [chat("direct", { dm: true }), chat("group", { folder: "Team / Sprint", project: "AI context/path" }), chat("plain")];
  const tree = chatTree(rooms, layout, "DMs");
  assert.deepEqual(chatFolderPaths(tree), [[], ["Personal"], ["Personal", "Friends"], ["Team"], ["Team", "Sprint"]]);
  assert.deepEqual(tree.folders.get("Personal")?.folders.get("Friends")?.rooms.map((r) => r.id), ["direct"]);
  assert.deepEqual(tree.folders.get("Team")?.folders.get("Sprint")?.rooms.map((r) => r.id), ["group"]);
  assert.deepEqual(tree.rooms.map((r) => r.id), ["plain"]);
  assert.deepEqual(layout.collapsed, ["[]"]);
  const otherAccount = chatTree(rooms.slice(0, 1), readChatLayout(undefined), "DMs");
  assert.deepEqual(chatFolderPaths(otherAccount), [[], ["DMs"]]);
});

test("filters malformed saved folders and cannot add rooms from saved placement data", () => {
  const layout = readChatLayout(JSON.parse('{"folders":[["Good"],["bad/path"],null],"placements":{"stale":["Good"],"__proto__":["Ghost"],"group":[]}}'));
  const tree = chatTree([chat("group", { folder: "Default" })], layout, "DMs");
  assert.deepEqual(chatFolderPaths(tree), [[], ["Good"]]);
  assert.deepEqual(tree.rooms.map((r) => r.id), ["group"]);
  assert.deepEqual(tree.folders.get("Good")?.rooms, []);
});
