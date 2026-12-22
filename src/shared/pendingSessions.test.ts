// Tests for sessions without a file yet: stable ids, pending-key recognition, placeholder rows and the migration
// of their meta to the file key (src/shared/pendingSessions.ts).
import { describe, expect, it } from "vitest";
import {
  isPendingKey,
  isPlaceholder,
  migratedMeta,
  newPendingId,
  placeholdersOf,
  pendingIdOf,
} from "./pendingSessions";

describe("newPendingId", () => {
  it("starts with new- and encodes the creation time", () => {
    const id = newPendingId(1700000000000, 0.5);
    expect(id.startsWith("new-")).toBe(true);
    expect(id).toBe(`new-${(1700000000000).toString(36)}-${(0.5).toString(36).slice(2, 8).padEnd(6, "0")}`);
  });

  it("different times or randomness give different ids", () => {
    expect(newPendingId(1000, 0.1)).not.toBe(newPendingId(1001, 0.1));
    expect(newPendingId(1000, 0.1)).not.toBe(newPendingId(1000, 0.2));
  });
});

describe("isPendingKey", () => {
  it("recognises stable ids and the old process counters", () => {
    expect(isPendingKey("h|new-lq1abc-x2y3z4")).toBe(true);
    expect(isPendingKey("h|new-3")).toBe(true);
  });

  it("file paths and malformed keys are not pending", () => {
    expect(isPendingKey("h|/home/u/.pi/agent/sessions/a.jsonl")).toBe(false);
    expect(isPendingKey("h|/tmp/new-session.jsonl")).toBe(false);
    expect(isPendingKey("new-3")).toBe(false);
    expect(isPendingKey("h|")).toBe(false);
  });
});

describe("isPlaceholder / placeholdersOf", () => {
  const meta = {
    "h|new-a-1": { cwd: "~/p", createdAt: 1000, name: "Idea" },
    "h|new-b-2": { cwd: "~/q", createdAt: 2000 },
    "h|new-old-3": { color: "red" }, // old in-memory key: no cwd, no row of its own
    "h|/a.jsonl": { name: "Saved" },
    "other|new-c-3": { cwd: "~/r", createdAt: 3000 },
  };

  it("only pending keys with a working folder are placeholders", () => {
    expect(isPlaceholder("h|new-a-1", meta["h|new-a-1"])).toBe(true);
    expect(isPlaceholder("h|new-old-3", meta["h|new-old-3"])).toBe(false);
    expect(isPlaceholder("h|/a.jsonl", meta["h|/a.jsonl"])).toBe(false);
    expect(isPlaceholder("h|new-a-1", undefined)).toBe(false);
  });

  it("lists a host's placeholders without open tabs, other hosts stay out", () => {
    const rows = placeholdersOf(meta, "h", new Set(["h|new-b-2"]));
    expect(rows.map((r) => r.key)).toEqual(["h|new-a-1"]);
    expect(rows[0]!.meta.name).toBe("Idea");
    expect(placeholdersOf(meta, "other", new Set()).map((r) => r.key)).toEqual(["other|new-c-3"]);
    expect(placeholdersOf(undefined, "h", new Set())).toEqual([]);
  });
});

describe("migratedMeta", () => {
  it("drops the placeholder fields and keeps the organisation", () => {
    const m = { cwd: "~/p", createdAt: 1000, name: "Idea", color: "red", group: "g1", pinned: false };
    expect(migratedMeta(m)).toEqual({ name: "Idea", color: "red", group: "g1", pinned: false });
    expect(m.cwd).toBe("~/p"); // the original is not touched
  });
});

describe("pendingIdOf", () => {
  it("gives the id a reopened session has to keep, so no second one is created", () => {
    expect(pendingIdOf("h|new-a-1")).toBe("new-a-1");
    expect(pendingIdOf("h|/a.jsonl")).toBeUndefined();
  });
});
