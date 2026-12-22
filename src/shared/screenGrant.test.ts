// Tests of the time without questions for screen requests and of the check whether a model takes images.
import { describe, expect, it } from "vitest";
import { grantLeft, grantMinutes, grantUntil, imageProblem, isGranted, minutesLabel } from "./screenGrant";

describe("time without questions", () => {
  it("reads minutes and hours, also with a comma", () => {
    expect(grantMinutes("20", "min")).toBe(20);
    expect(grantMinutes("1,5", "h")).toBe(90);
    expect(grantMinutes("0.1", "min")).toBe(1);
    expect(grantMinutes("99", "h")).toBe(24 * 60);
  });

  it("refuses what is no time", () => {
    for (const v of ["", " ", "0", "-5", "abc", "Infinity"]) expect(grantMinutes(v, "min")).toBeNull();
  });

  it("is over exactly at its end, and 0 minutes never grant anything", () => {
    const until = grantUntil(15, 1000);
    expect(isGranted(until, until - 1)).toBe(true);
    expect(isGranted(until, until)).toBe(false);
    expect(grantUntil(0, 1000)).toBe(0);
    expect(grantUntil(NaN, 1000)).toBe(0);
    expect(isGranted(0, 1000)).toBe(false);
  });

  it("names the time that is left", () => {
    expect(grantLeft(90 * 60_000, 0)).toBe("1 h 30 min");
    expect(grantLeft(61_000, 0)).toBe("2 min");
    expect(grantLeft(5, 5)).toBe("");
    expect(minutesLabel(120)).toBe("2 h");
  });
});

describe("models without image input", () => {
  it("warns only when Pi says so", () => {
    expect(imageProblem({ id: "qwen", input: ["text"] })).toContain("qwen");
    expect(imageProblem({ id: "qwen", input: ["text", "image"] })).toBe("");
    expect(imageProblem({ id: "qwen" })).toBe("");
    expect(imageProblem(null)).toBe("");
  });
});
