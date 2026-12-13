// howto.test.mjs — built-in How-to library fallback + editor step helpers.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { normalizeExerciseName, howtoFor, stepsToText, parseStepsText, HOWTO_COUNT } from "../web/js/howto.js";

test("howto: library covers the personal-site exercises", () => {
  assert.equal(HOWTO_COUNT, 34);
});

test("howto: exact and normalized name lookup", () => {
  assert.equal(normalizeExerciseName("Bench Press (rig bar + bench)"), "bench press rig bar bench");
  assert.equal(normalizeExerciseName("  Push-up!! "), "push up");
  const h = howtoFor({ name: "Bench Press (rig bar + bench)" });
  assert.equal(h.steps.length, 4);
  assert.match(h.avoid, /Flaring elbows/);
  assert.equal(howtoFor({ name: "push-up" }).steps.length, 4);
});

test("howto: alias lookup for short/common names", () => {
  for (const name of ["Cable Fly", "Leg Curl", "Bulgarian Split Squat", "Interval Cardio", "Triceps Rope Pushdown", "Lateral Raise"]) {
    const h = howtoFor({ name });
    assert.ok(h && h.steps.length >= 1 && h.avoid, name);
  }
});

test("howto: plan-provided steps/avoid win over the library", () => {
  const h = howtoFor({ name: "Plank", steps: ["My own step"], avoid: "My own avoid" });
  assert.deepEqual(h, { steps: ["My own step"], avoid: "My own avoid" });
  // Per-field fallback: plan steps kept, library avoid fills in.
  const partial = howtoFor({ name: "Plank", steps: ["My own step"] });
  assert.deepEqual(partial.steps, ["My own step"]);
  assert.ok(partial.avoid.length > 0);
});

test("howto: unknown exercise with no plan steps returns null", () => {
  assert.equal(howtoFor({ name: "Zercher Carry" }), null);
  assert.equal(howtoFor(null), null);
  assert.equal(howtoFor({}), null);
});

test("howto: every template exercise resolves steps + avoid", () => {
  for (const f of ["starter-plan.json", "plan-4day.json", "plan-3day.json", "plan-2day.json"]) {
    const plan = JSON.parse(readFileSync(new URL(`../web/${f}`, import.meta.url), "utf8"));
    for (const day of plan.days) {
      for (const ex of day.exercises) {
        assert.ok(Array.isArray(ex.steps) && ex.steps.length >= 1, `${f} ${ex.name} steps in plan`);
        assert.ok(typeof ex.avoid === "string" && ex.avoid.length > 0, `${f} ${ex.name} avoid in plan`);
        // And the library alone would cover it for pre-existing saved plans.
        const lib = howtoFor({ name: ex.name });
        assert.ok(lib && lib.steps && lib.avoid, `${f} ${ex.name} library fallback`);
      }
    }
  }
});

test("howto: editor steps text round-trips", () => {
  assert.equal(stepsToText(["a", "b"]), "a\nb");
  assert.equal(stepsToText(null), "");
  assert.deepEqual(parseStepsText(" a \n\n b \n"), ["a", "b"]);
  assert.equal(parseStepsText("  \n "), null);
  assert.equal(parseStepsText(null), null);
});
