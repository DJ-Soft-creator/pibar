// The line above the input (src/main/workLine.ts): what it says about a session. Only the pure part, no page.
import { describe, expect, it, vi } from "vitest";
import { setLang } from "../shared/i18n";

vi.mock("../shared/dom", () => ({ $: vi.fn(), h: vi.fn(() => ({})) }));
vi.mock("./state", () => ({ state: { active: null } }));
const { workState } = await import("./workLine");
setLang("en");

const idle = { starting: 0, alive: true, streaming: false, workSince: 0, activity: "", bg: null };

describe("workState", () => {
  it("says nothing without a session or while Pi is idle", () => {
    expect(workState(null)).toBeNull();
    expect(workState(idle)).toBeNull();
  });
  it("names the running tool and since when Pi works", () => {
    expect(workState({ ...idle, streaming: true, workSince: 5 })).toEqual({ text: "Pi is working …", since: 5 });
    expect(workState({ ...idle, streaming: true, workSince: 5, activity: "bash" })?.text).toBe("Pi is working: bash …");
  });
  it("marks the use of the screen", () => {
    const work = workState({ ...idle, streaming: true, workSince: 5, activity: "screen_click" });
    expect(work).toEqual({ text: "Pi is using your screen …", since: 5, screen: true });
  });
  it("does not mark an app in the background", () => {
    const work = workState({ ...idle, streaming: true, workSince: 5, activity: "app_click" });
    expect(work).toEqual({ text: "Pi is using an app in the background …", since: 5 });
  });
  it("shows a starting session and a run in the background", () => {
    expect(workState({ ...idle, alive: false, starting: 7 })).toEqual({ text: "Session is starting …", since: 7 });
    expect(workState({ ...idle, streaming: true, bg: { handle: 1, started: 9 } })?.since).toBe(9);
  });
});
