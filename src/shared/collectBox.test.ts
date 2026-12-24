// Tests for the collected messages of a session: kept per session, sent as one, never lost.
import { describe, expect, it } from "vitest";
import { CollectBox, collectedMessage } from "./collectBox";

function setup() {
  const data = new Map<string, string>();
  const store = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
  return { data, box: new CollectBox(() => store, "box") };
}
const texts = (box: CollectBox, s: string) => box.notes(s).map((n) => n.text);

describe("CollectBox", () => {
  it("keeps notes per session, in order", () => {
    const { box } = setup();
    box.add("a", "eins", 1000);
    box.add("b", "other", 1500);
    box.add("a", "zwei", 2000);
    box.add("a", "  ", 3000);
    expect(texts(box, "a")).toEqual(["eins", "zwei"]);
    box.drop([box.notes("a")[0]!.id]);
    expect(texts(box, "a")).toEqual(["zwei"]);
    expect(texts(box, "b")).toEqual(["other"]);
  });
  it("remembers the choice per session", () => {
    const { box } = setup();
    box.setOn("a", true);
    box.setOn("a", true);
    expect([box.isOn("a"), box.isOn("b")]).toEqual([true, false]);
    box.setOn("a", false);
    expect(box.isOn("a")).toBe(false);
  });
  it("moves with a new session to its file", () => {
    const { box } = setup();
    box.add("h|new-1", "note", 1);
    box.setOn("h|new-1", true);
    box.move("h|new-1", "h|/s.jsonl");
    expect(texts(box, "h|/s.jsonl")).toEqual(["note"]);
    expect([box.isOn("h|/s.jsonl"), box.isOn("h|new-1")]).toEqual([true, false]);
  });
  it("puts an unreadable store aside instead of writing over it", () => {
    const { box, data } = setup();
    data.set("box", "{broken");
    box.add("a", "new", 1);
    expect(data.get("box.broken")).toBe("{broken");
    expect(texts(box, "a")).toEqual(["new"]);
  });
  it("reports a device that cannot keep the note", () => {
    const full = {
      getItem: () => null,
      setItem: () => {
        throw new Error("full");
      },
    };
    expect(() => new CollectBox(() => full, "box").add("a", "x")).toThrow("full");
  });
});

it("one note goes as it is, several get heading and times", () => {
  const { box } = setup();
  box.add("a", "/skill:x", 1000);
  expect(collectedMessage(box.notes("a"), "Collected")).toBe("/skill:x");
  box.add("a", "zwei", 2000);
  expect(collectedMessage(box.notes("a"), "Collected")).toMatch(
    /^Collected \(2\):\n\n\[\d\d:\d\d\] \/skill:x\n\n\[\d\d:\d\d\] zwei$/,
  );
});
