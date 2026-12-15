import { describe, expect, it } from "vitest";
import type { HostPlace } from "./api";
import { folderLook, hostUnits, orderHosts, patchedLook, placesOf, storePlaces } from "./listFolders";
import { fileInFolder, moveFolder, moveProject } from "./projects";

const hosts = ["a", "b", "c"].map((id) => ({ id }));
const ids = (saved: HostPlace[]) => orderHosts(hosts, saved).map((x) => x.id);
const units = (saved: HostPlace[]) =>
  hostUnits(hosts, saved).map((u) => (u.folder ? `${u.folder}:` : "") + u.hosts.map((x) => x.id).join(","));

describe("look of a folder", () => {
  it("keeps project folders and host folders of the same name apart", () => {
    const list = [patchedLook([], "p", "Work", { color: "red" }), patchedLook([], "h", "Work", { collapsed: true })];
    expect(folderLook(list, "p", "Work")).toEqual({ id: "p:Work", color: "red" });
    expect(folderLook(list, "h", "Work")).toEqual({ id: "h:Work", collapsed: true });
    expect(folderLook(list, "p", "Other")).toBeUndefined();
  });

  it("a patch keeps the rest, no colour drops the field", () => {
    const list = [patchedLook([], "p", "Work", { color: "red", collapsed: true })];
    expect(patchedLook(list, "p", "Work", { collapsed: false })).toEqual({
      id: "p:Work",
      color: "red",
      collapsed: false,
    });
    expect(patchedLook(list, "p", "Work", { color: "" })).toEqual({ id: "p:Work", collapsed: true });
    expect(list[0]!.color).toBe("red");
  });
});

describe("places of the hosts", () => {
  it("without places the hosts keep their order; a new host goes to the end", () => {
    expect(ids([])).toEqual(["a", "b", "c"]);
    expect(
      ids([
        { id: "c", order: 10 },
        { id: "b", order: 20 },
      ]),
    ).toEqual(["c", "b", "a"]);
  });

  it("files, moves and takes out hosts with the logic of the projects", () => {
    let saved = storePlaces([], fileInFolder(placesOf(hosts, []), ["a", "c"], "Lab"));
    expect(units(saved)).toEqual(["Lab:a,c", "b"]);
    saved = storePlaces(saved, moveFolder(placesOf(hosts, saved), "Lab", { projectId: "b" }, true));
    expect(units(saved)).toEqual(["b", "Lab:a,c"]);
    // dropped on a loose host: out of the folder
    saved = storePlaces(saved, moveProject(placesOf(hosts, saved), "c", "b", false));
    expect(units(saved)).toEqual(["c", "b", "Lab:a"]);
  });

  it("a move does not touch the saved places, and places of unknown hosts stay", () => {
    const saved: HostPlace[] = [{ id: "gone", order: 5 }];
    const changed = moveProject(placesOf(hosts, saved), "c", "a", false);
    expect(saved).toEqual([{ id: "gone", order: 5 }]);
    expect(storePlaces(saved, changed).map((p) => p.id)).toContain("gone");
    expect(ids(storePlaces(saved, changed))).toEqual(["c", "a", "b"]);
  });
});
