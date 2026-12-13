// planfmt.test.mjs — muscle mapping and formatting helpers.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { muscleGroupFor, muscleImageFor, formatSetsReps, formatRest, formatDuration } from "../web/js/planfmt.js";
import { buildImportPrompt } from "../web/js/planfmt.js";
import { validatePlan } from "../worker/validatePlan.js";

const starter = JSON.parse(readFileSync(new URL("../web/starter-plan.json", import.meta.url), "utf8"));

test("muscleGroupFor: every starter-plan target maps to a group (or null for cardio)", () => {
  const expected = {
    "Chest, front delts, triceps": "chest",
    "Upper chest, front delts": "chest",
    "Shoulders, triceps": "shoulders",
    "Side delts (shoulder width)": "shoulders",
    "Triceps": "triceps",
    "Chest (stretch + squeeze)": "chest",
    "Core, abs": "core",
    "Quads, glutes, core": "quads",
    "Hamstrings, glutes, lower back": "hamstrings",
    "Quads, glutes": "quads",
    "Hamstrings": "hamstrings",
    "Calves": "calves",
    "Lower abs, hip flexors": "core",
    "Conditioning, fat loss": null,
    "Abs, obliques": "core",
    "Obliques (love-handle area)": "core",
    "Obliques, deep core": "core",
    "Lats, upper back, biceps": "back",
    "Mid-back, lats, biceps": "back",
    "Rear delts, upper back (posture)": "shoulders",
    "Biceps, forearms": "biceps",
    "Biceps": "biceps",
    "Quads": "quads",
    "Glutes, hamstrings": "glutes",
    "Quads, glutes (single leg)": "quads",
    "Lower abs, core": "core",
  };
  const seen = new Set();
  for (const day of starter.days) {
    for (const ex of day.exercises) {
      seen.add(ex.target);
      assert.equal(muscleGroupFor(ex.target), expected[ex.target], ex.target);
      const img = muscleImageFor(ex.target);
      if (expected[ex.target]) assert.ok(img && img.startsWith("assets/muscles/"), ex.target);
      else assert.equal(img, null, ex.target);
    }
  }
  assert.equal(seen.size, Object.keys(expected).length, "test covers every distinct target in the starter plan");
});

test("formatSetsReps / formatRest / formatDuration", () => {
  assert.equal(formatSetsReps({ sets: 3, reps_min: 8, reps_max: 10 }), "3 × 8–10");
  assert.equal(formatSetsReps({ sets: 3, reps_min: 10, reps_max: 10 }), "3 × 10");
  assert.equal(formatSetsReps({ sets: 3, duration_seconds: 50 }), "3 × 50s");
  assert.equal(formatSetsReps({ sets: 8, duration_seconds: 180 }), "8 × 3:00");
  assert.equal(formatRest(90), "90s");
  assert.equal(formatRest(120), "2 min");
  assert.equal(formatRest(0), "—");
  assert.equal(formatDuration(45), "45s");
  assert.equal(formatDuration(90), "1:30");
});

test("buildImportPrompt: example JSON in the prompt passes the real validator", () => {
  const prompt = buildImportPrompt();
  const m = prompt.match(/```json\n([\s\S]*?)\n```/);
  assert.ok(m, "prompt contains a json example");
  const example = JSON.parse(m[1]);
  const result = validatePlan(example);
  assert.deepEqual(result, { ok: true, errors: [] });
  for (const term of ["reps_min", "duration_seconds", "rest_seconds", "mode", "steps", "avoid", "unknown fields are rejected"]) {
    assert.ok(prompt.includes(term), `prompt mentions ${term}`);
  }
});
