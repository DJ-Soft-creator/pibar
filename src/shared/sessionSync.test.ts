// Tests for what a client does when another device works in a session that is open here.
import { describe, expect, it } from "vitest";
import type { PiMessage } from "./piProtocol";
import { freshSync, lockOf, syncStep, turnDone, type SessionWatch, type SyncMode } from "./sessionSync";

const look = (o: Partial<SessionWatch> = {}): SessionWatch => ({
  size: 100,
  messages: 2,
  background: false,
  holder: "",
  since: 0,
  ...o,
});

/** Run several looks, return the steps */
function steps(mode: SyncMode, looks: SessionWatch[], done = true) {
  let mem = freshSync();
  return looks.map((w) => {
    const r = syncStep(mode, mem, w, done);
    mem = r.mem;
    return r.step;
  });
}

describe("syncStep", () => {
  it("live: only new messages count, not a longer file (model, name)", () => {
    expect(
      steps("live", [look(), look({ size: 150 }), look({ size: 300, messages: 4 }), look({ size: 300, messages: 4 })]),
    ).toEqual(["none", "none", "changed", "none"]);
  });
  it("another Pi holding the session makes a live or stopped session read only", () => {
    expect(steps("live", [look({ holder: "webapp" })])).toEqual(["locked"]);
    expect(steps("stopped", [look(), look({ holder: "desktop" })])).toEqual(["none", "locked"]);
  });
  it("stopped: messages from elsewhere load the session again, nothing else does", () => {
    expect(steps("stopped", [look(), look(), look({ messages: 4 })])).toEqual(["none", "none", "changed"]);
  });
  it("reading: follows the file and comes back when the other Pi is gone", () => {
    const held = look({ holder: "webapp" });
    const longer = look({ holder: "webapp", size: 200, messages: 3 });
    const free = look({ size: 200, messages: 3 });
    expect(steps("reading", [held, held, longer, longer, free, free])).toEqual([
      "follow",
      "none",
      "follow",
      "none",
      "follow",
      "free",
    ]);
  });
  it("reading: a short gap while the other Pi restarts is not free", () => {
    const held = look({ holder: "webapp" });
    expect(steps("reading", [held, look(), held, look()])).not.toContain("free");
  });
  it("reading: an unfinished answer waits longer", () => {
    expect(steps("reading", Array<SessionWatch>(5).fill(look()), false)).not.toContain("free");
    expect(steps("reading", Array<SessionWatch>(9).fill(look()), false)[8]).toBe("free");
  });
  it("follows a run in the background in every mode", () => {
    for (const mode of ["live", "reading", "stopped"] as const)
      expect(steps(mode, [look({ background: true })])).toEqual(["background"]);
  });
  it("webapp: answers of the server's own Pi are no news", () => {
    expect(steps("live", [look({ run: "1:0" }), look({ run: "1:1", messages: 4 })])).toEqual(["none", "none"]);
    expect(steps("live", [look(), look({ busy: true, messages: 3 }), look({ messages: 4 })])).toEqual([
      "none",
      "none",
      "none",
    ]);
    expect(steps("live", [look({ run: "1:1" }), look({ run: "1:1", messages: 4 })])).toEqual(["none", "changed"]);
  });
});

describe("lockOf / turnDone", () => {
  it("names the holder, or someone unknown", () => {
    expect(lockOf(look({ holder: "webapp", since: 7 }))).toEqual({ holder: "webapp", since: 7000 });
    expect(lockOf(look()).holder).toBe("other");
  });
  it("an answer with a tool call or an unanswered message is not complete", () => {
    const m = (...x: object[]) => x as unknown as PiMessage[];
    expect(turnDone([])).toBe(true);
    expect(turnDone(m({ role: "user" }))).toBe(false);
    expect(turnDone(m({ role: "user" }, { role: "assistant", stopReason: "toolUse" }))).toBe(false);
    expect(turnDone(m({ role: "toolResult" }))).toBe(false);
    expect(turnDone(m({ role: "assistant", stopReason: "stop" }))).toBe(true);
  });
});
