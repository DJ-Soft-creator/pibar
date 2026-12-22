// Tests of the readable tool cards: the language of a file, the parts of a tool call's arguments – nothing Pi sent may
// disappear from the card – and which results are highlighted.
import { describe, expect, it } from "vitest";
import { langForPath, resultLang, toolArgParts } from "./toolArgsView";

describe("langForPath", () => {
  it("maps extensions to highlight.js languages", () => {
    expect(langForPath("/root/x/sonos-say.sh")).toBe("bash");
    expect(langForPath("src/a.ts")).toBe("ts");
    expect(langForPath("a.yml")).toBe("yaml");
    expect(langForPath("Dockerfile")).toBe("dockerfile");
    expect(langForPath("notes")).toBe("");
    expect(langForPath("a.unknownext")).toBe("");
    expect(langForPath(undefined)).toBe("");
  });
});

describe("toolArgParts", () => {
  it("shows a bash command as a bash block", () => {
    expect(toolArgParts("bash", { command: "ls -la", timeout: 30 })).toEqual([
      { kind: "meta", key: "timeout", value: "30" },
      { kind: "code", label: "command", code: "ls -la", lang: "bash" },
    ]);
  });

  it("splits the edits of an edit call into old and new blocks in the file's language", () => {
    const parts = toolArgParts("edit", {
      path: "/a/b.sh",
      edits: [
        { oldText: "a", newText: "b" },
        { oldText: "c", newText: "d" },
      ],
    });
    expect(parts[0]).toEqual({ kind: "meta", key: "path", value: "/a/b.sh" });
    expect(parts.slice(1)).toEqual([
      { kind: "code", label: "− 1", code: "a", lang: "bash", tone: "del" },
      { kind: "code", label: "+ 1", code: "b", lang: "bash", tone: "add" },
      { kind: "code", label: "− 2", code: "c", lang: "bash", tone: "del" },
      { kind: "code", label: "+ 2", code: "d", lang: "bash", tone: "add" },
    ]);
  });

  it("knows a single top-level pair", () => {
    const parts = toolArgParts("edit", { file_path: "x.py", old_string: "a", new_string: "b" });
    expect(parts.map((p) => (p.kind === "code" ? p.label + p.lang : p.key))).toEqual(["file_path", "−py", "+py"]);
  });

  it("shows edits with other field names, extra fields and plain strings as JSON", () => {
    const codes = (edits: unknown[]) =>
      toolArgParts("edit", { path: "a.ts", edits })
        .slice(1)
        .map((p) => (p.kind === "code" ? [p.label, p.code.replace(/\s+/g, "")] : p));
    expect(codes([{ search: "a", replace: "b" }])).toEqual([["edits", '{"search":"a","replace":"b"}']]);
    expect(codes([{ oldText: "x", newText: "y", replaceAll: true }, "raw"])).toEqual([
      ["− 1", "x"],
      ["+ 1", "y"],
      ["edits 1", '{"replaceAll":true}'],
      ["edits 2", '"raw"'],
    ]);
    expect(codes([])).toEqual([["edits", "[]"]]);
  });

  it("keeps the other fields next to a top-level pair", () => {
    const parts = toolArgParts("edit", { path: "a.ts", old_string: "a", new_string: "b", replace_all: true });
    expect(parts.map((p) => (p.kind === "code" ? p.label : p.key))).toEqual(["path", "replace_all", "−", "+"]);
  });

  it("highlights a write's content and keeps other objects as JSON", () => {
    const parts = toolArgParts("write", { path: "a.json", content: "{}", opts: { x: 1 } });
    expect(parts).toEqual([
      { kind: "meta", key: "path", value: "a.json" },
      { kind: "code", label: "content", code: "{}", lang: "json" },
      { kind: "code", label: "opts", code: '{\n  "x": 1\n}', lang: "json" },
    ]);
  });

  it("puts long or multi-line strings into a block", () => {
    const parts = toolArgParts("custom", { q: "line1\nline2", short: "x" });
    expect(parts).toEqual([
      { kind: "meta", key: "short", value: "x" },
      { kind: "code", label: "q", code: "line1\nline2", lang: "" },
    ]);
  });

  it("returns nothing without arguments", () => {
    expect(toolArgParts("x", undefined)).toEqual([]);
  });
});

describe("resultLang", () => {
  it("highlights only read results", () => {
    expect(resultLang("read", { path: "a.ts" })).toBe("ts");
    expect(resultLang("bash", { command: "cat a.ts" })).toBe("");
  });
});
