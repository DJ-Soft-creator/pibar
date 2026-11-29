import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { cleanLlmLimits, GateCancelled, limitFor, MAX_PARALLEL, parseLimit, SlotGate, validateLlmLimits } from "../src/server/slotGate.js";

describe("limits", () => {
  it("parses whole numbers from 1 to 99", () => {
    assert.equal(parseLimit(2), 2);
    assert.equal(parseLimit(" 4 "), 4);
    assert.equal(parseLimit(500), MAX_PARALLEL);
    for (const bad of [0, -1, 1.5, "", "x", null, undefined, NaN]) assert.equal(parseLimit(bad), undefined);
  });

  it("cleans a list: trims, drops invalid and duplicate rows, keeps a per-user value below the total", () => {
    const out = cleanLlmLimits([
      { provider: " macmini ", max: 1 },
      { provider: "MacMini", max: 3 },
      { provider: "", max: 2 },
      { provider: "pc", max: 0 },
      { provider: "cloud", max: 4, perUser: 2 },
      { provider: "other", max: 2, perUser: 5 },
    ]);
    assert.deepEqual(out, [
      { provider: "macmini", max: 1 },
      { provider: "cloud", max: 4, perUser: 2 },
      { provider: "other", max: 2 },
    ]);
  });

  it("validates what an admin sends", () => {
    assert.equal(validateLlmLimits([{ provider: "pc", max: 2 }]), null);
    assert.equal(validateLlmLimits([{ provider: "pc", max: 2, perUser: "" }]), null);
    assert.notEqual(validateLlmLimits("x"), null);
    assert.match(validateLlmLimits([{ provider: "", max: 2 }]) ?? "", /provider/);
    assert.match(validateLlmLimits([{ provider: "pc", max: 0 }]) ?? "", /pc/);
    assert.match(validateLlmLimits([{ provider: "pc", max: 2, perUser: 0 }]) ?? "", /Per-user/);
    assert.match(
      validateLlmLimits([
        { provider: "pc", max: 2 },
        { provider: "PC", max: 3 },
      ]) ?? "",
      /twice/,
    );
  });

  it("finds a limit without regard to case", () => {
    const l = [{ provider: "MacMini", max: 1 }];
    assert.equal(limitFor(l, "macmini")?.max, 1);
    assert.equal(limitFor(l, "pc"), undefined);
  });
});

describe("SlotGate", () => {
  const mac = { provider: "macmini", max: 1 };

  it("runs at once without a limit and counts the provider", () => {
    const g = new SlotGate();
    const a = g.request({ provider: "cloud", user: "u1" });
    const b = g.request({ provider: "cloud", user: "u2" });
    assert.equal(a.state, "active");
    assert.equal(b.state, "active");
    assert.deepEqual(g.status(), [{ provider: "cloud", max: 0, perUser: 0, active: 2, waiting: 0 }]);
  });

  it("lets one prompt run on a provider with limit 1 and starts the next when it is released", async () => {
    const g = new SlotGate();
    g.setLimits([mac]);
    const a = g.request({ provider: "macmini", user: "u1" });
    const b = g.request({ provider: "macmini", user: "u2" });
    assert.equal(a.state, "active");
    assert.equal(b.state, "waiting");
    assert.equal(b.position(), 1);
    a.release();
    await b.ready;
    assert.equal(b.state, "active");
    assert.equal(b.position(), 0);
    b.release();
    assert.deepEqual(g.status()[0], { provider: "macmini", max: 1, perUser: 0, active: 0, waiting: 0 });
  });

  it("limits providers independently", () => {
    const g = new SlotGate();
    g.setLimits([mac, { provider: "pc", max: 2 }]);
    g.request({ provider: "macmini", user: "u1" });
    const pc1 = g.request({ provider: "pc", user: "u1" });
    const pc2 = g.request({ provider: "pc", user: "u2" });
    const pc3 = g.request({ provider: "pc", user: "u3" });
    assert.deepEqual([pc1.state, pc2.state, pc3.state], ["active", "active", "waiting"]);
  });

  it("caps one user at the per-user limit without blocking the others", () => {
    const g = new SlotGate();
    g.setLimits([{ provider: "cloud", max: 4, perUser: 1 }]);
    const a1 = g.request({ provider: "cloud", user: "a" });
    const a2 = g.request({ provider: "cloud", user: "a" });
    const b1 = g.request({ provider: "cloud", user: "b" });
    assert.deepEqual([a1.state, a2.state, b1.state], ["active", "waiting", "active"]);
    a1.release();
    assert.equal(a2.state, "active");
  });

  it("serves the users in turn, not first come first served", () => {
    const g = new SlotGate();
    g.setLimits([mac]);
    const first = g.request({ provider: "macmini", user: "a" });
    const a2 = g.request({ provider: "macmini", user: "a" });
    const a3 = g.request({ provider: "macmini", user: "a" });
    const b1 = g.request({ provider: "macmini", user: "b" });
    // b asked last but a already has the slot: b goes before a's second prompt
    assert.equal(b1.position(), 1);
    assert.equal(a2.position(), 2);
    first.release();
    assert.deepEqual([b1.state, a2.state, a3.state], ["active", "waiting", "waiting"]);
    b1.release();
    assert.deepEqual([a2.state, a3.state], ["active", "waiting"]);
  });

  it("rejects a ticket that is released while it waits", async () => {
    const g = new SlotGate();
    g.setLimits([mac]);
    g.request({ provider: "macmini", user: "a" });
    const w = g.request({ provider: "macmini", user: "b" });
    w.release();
    await assert.rejects(w.ready, GateCancelled);
    assert.equal(w.state, "done");
    assert.equal(g.status()[0]?.waiting, 0);
    w.release(); // twice is fine
  });

  it("starts waiting prompts when a limit grows", () => {
    const g = new SlotGate();
    g.setLimits([mac]);
    g.request({ provider: "macmini", user: "a" });
    const w = g.request({ provider: "macmini", user: "b" });
    assert.equal(w.state, "waiting");
    g.setLimits([{ provider: "macmini", max: 2 }]);
    assert.equal(w.state, "active");
  });

  it("does not take a running prompt away when a limit shrinks", () => {
    const g = new SlotGate();
    g.setLimits([{ provider: "pc", max: 2 }]);
    const a = g.request({ provider: "pc", user: "a" });
    const b = g.request({ provider: "pc", user: "b" });
    g.setLimits([{ provider: "pc", max: 1 }]);
    const c = g.request({ provider: "pc", user: "c" });
    assert.deepEqual([a.state, b.state, c.state], ["active", "active", "waiting"]);
    a.release();
    assert.equal(c.state, "waiting"); // one still runs, the new limit is 1
    b.release();
    assert.equal(c.state, "active");
  });

  it("takes a slot away after the lease and tells the caller", () => {
    let now = 0;
    const expired: number[] = [];
    const g = new SlotGate({ leaseMs: 1000, now: () => now, onExpire: (t) => expired.push(t.id) });
    g.setLimits([mac]);
    const a = g.request({ provider: "macmini", user: "a" });
    const w = g.request({ provider: "macmini", user: "b" });
    now = 999;
    assert.equal(g.sweep(), 0);
    now = 1000;
    assert.equal(g.sweep(), 1);
    assert.deepEqual(expired, [a.id]);
    assert.equal(w.state, "active");
  });

  it("calls onChange when the queue changes", () => {
    let n = 0;
    const g = new SlotGate({ onChange: () => n++ });
    g.setLimits([mac]);
    const before = n;
    const a = g.request({ provider: "macmini", user: "a" });
    a.release();
    assert.ok(n > before);
  });
});
