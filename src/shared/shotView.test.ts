// Tests for the screenshots in the chat: which tools count, caption and mark of a result.
import { beforeAll, expect, it } from "vitest";
import { setLang } from "./i18n";
import { isShotTool, isShotView, shotInfo } from "./shotView";

beforeAll(() => setLang("en"));

it("knows the tools and views", () => {
  expect(["app_click", "screen_view"].every(isShotTool)).toBe(true);
  expect(isShotTool("bash") || isShotTool(undefined)).toBe(false);
  expect(isShotView("last")).toBe(true);
  expect(isShotView("huge")).toBe(false);
});

it("reads caption and mark, and survives results without them", () => {
  expect(shotInfo("app_click", { did: "Notes · Click", mark: [0.5, 0.1] })).toEqual({
    caption: "Notes · Click",
    mark: [0.5, 0.1],
  });
  expect(shotInfo("screen_view", { ok: true })).toEqual({ caption: "Screenshot", mark: null });
  expect(shotInfo("app_look", null)).toEqual({ caption: "app_look", mark: null });
  expect(shotInfo("app_click", { mark: [2, 0] }).mark).toBeNull();
});
