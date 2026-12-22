import { describe, expect, it } from "vitest";
import { FONTS, fontCss, normalizeFont } from "./fonts";

describe("fonts", () => {
  it("unknown values count as the system font", () => {
    expect(normalizeFont(undefined)).toBe("system");
    expect(normalizeFont("")).toBe("system");
    expect(normalizeFont("comic")).toBe("system");
    expect(normalizeFont("inter")).toBe("inter");
  });

  it("every font falls back to the system font", () => {
    for (const f of FONTS) expect(fontCss(f.id)).toContain("-apple-system");
    expect(fontCss("inter")).toMatch(/^"Inter Variable"/);
    expect(fontCss("comic")).toBe(fontCss("system"));
  });
});
