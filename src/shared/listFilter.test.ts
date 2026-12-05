import { describe, expect, it } from "vitest";
import { effectiveCollapsed, filterSet, passesFilter, scopedHosts, toggledColors } from "./listFilter";

describe("session list filter", () => {
  it("keeps everything without a filter", () => {
    expect(filterSet("all", [])).toBe(false);
    expect(passesFilter({}, "all", [])).toBe(true);
    expect(passesFilter({ color: "red" }, "all", [])).toBe(true);
  });
  it("knows when a filter is set", () => {
    expect(filterSet("active", [])).toBe(true);
    expect(filterSet("all", ["red"])).toBe(true);
  });
  it("active keeps running, unread and open sessions", () => {
    expect(passesFilter({ running: true }, "active", [])).toBe(true);
    expect(passesFilter({ unread: true }, "active", [])).toBe(true);
    expect(passesFilter({ open: true }, "active", [])).toBe(true);
    expect(passesFilter({}, "active", [])).toBe(false);
  });
  it("filters by colour, none counts as its own colour", () => {
    expect(passesFilter({ color: "red" }, "all", ["red"])).toBe(true);
    expect(passesFilter({ color: "blue" }, "all", ["red"])).toBe(false);
    expect(passesFilter({}, "all", ["none"])).toBe(true);
    expect(passesFilter({ color: "red" }, "all", ["red", "blue"])).toBe(true);
  });
  it("colour and active both have to hold", () => {
    expect(passesFilter({ running: true, color: "red" }, "active", ["blue"])).toBe(false);
    expect(passesFilter({ running: true, color: "blue" }, "active", ["blue"])).toBe(true);
  });
});

describe("scope of a view", () => {
  const hosts = [{ id: "a" }, { id: "b" }, { id: "c" }];
  it("without a filter the host tab narrows the list", () => {
    expect(scopedHosts(hosts, "all", "all", [])).toEqual(hosts);
    expect(scopedHosts(hosts, "", "all", [])).toEqual(hosts);
    expect(scopedHosts(hosts, "b", "all", [])).toEqual([{ id: "b" }]);
  });
  it("a colour filter reaches across all hosts, whatever tab is chosen", () => {
    expect(scopedHosts(hosts, "b", "all", ["orange"])).toEqual(hosts);
    expect(scopedHosts(hosts, "b", "all", ["none"])).toEqual(hosts);
  });
  it("the working view reaches across all hosts too", () => {
    expect(scopedHosts(hosts, "b", "active", [])).toEqual(hosts);
    expect(scopedHosts(hosts, "b", "active", ["red"])).toEqual(hosts);
  });
  it("a set filter shows a collapsed host with hits open", () => {
    expect(effectiveCollapsed(true, true, "all", ["orange"])).toBe(false);
    expect(effectiveCollapsed(true, true, "active", [])).toBe(false);
    expect(effectiveCollapsed(false, true, "all", ["orange"])).toBe(false);
  });
  it("without hits or without a filter the collapse state stands", () => {
    expect(effectiveCollapsed(true, false, "all", ["orange"])).toBe(true);
    expect(effectiveCollapsed(true, true, "all", [])).toBe(true);
    expect(effectiveCollapsed(false, false, "all", [])).toBe(false);
  });
});

describe("toggling colours of the filter", () => {
  it("adds a colour that is not chosen yet", () => {
    expect(toggledColors([], "red")).toEqual(["red"]);
    expect(toggledColors(["red"], "blue")).toEqual(["red", "blue"]);
    expect(toggledColors(["red"], "none")).toEqual(["red", "none"]);
  });
  it("removes a chosen colour and keeps the order of the rest", () => {
    expect(toggledColors(["red"], "red")).toEqual([]);
    expect(toggledColors(["red", "blue", "none"], "blue")).toEqual(["red", "none"]);
  });
  it("does not change the array it was given", () => {
    const colors = ["red"];
    toggledColors(colors, "blue");
    toggledColors(colors, "red");
    expect(colors).toEqual(["red"]);
  });
});
