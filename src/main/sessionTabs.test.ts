// The rule behind the session tab bar (src/main/sessionTabs.ts): which tab is active, which marks it carries,
// what its tooltip says, the name priority (temporary tab name first), the bar order and the tabs restored from
// SessionMeta.tabPin after a restart – computed from plain fields, without DOM or state.
import { describe, expect, it } from "vitest";
import { moveKey, orderTabKeys, restorableTabs, tabDescriptions, type TabLike, missingTabPlaces } from "./sessionTabs";

const hostName = (id: string) => (id === "local" ? "This computer" : `Host ${id}`);

function tab(over: Partial<TabLike> = {}): TabLike {
  return {
    key: "local|/s/a.json",
    title: "Alpha",
    cwd: "/work/a",
    hostId: "local",
    ...over,
  };
}

describe("tabDescriptions", () => {
  it("marks the tab whose key matches the active one, all others stay inactive", () => {
    const tabs = [tab({ key: "a|1" }), tab({ key: "b|2" })];
    const out = tabDescriptions(tabs, "b|2", hostName, "New session");
    expect(out.map((d) => d.active)).toEqual([false, true]);
    // no active session (welcome screen): no tab is highlighted
    expect(tabDescriptions(tabs, null, hostName, "New session").every((d) => !d.active)).toBe(true);
  });

  it("passes the marks through and defaults missing ones to false", () => {
    const [busy, failed, unseen, plain] = tabDescriptions(
      [
        tab({ busy: true }),
        tab({ failed: true }),
        tab({ unseen: true }),
        tab({ busy: undefined, unseen: undefined, failed: undefined }),
      ],
      null,
      hostName,
      "New session",
    );
    expect(busy).toMatchObject({ busy: true, unseen: false, failed: false });
    expect(failed).toMatchObject({ busy: false, unseen: false, failed: true });
    expect(unseen).toMatchObject({ busy: false, unseen: true, failed: false });
    expect(plain).toMatchObject({ busy: false, unseen: false, failed: false });
  });

  it("builds the tooltip as host name · folder, unknown hosts fall back to their id", () => {
    const [local, remote, unknown] = tabDescriptions(
      [tab({ hostId: "local" }), tab({ hostId: "mx", cwd: "/srv/web" }), tab({ hostId: "gone" })],
      null,
      hostName,
      "New session",
    );
    expect(local.tooltip).toBe("This computer · /work/a");
    expect(remote.tooltip).toBe("Host mx · /srv/web");
    expect(unknown.tooltip).toBe("Host gone · /work/a");
  });

  it("uses the fallback title for a session without a name", () => {
    const [named, blank] = tabDescriptions(
      [tab({ title: "Alpha" }), tab({ title: "" })],
      null,
      hostName,
      "New session",
    );
    expect(named.title).toBe("Alpha");
    expect(blank.title).toBe("New session");
  });

  it("shows the saved name of the session before its title, like the list does", () => {
    const [saved, blankName] = tabDescriptions(
      [tab({ name: "  Alpha ", title: "Beta" }), tab({ name: "", title: "Beta" })],
      null,
      hostName,
      "New session",
    );
    expect(saved.title).toBe("Alpha");
    // an empty name falls back to the title, so tab and list row stay the same
    expect(blankName.title).toBe("Beta");
  });

  it("lets the temporary tab name win over the saved name and the title, in the bar only", () => {
    const [renamed, blankTabName] = tabDescriptions(
      [tab({ name: "Alpha", tabName: "  Kurzer Name " }), tab({ name: "Alpha", tabName: "" })],
      null,
      hostName,
      "New session",
    );
    expect(renamed.title).toBe("Kurzer Name");
    // an empty temporary name removes it again: the saved name shows
    expect(blankTabName.title).toBe("Alpha");
  });

  it("describes the tabs in the order they were given", () => {
    const tabs = [
      tab({ key: "x|1", title: "One" }),
      tab({ key: "x|2", title: "Two" }),
      tab({ key: "x|3", title: "Three" }),
    ];
    expect(tabDescriptions(tabs, null, hostName, "New session").map((d) => d.key)).toEqual(["x|1", "x|2", "x|3"]);
  });
});

describe("orderTabKeys (the bar order follows the sessionMeta entries)", () => {
  it("orders the keys by their position in the meta entries", () => {
    const meta = ["a|1", "b|2", "c|3"];
    expect(orderTabKeys(["c|3", "a|1", "b|2"], meta)).toEqual(["a|1", "b|2", "c|3"]);
  });

  it("keeps keys without a meta entry at the end, in their given order", () => {
    expect(orderTabKeys(["new|5", "a|1", "new|6"], ["a|1"])).toEqual(["a|1", "new|5", "new|6"]);
  });

  it("does not change when a field of an entry changes (renaming keeps the order)", () => {
    // the order of Object.keys of the settings object survives field changes – only new keys go to the end
    const before = ["a|1", "b|2"];
    const after = ["a|1", "b|2"]; // same entries, a field renamed inside them
    expect(orderTabKeys(["a|1", "b|2"], before)).toEqual(orderTabKeys(["a|1", "b|2"], after));
  });
});

describe("restorableTabs (the pinned tabs that are not open, SessionMeta.tabPin)", () => {
  const metas = {
    "local|/s/a.json": { tabPin: true, name: "Alpha" },
    "local|/s/b.json": { tabPin: true, tabName: "Kurz" },
    "local|/s/c.json": {}, // closed before the restart
    "local|new-xyz": { tabPin: true, cwd: "/work/new", name: "Neu" },
    "mx|/s/gone.json": { tabPin: true }, // no folder found anywhere
  };
  // the real findCwd falls back to the host's default folder; here only the unknown host "mx" finds nothing
  const findCwd = (hostId: string, path: string) => (hostId === "mx" ? "" : `/work${path}`);

  it("returns the marked sessions that are not open, with host, folder and names", () => {
    const out = restorableTabs(metas, [], findCwd);
    expect(out).toEqual([
      {
        key: "local|/s/a.json",
        hostId: "local",
        path: "/s/a.json",
        cwd: "/work/s/a.json",
        name: "Alpha",
        tabName: "",
        pending: false,
      },
      {
        key: "local|/s/b.json",
        hostId: "local",
        path: "/s/b.json",
        cwd: "/work/s/b.json",
        name: "",
        tabName: "Kurz",
        pending: false,
      },
      {
        key: "local|new-xyz",
        hostId: "local",
        path: "",
        cwd: "/work/new",
        name: "Neu",
        tabName: "",
        pending: true,
      },
    ]);
  });

  it("drops sessions that are open right now and those without a folder", () => {
    const out = restorableTabs(metas, ["local|/s/a.json"], findCwd);
    expect(out.map((r) => r.key)).toEqual(["local|/s/b.json", "local|new-xyz"]);
  });

  it("follows the order of the meta entries", () => {
    const out = restorableTabs(
      { "x|1": { tabPin: true, cwd: "/w" }, "x|2": { tabPin: true, cwd: "/w" } },
      [],
      () => "/w",
    );
    expect(out.map((r) => r.key)).toEqual(["x|1", "x|2"]);
  });
});

describe("drag & drop order", () => {
  it("a dragged place (tabPos) wins over the meta order, tabs without one follow", () => {
    const pos: Record<string, number> = { c: 1, a: 2 };
    expect(orderTabKeys(["a", "b", "c", "d"], ["b", "a", "c"], (k) => pos[k])).toEqual(["c", "a", "b", "d"]);
  });

  it("moveKey puts the key before the target index of the original list", () => {
    expect(moveKey(["a", "b", "c", "d"], "a", 3)).toEqual(["b", "c", "a", "d"]);
    expect(moveKey(["a", "b", "c", "d"], "d", 0)).toEqual(["d", "a", "b", "c"]);
    expect(moveKey(["a", "b", "c"], "a", 3)).toEqual(["b", "c", "a"]);
    // dropped on its own place: nothing moves
    expect(moveKey(["a", "b", "c"], "b", 1)).toEqual(["a", "b", "c"]);
    expect(moveKey(["a", "b", "c"], "b", 2)).toEqual(["a", "b", "c"]);
    expect(moveKey(["a", "b"], "x", 0)).toEqual(["a", "b"]);
  });
});

describe("missingTabPlaces", () => {
  it("puts pinned sessions without a place behind the others, always in the same order", () => {
    const metas = {
      "h|c": { tabPin: true, name: "Sonos" },
      "h|a": { tabPin: true, tabPos: 4, name: "Zuerst" },
      "h|b": { tabPin: true, name: "Einkauf" },
      "h|d": { name: "not pinned" },
    };
    const places = [...missingTabPlaces(metas)];
    expect(places).toEqual([
      ["h|b", 5],
      ["h|c", 6],
    ]);
    expect([...missingTabPlaces(Object.fromEntries(Object.entries(metas).reverse()))]).toEqual(places);
    expect(missingTabPlaces({}).size).toBe(0);
  });
});
