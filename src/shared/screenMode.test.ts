import { describe, expect, it } from "vitest";
import { allowedIn, keyLabel, parseScreenRequest, screenAnswer, SCREEN_TAG, type ScreenAction } from "./screenMode";

const req = (body: unknown, title = SCREEN_TAG, method = "input") => ({
  method,
  title,
  placeholder: typeof body === "string" ? body : JSON.stringify(body),
});

describe("screen requests", () => {
  it("reads a screenshot request with its reason", () => {
    expect(parseScreenRequest(req({ v: 1, action: "view", reason: " look at the error " }))).toEqual({
      action: "view",
      reason: "look at the error",
    });
  });
  it("ignores other dialogs and broken JSON", () => {
    expect(parseScreenRequest(req({ action: "view" }, "Name?"))).toBeNull();
    expect(parseScreenRequest(req({ action: "view" }, SCREEN_TAG, "confirm"))).toBeNull();
    expect(parseScreenRequest(req("{oops"))).toBeNull();
    expect(parseScreenRequest(req({ action: "rm" }))).toBeNull();
  });
  it("checks clicks against the screenshot they refer to", () => {
    const click = { action: "click", x: 10, y: 20, imgW: 1280, imgH: 800 };
    expect(parseScreenRequest(req(click))).toEqual({ ...click, button: "left", double: false, reason: undefined });
    expect(parseScreenRequest(req({ ...click, button: "right", double: true }))).toMatchObject({
      button: "right",
      double: true,
    });
    expect(parseScreenRequest(req({ ...click, x: 1300 }))).toBeNull();
    expect(parseScreenRequest(req({ ...click, y: -1 }))).toBeNull();
    expect(parseScreenRequest(req({ ...click, imgW: undefined }))).toBeNull();
    expect(parseScreenRequest(req({ ...click, x: "10" }))).toBeNull();
  });
  it("limits text, keys and scrolling", () => {
    expect(parseScreenRequest(req({ action: "type", text: "" }))).toBeNull();
    expect(parseScreenRequest(req({ action: "type", text: "x".repeat(2001) }))).toBeNull();
    expect(parseScreenRequest(req({ action: "type", text: "hello" }))).toMatchObject({ text: "hello" });
    expect(parseScreenRequest(req({ action: "key", keys: "cmd+c" }))).toMatchObject({ keys: "cmd+c" });
    expect(parseScreenRequest(req({ action: "key", keys: "" }))).toBeNull();
    const scroll = { action: "scroll", x: 1, y: 1, imgW: 100, imgH: 100 };
    expect(parseScreenRequest(req({ ...scroll, direction: "down", amount: 99 }))).toMatchObject({ amount: 30 });
    expect(parseScreenRequest(req({ ...scroll, direction: "down" }))).toMatchObject({ amount: 5 });
    expect(parseScreenRequest(req({ ...scroll, direction: "diagonal" }))).toBeNull();
  });
});

describe("screen modes", () => {
  const view: ScreenAction = { action: "view" };
  const click: ScreenAction = { action: "click", x: 1, y: 1, imgW: 10, imgH: 10 };
  it("off allows nothing, share only screenshots, control everything", () => {
    expect(allowedIn("off", view)).toBe(false);
    expect(allowedIn("off", click)).toBe(false);
    expect(allowedIn("share", view)).toBe(true);
    expect(allowedIn("share", click)).toBe(false);
    expect(allowedIn("control", view)).toBe(true);
    expect(allowedIn("control", click)).toBe(true);
  });
  it("answers with a screenshot or an error", () => {
    expect(JSON.parse(screenAnswer(null, "declined"))).toEqual({ ok: false, error: "declined" });
    expect(JSON.parse(screenAnswer({ data: "abc", mimeType: "image/jpeg", width: 2, height: 1 }))).toEqual({
      ok: true,
      image: "abc",
      mimeType: "image/jpeg",
      width: 2,
      height: 1,
    });
  });
  it("shows shortcuts with Mac symbols", () => {
    expect(keyLabel("cmd+shift+t")).toBe("⌘⇧T");
    expect(keyLabel("enter")).toBe("↩");
    expect(keyLabel("ctrl+alt+F5")).toBe("⌃⌥F5");
  });
});
