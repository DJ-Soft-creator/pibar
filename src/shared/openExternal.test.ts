// Tests for opening chat links: kind detection, the per-kind session memory and openLink's branches
// (browser vs. desktop, foreign schemes, remembered choice). DOM-heavy picker drawing is not tested here
// (vitest runs without a DOM); ./dom and ./api are mocked.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, type OpenApp } from "./api";
import { openModal, toast } from "./dom";
import { _forget, _getRemembered, _setRemembered, kindForUrl, openLink } from "./openExternal";

vi.mock("./api", () => ({
  api: {
    openListApps: vi.fn(async () => []),
    openExternal: vi.fn(async () => {}),
  },
}));

vi.mock("./dom", () => ({
  // Minimal element stub: the picker appends buttons and reads the checkbox, no real DOM needed
  h: vi.fn(() => ({ append: vi.fn(), checked: true })),
  openModal: vi.fn(() => () => {}),
  toast: vi.fn(),
  errMsg: (e: unknown) => (e instanceof Error ? e.message : String(e)),
}));

const safari: OpenApp = { name: "Safari", path: "/Applications/Safari.app" };
const preview: OpenApp = { name: "Preview", path: "/System/Applications/Preview.app" };

/** window without (browser) or with (desktop) the Tauri marker */
function stubWindow(desktop: boolean) {
  const open = vi.fn();
  vi.stubGlobal("window", desktop ? { open, __TAURI_INTERNALS__: {} } : { open });
  return open;
}

beforeEach(() => {
  vi.clearAllMocks();
  _forget("web");
  _forget("pdf");
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("kindForUrl", () => {
  it("detects .pdf paths, ignoring query, hash and case", () => {
    expect(kindForUrl("https://example.org/doc.pdf")).toBe("pdf");
    expect(kindForUrl("https://example.org/doc.PDF?v=2#page=3")).toBe("pdf");
    expect(kindForUrl("http://example.org/a/b.PdF#x")).toBe("pdf");
  });

  it("everything else is web", () => {
    expect(kindForUrl("https://example.org/page.html")).toBe("web");
    expect(kindForUrl("https://example.org/pdf")).toBe("web");
    expect(kindForUrl("https://example.org/page?file=a.pdf")).toBe("web");
    expect(kindForUrl("not a url")).toBe("web");
    expect(kindForUrl("")).toBe("web");
  });
});

describe("session memory", () => {
  it("starts empty, remembers and forgets per kind", () => {
    expect(_getRemembered("web")).toBeUndefined();
    _setRemembered("web", safari);
    expect(_getRemembered("web")).toBe(safari);
    _forget("web");
    expect(_getRemembered("web")).toBeUndefined();
  });

  it("web and pdf are independent, null means system default", () => {
    _setRemembered("web", safari);
    _setRemembered("pdf", null);
    expect(_getRemembered("web")).toBe(safari);
    expect(_getRemembered("pdf")).toBeNull();
    _forget("pdf");
    expect(_getRemembered("web")).toBe(safari);
    expect(_getRemembered("pdf")).toBeUndefined();
    _setRemembered("pdf", preview);
    expect(_getRemembered("pdf")).toBe(preview);
  });
});

describe("openLink", () => {
  it("in a browser (webapp) it uses window.open, no invoke", async () => {
    const open = stubWindow(false);
    await openLink("https://example.org/a.pdf");
    expect(open).toHaveBeenCalledWith("https://example.org/a.pdf", "_blank", "noopener");
    expect(api.openExternal).not.toHaveBeenCalled();
    expect(openModal).not.toHaveBeenCalled();
  });

  it("on the desktop only http/https are handled", async () => {
    stubWindow(true);
    await openLink("ftp://example.org/file");
    await openLink("file:///etc/passwd");
    await openLink("notaurl");
    expect(api.openExternal).not.toHaveBeenCalled();
    expect(openModal).not.toHaveBeenCalled();
    expect(toast).not.toHaveBeenCalled();
  });

  it("a remembered app opens directly, without the picker", async () => {
    stubWindow(true);
    _setRemembered("web", safari);
    await openLink("https://example.org/page");
    expect(api.openExternal).toHaveBeenCalledWith("https://example.org/page", safari.path);
    expect(openModal).not.toHaveBeenCalled();
    expect(toast).toHaveBeenCalledWith("Opened with Safari", "info", 5000, {
      label: "Change",
      run: expect.any(Function) as () => void,
    });
  });

  it("a remembered system default passes null and uses the pdf memory for PDFs", async () => {
    stubWindow(true);
    _setRemembered("pdf", null);
    _setRemembered("web", safari);
    await openLink("https://example.org/doc.PDF?x=1");
    expect(api.openExternal).toHaveBeenCalledWith("https://example.org/doc.PDF?x=1", null);
    expect(toast).toHaveBeenCalledWith("Opened with System default", "info", 5000, expect.anything());
  });

  it("an open error becomes an error toast", async () => {
    stubWindow(true);
    _setRemembered("web", safari);
    vi.mocked(api.openExternal).mockRejectedValueOnce("open failed");
    await openLink("https://example.org/page");
    expect(toast).toHaveBeenCalledWith("open failed", "err");
  });

  it("without a remembered choice it asks (picker), no direct open", async () => {
    stubWindow(true);
    await openLink("https://example.org/page");
    expect(api.openExternal).not.toHaveBeenCalled();
    expect(openModal).toHaveBeenCalled();
  });
});
