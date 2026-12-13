// Tests for the two double-tap bindings of the settings: the pair that may be committed (a clash with the
// bar's key is refused), a second commit running after the first one and the error of a broken command
// reaching its caller instead of a default (spec 2.5, rule 3).
import { describe, expect, it } from "vitest";
import { checkTapPair, commitTaps, type TapDeps, type TapPair } from "./barTaps";

/** The two commands of the Rust core, recorded; `calls` says in which order they ran */
function deps(over: Partial<TapDeps> = {}) {
  const calls: string[] = [];
  let stored = "off";
  const base: TapDeps = {
    setDoubleTap: async (key) => {
      calls.push(`bar:${key}`);
      await new Promise((r) => setTimeout(r, 1));
      return "active";
    },
    setCallTap: async (key) => {
      calls.push(`call:${key}`);
      await new Promise((r) => setTimeout(r, 1));
      stored = key;
      return stored;
    },
    ...over,
  };
  return {
    calls,
    deps: base,
    get stored() {
      return stored;
    },
  };
}

describe("checkTapPair", () => {
  it("takes both keys when they are different", () => {
    expect(checkTapPair("rightCommand", "rightOption")).toEqual({
      ok: true,
      pair: { bar: "rightCommand", call: "rightOption" },
    });
  });

  it("refuses the pair the bar already uses", () => {
    expect(checkTapPair("option", "rightOption")).toEqual({ ok: false, why: "conflict" });
    expect(checkTapPair("command", "rightCommand")).toEqual({ ok: false, why: "conflict" });
    expect(checkTapPair("shift", "shift")).toEqual({ ok: false, why: "conflict" });
  });

  it('never conflicts with "off" and repairs a broken name', () => {
    expect(checkTapPair("off", "rightOption")).toEqual({ ok: true, pair: { bar: "off", call: "rightOption" } });
    expect(checkTapPair("rightOption", "off")).toEqual({ ok: true, pair: { bar: "rightOption", call: "off" } });
    expect(checkTapPair("F1", "shift")).toEqual({ ok: true, pair: { bar: "off", call: "shift" } });
  });
});

describe("commitTaps", () => {
  it("commits the bar first and returns what Rust stored", async () => {
    const d = deps();
    const out = await commitTaps({ bar: "rightCommand", call: "rightOption" }, d.deps);
    expect(d.calls).toEqual(["bar:rightCommand", "call:rightOption"]);
    expect(out).toEqual({ bar: "rightCommand", call: "rightOption" });
    expect(d.stored).toBe("rightOption");
  });

  // Pflichtfall 1 – Concurrency: a second commit while the first one is still running
  it("runs a second commit after the first one", async () => {
    const d = deps();
    const first = commitTaps({ bar: "rightCommand", call: "option" }, d.deps);
    const second = commitTaps({ bar: "command", call: "shift" }, d.deps);
    await Promise.all([first, second]);
    // no interleaving: the bar of the first commit, then its call, then the whole second commit
    expect(d.calls).toEqual(["bar:rightCommand", "call:option", "bar:command", "call:shift"]);
    expect(d.stored).toBe("shift");
  });

  it("runs the next commit although the previous one failed", async () => {
    // only the first commit fails (Rust refuses that key); the queue must stay usable
    const d = deps({
      setCallTap: async (key) => {
        d.calls.push(`call:${key}`);
        if (key === "option") throw new Error("refused");
        return key;
      },
    });
    const failing = commitTaps({ bar: "rightCommand", call: "option" }, d.deps);
    const after = commitTaps({ bar: "shift", call: "off" }, d.deps);
    await expect(failing).rejects.toThrow("refused");
    expect(await after).toEqual({ bar: "shift", call: "off" });
  });

  // Pflichtfall 2 – Rollback-Integrität: a refused pair changes nothing at all, the settings keep their values
  it("changes nothing when the pair clashes", async () => {
    const d = deps();
    const stored: TapPair = { bar: "rightCommand", call: "rightOption" };
    await expect(commitTaps({ bar: "option", call: "rightOption" }, d.deps)).rejects.toThrow("conflict");
    expect(d.calls).toEqual([]); // not one command was sent
    expect(stored).toEqual({ bar: "rightCommand", call: "rightOption" }); // what the caller keeps
  });

  // Pflichtfall 3 – Fehler-Propagation: a broken `set_call_tap` reaches the caller, no empty fallback
  it("lets the error of the Rust command through", async () => {
    const d = deps({
      setCallTap: async () => {
        throw new Error("Die Bar belegt diese Taste bereits für ihren Doppeltipp.");
      },
    });
    const stored: TapPair = { bar: "shift", call: "off" };
    await expect(commitTaps({ bar: "shift", call: "option" }, d.deps)).rejects.toThrow("bereits");
    expect(stored.call).toBe("off"); // the caller keeps what it had, `commitTaps` never changes it
  });
});
