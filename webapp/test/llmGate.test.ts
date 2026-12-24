// The LLM limits in front of Pi's prompts (llmGate.ts) against the fake Pi: a second prompt on a full provider waits and
// is told so, starts when the first turn settles, can be taken back with abort, and a slash command gives its slot back.
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { PiManager } from "../src/server/host/pi.js";
import { LlmGate } from "../src/server/llmGate.js";
import type { LlmLimit } from "../src/server/slotGate.js";
import { fakeHost, type FakeHost } from "./fakeHost.js";

type Ev = { type?: string; [k: string]: unknown };

function setup(t: TestContext, f: FakeHost, limits: LlmLimit[] = [{ provider: "fake", max: 1 }]) {
  const pi = new PiManager(f.exec);
  const events: { handle: number; ev: Ev }[] = [];
  pi.setListener({ onEvent: (handle, _s, ev) => events.push({ handle, ev: ev as Ev }), onExit: () => {} });
  const gate = new LlmGate(pi);
  gate.setLimits(limits);
  t.after(() => {
    gate.stop();
    pi.closeAll();
  });
  const open = (name: string) => pi.open(f.host, "~", { sessionPath: f.writeSession("--w--", `${name}.jsonl`, [{ type: "session", id: name, cwd: "/w" }]) }).handle;
  const seen = (handle: number, type: string, state?: string) =>
    events.some((e) => e.handle === handle && e.ev.type === type && (state === undefined || e.ev.state === state));
  return { pi, gate, events, open, seen };
}

async function until(cond: () => boolean, ms = 8000) {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error("timeout");
    await new Promise((r) => setTimeout(r, 20));
  }
}

const prompt = (message: string) => ({ type: "prompt", message });

test("LlmGate: the second prompt on a full provider waits, is told its place and starts when the first turn settles", async (t) => {
  const f = fakeHost(t);
  const { gate, open, seen, events } = setup(t, f);
  const h1 = open("one");
  const h2 = open("two");

  const a1 = await gate.send(h1, "alice", prompt("eins"));
  assert.equal((a1.data as { disposition?: string }).disposition, "started");
  const a2 = await gate.send(h2, "bob", prompt("zwei"));
  assert.equal((a2.data as { disposition?: string }).disposition, "waiting");
  assert.ok(gate.waiting(h2));
  assert.deepEqual(gate.status(), [{ provider: "fake", max: 1, perUser: 0, active: 1, waiting: 1 }]);
  const waiting = events.find((e) => e.handle === h2 && e.ev.type === "pibar_queue");
  assert.equal(waiting?.ev.state, "waiting");
  assert.equal(waiting?.ev.position, 1);
  assert.equal(seen(h2, "agent_start"), false);

  await until(() => seen(h1, "agent_settled"));
  await until(() => seen(h2, "agent_start"));
  assert.ok(seen(h2, "pibar_queue", "started"));
  assert.equal(gate.waiting(h2), false);
  await until(() => seen(h2, "agent_settled"));
  await until(() => gate.status()[0]?.active === 0);
});

test("LlmGate: abort takes a waiting prompt back, also a second one behind it", async (t) => {
  const f = fakeHost(t);
  const { gate, open, seen } = setup(t, f);
  const h1 = open("one");
  const h2 = open("two");
  await gate.send(h1, "alice", prompt("eins"));
  await gate.send(h2, "bob", prompt("zwei"));
  await gate.send(h2, "bob", prompt("noch eins"));
  assert.deepEqual(gate.waitingNotice(h2)?.messages, ["zwei", "noch eins"]);

  const answer = await gate.send(h2, "bob", { type: "abort" });
  assert.equal(answer.success, true);
  assert.ok(seen(h2, "pibar_queue", "cancelled"));
  assert.equal(gate.waiting(h2), false);
  assert.deepEqual(gate.status()[0], { provider: "fake", max: 1, perUser: 0, active: 1, waiting: 0 });
  await until(() => seen(h1, "agent_settled"));
  // the cancelled prompt never ran
  assert.equal(seen(h2, "agent_start"), false);
});

test("LlmGate: a slash command that starts no turn gives its slot back at once", async (t) => {
  const f = fakeHost(t);
  const { gate, open } = setup(t, f);
  const h1 = open("one");
  const answer = await gate.send(h1, "alice", prompt("/temperature 1"));
  assert.equal((answer.data as { disposition?: string }).disposition, "handled");
  assert.equal(gate.status()[0]?.active, 0);
});

test("LlmGate: a provider without limit runs at once; a user's second session waits at the per-user limit", async (t) => {
  const f = fakeHost(t);
  const none = setup(t, f, []);
  const a = none.open("a");
  const b = none.open("b");
  await none.gate.send(a, "alice", prompt("x"));
  const answer = await none.gate.send(b, "bob", prompt("y"));
  assert.equal((answer.data as { disposition?: string }).disposition, "started");

  const f2 = fakeHost(t);
  const per = setup(t, f2, [{ provider: "fake", max: 4, perUser: 1 }]);
  const c = per.open("c");
  const d = per.open("d");
  await per.gate.send(c, "alice", prompt("x"));
  const second = await per.gate.send(d, "alice", prompt("y"));
  assert.equal((second.data as { disposition?: string }).disposition, "waiting");
});

test("LlmGate: a message while the session's turn runs goes to Pi's own queue and needs no slot", async (t) => {
  const f = fakeHost(t);
  const { gate, open } = setup(t, f);
  const h1 = open("one");
  await gate.send(h1, "alice", prompt("eins"));
  const again = await gate.send(h1, "alice", { type: "prompt", message: "und noch was", streamingBehavior: "followUp" });
  assert.equal((again.data as { disposition?: string }).disposition, "queued");
  assert.equal(gate.status()[0]?.active, 1);
});

test("LlmGate: a queued message waits for the other sessions without any limit, and what follows it goes along", async (t) => {
  const f = fakeHost(t);
  const { gate, open, seen, events, pi } = setup(t, f, []);
  const [a, b, c] = [open("a"), open("b"), open("c")] as [number, number, number];
  await gate.send(a, "alice", prompt("eins"));
  await until(() => seen(a, "agent_start"));
  assert.ok((pi.info(a)?.since ?? 0) > 0);
  const answer = await gate.send(b, "alice", prompt("zwei"), [a]);
  assert.equal((answer.data as { disposition?: string }).disposition, "waiting");
  await gate.send(b, "alice", prompt("drei"));
  assert.deepEqual(gate.waitingNotice(b), { type: "pibar_queue", state: "waiting", provider: "", position: 0, after: 1, messages: ["zwei", "drei"] });
  // the third one lines up behind both
  await gate.send(c, "alice", prompt("vier"), [a, b]);

  await until(() => seen(a, "agent_settled"));
  assert.equal(pi.info(a)?.since, 0);
  await until(() => seen(b, "agent_start"));
  assert.ok(seen(b, "pibar_queue", "started"));
  assert.equal(seen(c, "agent_start"), false);
  await until(() => seen(c, "agent_start"), 15_000);
  const at = (h: number, type: string) => events.findIndex((e) => e.handle === h && e.ev.type === type);
  assert.ok(at(b, "agent_settled") >= 0 && at(b, "agent_settled") < at(c, "agent_start"));
});

test("LlmGate: taking a queued message back lets the ones behind it move on; a waiting process is not idle", async (t) => {
  const f = fakeHost(t);
  const { gate, open, seen, pi } = setup(t, f, []);
  const [a, b] = [open("a"), open("b")] as [number, number];
  await gate.send(a, "alice", prompt("eins"), [999]);
  await gate.send(b, "alice", prompt("zwei"), [a]);
  gate.tick();
  pi.sweep(() => false, 1000);
  assert.ok(pi.info(a));
  await gate.send(a, "alice", { type: "abort" });
  assert.equal(gate.waitingNotice(a), null);
  await until(() => seen(b, "agent_start"));
  assert.equal(seen(a, "agent_start"), false);
});
