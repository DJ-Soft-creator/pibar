// Version check of the webapp (client/src/freshVersionPlan.ts): a home screen app keeps its old page after a deploy
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildOf, nextStep } from "../client/src/freshVersionPlan.js";

const page = (js: string, css = "index-Aa1.css") =>
  `<head><script type="module" crossorigin src="/assets/${js}"></script><link rel="stylesheet" href="/assets/${css}"></head>`;

test("buildOf: script and style count, order and repeats do not", () => {
  assert.equal(buildOf(page("index-Bb-2_.js")), "/assets/index-Aa1.css /assets/index-Bb-2_.js");
  assert.notEqual(buildOf(page("index-B.js", "index-X.css")), buildOf(page("index-B.js", "index-Y.css")));
  assert.equal(buildOf(page("index-B.js") + page("index-B.js")), buildOf(page("index-B.js")));
  assert.equal(buildOf('<script type="module" src="/src/main.ts"></script>'), "");
});

test("nextStep: loads a new version only when nothing gets lost, and only once", () => {
  assert.equal(nextStep("a", "a", "", true), "none");
  assert.equal(nextStep("a", "b", "", true), "reload");
  assert.equal(nextStep("a", "b", "", false), "offer");
  assert.equal(nextStep("a", "b", "b", true), "offer");
});

test("nextStep: a login page of a proxy or the dev server changes nothing", () => {
  assert.equal(nextStep("a", "", "", true), "none");
  assert.equal(nextStep("", "b", "", true), "none");
});
