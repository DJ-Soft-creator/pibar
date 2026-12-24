import { describe, expect, it } from "vitest";
import { nextToStart, placeOf } from "./sendQueue";

type Tab = { id: string; provider: string; idle: boolean };
const tab = (id: string, provider: string, idle = true): Tab => ({ id, provider, idle });
const view = (busy: string[] = []) => ({
  provider: (t: Tab) => t.provider,
  idle: (t: Tab) => t.idle,
  busy: new Set(busy),
});

describe("nextToStart", () => {
  it("starts one item per provider and none while the provider is busy", () => {
    const a = tab("a", "macmini");
    const b = tab("b", "macmini");
    const c = tab("c", "pc");
    const items = [{ tab: a }, { tab: b }, { tab: c }];
    expect(nextToStart(items, view())).toEqual([0, 2]);
    expect(nextToStart(items, view(["macmini"]))).toEqual([2]);
  });

  it("keeps a session's order: only its first item is a candidate", () => {
    const a = tab("a", "cloud");
    const b = tab("b", "other");
    expect(nextToStart([{ tab: a }, { tab: a }, { tab: b }], view())).toEqual([0, 2]);
  });

  it("skips a session that is not idle, and its later items too", () => {
    const a = tab("a", "macmini", false);
    const b = tab("b", "macmini");
    expect(nextToStart([{ tab: a }, { tab: b }, { tab: a }], view())).toEqual([1]);
  });

  it("keeps an item that waits for certain sessions, and lets others pass", () => {
    const a = tab("a", "cloud");
    const b = tab("b", "cloud");
    const items = [{ tab: a }, { tab: b }, { tab: a }];
    expect(nextToStart(items, { ...view(), held: (i) => i === 0 })).toEqual([1]);
  });

  it("compares providers without regard to case; an unknown provider counts as one", () => {
    const a = tab("a", "MacMini");
    const b = tab("b", "");
    const c = tab("c", "");
    expect(nextToStart([{ tab: a }, { tab: b }, { tab: c }], view(["macmini"]))).toEqual([1]);
  });
});

describe("placeOf", () => {
  it("counts the waiting items of the same provider up to this one", () => {
    const items = [{ tab: tab("a", "macmini") }, { tab: tab("b", "pc") }, { tab: tab("c", "MACMINI") }];
    const p = (t: Tab) => t.provider;
    expect(placeOf(items, 0, p)).toBe(1);
    expect(placeOf(items, 1, p)).toBe(1);
    expect(placeOf(items, 2, p)).toBe(2);
  });
});
