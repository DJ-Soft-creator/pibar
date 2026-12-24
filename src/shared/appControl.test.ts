// Tests for operating apps in the background: requests of the extension, allowances per app, answers for Pi.
import { beforeAll, describe, expect, it } from "vitest";
import {
  appAnswer,
  appGranted,
  appListAnswer,
  APPS_TAG,
  appUntil,
  describeApp,
  dropExpired,
  leftLabel,
  parseAppRequest,
  runsQuietly,
  SESSION,
  spanLabel,
  type AppGrants,
  type AppView,
} from "./appControl";
import { setLang } from "./i18n";

beforeAll(() => setLang("en"));

const req = (r: unknown) => parseAppRequest({ method: "input", title: APPS_TAG, placeholder: JSON.stringify(r) });

describe("parseAppRequest", () => {
  it("takes the requests of the extension", () => {
    expect(req({ v: 1, action: "list" })).toEqual({ action: "list", app: "" });
    expect(req({ action: "look", app: " Notes ", reason: "check" })).toMatchObject({ app: "Notes", reason: "check" });
    expect(req({ action: "click", app: "Notes", element: 3 })).toMatchObject({ element: 3, double: false });
    expect(req({ action: "click", app: "Notes", x: 5, y: 6 })).toMatchObject({ x: 5, y: 6 });
    expect(req({ action: "type", app: "Notes", text: "", replace: true })).toMatchObject({ text: "", replace: true });
    expect(req({ action: "scroll", app: "Notes", direction: "down", pages: 99 })).toMatchObject({ pages: 20 });
    expect(req({ action: "menu", app: "Notes", path: ["File", "New"] })).toMatchObject({ path: ["File", "New"] });
    expect(req({ action: "menu", app: "Notes", path: [], list: true })).toMatchObject({ list: true });
  });
  it("refuses everything else", () => {
    for (const r of [
      null,
      { action: "rm", app: "Notes" },
      { action: "look" },
      { action: "click", app: "Notes" },
      { action: "click", app: "Notes", x: 5 },
      { action: "click", app: "Notes", element: -1 },
      { action: "type", app: "Notes", text: "" },
      { action: "type", app: "Notes", text: "x".repeat(5001) },
      { action: "key", app: "Notes" },
      { action: "scroll", app: "Notes", direction: "sideways" },
      { action: "menu", app: "Notes", path: [] },
      { action: "menu", app: "Notes", path: ["File", 3] },
    ])
      expect(req(r), JSON.stringify(r)).toBeNull();
    expect(parseAppRequest({ method: "input", title: "other", placeholder: "{}" })).toBeNull();
    expect(parseAppRequest({ method: "input", title: APPS_TAG, placeholder: "{" })).toBeNull();
  });
});

describe("allowances", () => {
  const now = 1_000_000;
  const grants = (): AppGrants =>
    new Map([
      ["com.apple.Notes", { name: "Notes", until: appUntil(5, now) }],
      ["com.apple.finder", { name: "Finder", until: appUntil(SESSION, now) }],
    ]);
  it("count per app, for a time or for the session", () => {
    const g = grants();
    expect(appGranted(g, "com.apple.Notes", now)).toBe(true);
    expect(appGranted(g, "com.apple.Notes", now + 5 * 60_000)).toBe(false);
    expect(appGranted(g, "com.apple.finder", now + 1e12)).toBe(true);
    expect(appGranted(g, "com.apple.mail", now)).toBe(false);
    expect(dropExpired(g, now + 5 * 60_000)).toEqual(["Notes"]);
    expect([...g.keys()]).toEqual(["com.apple.finder"]);
  });
  it("say whether a request asks", () => {
    const quiet = (r: unknown, at = now) => runsQuietly(grants(), req(r)!, at);
    expect(quiet({ action: "list" })).toBe(true);
    expect(quiet({ action: "look", app: "notes" })).toBe(true);
    expect(quiet({ action: "look", app: "notes" }, now + 1e9)).toBe(false);
    expect(quiet({ action: "look", app: "com.apple.finder" })).toBe(true);
    expect(quiet({ action: "look", app: "Mail" })).toBe(false);
  });
  it("have readable times", () => {
    expect(spanLabel(90)).toBe("1 h 30 min");
    expect(spanLabel(SESSION)).toBe("this session");
    expect(leftLabel(now + 60_000, now)).toBe("1 min");
    expect(leftLabel(Infinity, now)).toBe("this session");
  });
});

describe("answers", () => {
  const view: AppView = {
    image: "abc",
    mimeType: "image/jpeg",
    width: 200,
    height: 100,
    window: 7,
    title: "All notes",
    windows: [
      { id: 7, title: "All notes" },
      { id: 9, title: "Shopping" },
    ],
    elements: ['[1] Button "New" (50,25)'],
    target: "New",
    mark: [50, 25],
    note: "Check it.",
  };
  it("carry text for Pi, caption and mark for the chat", () => {
    const a = JSON.parse(appAnswer("Notes", req({ action: "click", app: "Notes", element: 1 })!, view));
    expect(a).toMatchObject({ ok: true, image: "abc", did: 'Notes · Click "New"', mark: [0.25, 0.25] });
    for (const s of ["Done in Notes.", "Check it.", 'Window 7 "All notes"', '9 "Shopping"', '[1] Button "New"'])
      expect(a.text).toContain(s);
  });
  it("list a menu without a picture", () => {
    const list = req({ action: "menu", app: "Notes", path: ["File"], list: true })!;
    const a = JSON.parse(appAnswer("Notes", list, { ...view, image: null, elements: ["New", "Close"] }));
    expect(a).toEqual({ ok: true, text: "Menu of Notes, File:\nNew\nClose" });
  });
  it("leave blocked apps out of the list", () => {
    const app = (name: string, blocked: boolean) => ({ name, bundle: `x.${name}`, running: true, blocked });
    expect(JSON.parse(appListAnswer([app("Notes", false), app("Terminal", true)])).text).not.toContain("Terminal");
  });
  it("describe a step", () => {
    const d = (r: object) => describeApp("Notes", req({ app: "Notes", ...r })!);
    expect(d({ action: "menu", path: ["File", "New"] })).toBe("Notes · File → New");
    expect(d({ action: "scroll", direction: "down" })).toBe("Notes · scrolled down");
    expect(d({ action: "key", keys: "enter" })).toBe("Notes · ↩");
  });
});
