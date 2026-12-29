import { test } from "node:test";
import assert from "node:assert/strict";
import { bgArgs } from "../src/server/host/bg.js";

// Exercise the actual standalone extension (also checked byte-for-byte against the web bundle in chat.test).
const { contextHandshake } = await import(
  new URL("../../src-tauri/extensions/pibar-subsession.ts", import.meta.url).href
);
const context = { mode: "public", stripped: ["skills", "custom"] };
const registered = ["mode", "strip", "keep", "subsession-context"].map((name) => ({ name }));
function child(mode = "public") {
  const sent: { type: string; id: string; message?: string }[] = [];
  const event = contextHandshake({ ...context, mode }, "the task", (cmd: (typeof sent)[number]) => sent.push(cmd));
  const response = (data: unknown = { disposition: "handled" }) =>
    event({ type: "response", id: sent.at(-1)?.id, success: true, data });
  const status = (statusText: string) =>
    event({ type: "extension_ui_request", method: "setStatus", statusKey: "mode-guard", statusText });
  const last = () => sent.at(-1)?.message;
  return { sent, event, response, status, last };
}
for (const mode of ["public", "private"])
  test(`child RPC verifies ${mode} and exact sections after session_start, before the task`, () => {
    const c = child(mode);
    assert.equal(c.sent[0]?.type, "get_commands");
    c.status("private");
    c.response({ commands: registered });
    assert.equal(c.last(), "/mode public");
    c.status("☁ public · ohne docs, skills");
    c.response();
    assert.equal(c.last(), "/strip custom");
    c.status("☁ public · ohne docs, skills, custom");
    c.response();
    assert.equal(c.last(), "/keep docs");
    c.status("☁ public · ohne skills, custom");
    c.response();
    if (mode === "private") {
      assert.equal(c.last(), "/mode private");
      c.status("🔒 private");
      c.response();
    }
    assert.equal(c.last(), "/subsession-context " + JSON.stringify({ ...context, mode }));
    assert.equal(
      c.sent.some((x) => x.message === "the task"),
      false,
    );
    c.response();
    assert.equal(c.last(), "the task");
    assert.equal(c.response({ disposition: "started" }), "started");
    assert.equal(c.event({ type: "agent_settled" }), "done");
  });
test("no prompt on absent extension, unconfirmed mode or mismatched strip set", () => {
  const a = child();
  assert.throws(() => a.response({ commands: [] }), /Missing/);
  const b = child();
  b.response({ commands: registered });
  b.status("private");
  assert.throws(() => b.response(), /confirmation/);
  const c = child();
  c.response({ commands: registered });
  c.status("public · without skills");
  c.response();
  assert.throws(() => c.response(), /strip list/);
  for (const x of [a, b, c])
    assert.equal(
      x.sent.some((s) => s.message === "the task"),
      false,
    );
});
test("detached parent passes the same context to the extension as one argument", () => {
  const value = JSON.stringify(context);
  const args = bgArgs({ session: "a", prompt: "text", publicMode: true, subsessionContext: value }, () => []);
  assert.deepEqual(args.slice(2), ["--public-mode", "--subsession-context", value, "text"]);
});
