import { test } from "node:test";
import assert from "node:assert/strict";
import { workspaceRunner } from "../src/server/workspaceRunner.js";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
const local = { login: "pibar_example", uid: 1800 };
const pin = { userId: "user-one", ...local };
const turn = {
  roomId: "00000000-0000-4000-8000-000000000001",
  modelId: "code-vt",
  prompt: "test",
  tools: ["clock"],
  speaker: "pi",
  instructions: "test",
  history: [{ role: "user", text: "example" }],
};
test("isolated mode must be explicitly disabled; invalid bindings and stale assignments fail closed", async () => {
  assert.equal(workspaceRunner({}), undefined);
  for (const raw of [
    "",
    "null",
    "{}",
    JSON.stringify([pin, pin]),
    JSON.stringify([{ ...pin, uid: 0 }]),
    JSON.stringify([{ ...pin, login: "../other" }]),
  ])
    assert.throws(() => workspaceRunner({ PIBAR_WORKSPACE_RUNNER: raw }));
  const run = workspaceRunner({ PIBAR_WORKSPACE_RUNNER: JSON.stringify([pin]) })!;
  const signal = new AbortController().signal;
  await assert.rejects(run("user-two", local, turn, signal), /unavailable/);
  await assert.rejects(run(pin.userId, undefined, turn, signal));
  await assert.rejects(run(pin.userId, { ...local, uid: 1900 }, turn, signal));
  await assert.rejects(run(pin.userId, local, turn, AbortSignal.abort()));
  await assert.rejects(run(pin.userId, local, { ...turn, history: [{ owner: "other" }] }, signal));
});
test("service worker accepts only bounded text and fixed deployment endpoints", async () => {
  const { parseTurn } = await import(pathToFileURL(resolve("../scripts/workspace-runner/worker.mjs")).href);
  const env = { PIBAR_ROOM_SDK: "/opt/sdk.js", PIBAR_ROOM_URL: "http://127.0.0.1:8080/v1" };
  const parse = (changes: object) => parseTurn(JSON.stringify({ ...turn, ...changes }), env);
  assert.deepEqual(parse({ baseUrl: "ignored", sdk: "ignored", mcpUrl: "ignored" }), {
    ...turn,
    baseUrl: env.PIBAR_ROOM_URL,
    sdk: env.PIBAR_ROOM_SDK,
  });
  for (const changes of [
    { modelId: "other" },
    { tools: ["lookup"] },
    { history: [{ role: "system", text: "invalid" }] },
    { instructions: "x".repeat(4001) },
  ])
    assert.throws(() => parse(changes));
});
