// The rule behind the session tab bar (src/main/sessionTabs.ts): which tab is active, which marks it carries and
// what its tooltip says – computed from plain fields, without DOM or state.
import { describe, expect, it } from "vitest";
import { tabDescriptions, type TabLike } from "./sessionTabs";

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
      [tab({ name: "  Alpha " }), tab({ name: "", title: "Beta" })],
      null,
      hostName,
      "New session",
    );
    expect(saved.title).toBe("Alpha");
    // an empty name falls back to the title, so tab and list row stay the same
    expect(blankName.title).toBe("Beta");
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
