import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createInterface } from "node:readline";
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

// No task is dispatched. Exercise real CLI command registration, ordering and status delivery with a stub guard.
test(
  "Pi RPC: session_start then live section confirmation",
  { skip: !process.env.PIBAR_TEST_SDK, timeout: 18000 },
  async (t) => {
    const dir = mkdtempSync(join(tmpdir(), "pibar-handshake-"));
    const stub = join(dir, "guard.ts");
    writeFileSync(
      stub,
      `export default function(pi) {
    const names=new Set(["docs","skills"]);
    pi.on("session_start",(_,ctx)=>ctx.ui.setStatus("mode-guard","private"));
    for (const command of ["mode","strip","keep"]) pi.registerCommand(command,{
      description:command,handler:async(arg,ctx)=>{
        if(command==="strip") names.add(arg);
        if(command==="keep") names.delete(arg);
        ctx.ui.setStatus("mode-guard","public · without "+[...names].join(", "));
      }
    });
  }`,
    );
    const cli = join(dirname(process.env.PIBAR_TEST_SDK!), "cli.js");
    const extension = fileURLToPath(new URL("../../src-tauri/extensions/pibar-subsession.ts", import.meta.url));
    const child = spawn(
      process.execPath,
      [cli, "--mode", "rpc", "--no-session", "--no-tools", "--no-mcp", "--no-extensions", "-e", stub, "-e", extension],
      {
        cwd: dir,
        env: { HOME: dir, PI_CODING_AGENT_DIR: dir, PATH: "/usr/bin:/bin" },
        timeout: 15000,
      },
    );
    t.after(() => {
      child.kill("SIGKILL");
      rmSync(dir, { recursive: true, force: true });
    });
    let confirmed = false;
    const step = contextHandshake(context, "sentinel", (cmd: { message?: string }) => {
      if (cmd.message === "sentinel") {
        confirmed = true;
        child.stdin.end();
        return;
      }
      child.stdin.write(JSON.stringify(cmd) + "\n");
    });
    const statuses: string[] = [];
    for await (const line of createInterface({ input: child.stdout })) {
      const e = JSON.parse(line);
      if (e.statusKey === "mode-guard") statuses.push(e.statusText);
      step(e);
    }
    assert.ok(confirmed);
    assert.equal(statuses[0], "private");
    assert.ok(statuses.includes("public · without skills, custom"));
  },
);
