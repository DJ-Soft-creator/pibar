// Tests for the line about other running sessions: times and order.
import { beforeAll, expect, it } from "vitest";
import { setLang } from "./i18n";
import { orderRuns, sinceLabel } from "./otherRuns";

beforeAll(() => setLang("en"));

it("says for how long", () => {
  const now = 10_000_000;
  expect(sinceLabel(now - 30_000, now)).toBe("for < 1 min");
  expect(sinceLabel(now - 12.9 * 60_000, now)).toBe("for 12 min");
  expect(sinceLabel(now - 90 * 60_000, now)).toBe("for 1 h 30 min");
  expect(sinceLabel(now + 5000, now)).toBe("for < 1 min"); // clocks differ
  expect(sinceLabel(0, now)).toBe("");
});

it("puts the longest first and unknown starts last", () => {
  const run = (key: string, since: number) => ({ key, title: key, since });
  expect(orderRuns([run("x", 0), run("b", 20), run("a", 10)]).map((r) => r.key)).toEqual(["a", "b", "x"]);
});
