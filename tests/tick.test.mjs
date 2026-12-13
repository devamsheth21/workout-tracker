// tick.test.mjs — exercise-level tick payloads and done-state helpers.
import test from "node:test";
import assert from "node:assert/strict";
import {
  exerciseTickPayloads,
  countDoneSets,
  isExerciseDone,
  prefillWeightLb,
} from "../web/js/tick.js";

const BENCH = { name: "Bench Press", sets: 4, reps_min: 6, reps_max: 8 };
const PLANK = { name: "Plank", sets: 3, duration_seconds: 45 };

test("tick writes one done row per prescribed set at reps_max", () => {
  const out = exerciseTickPayloads({
    date: "2026-12-12", dayKey: "d1", exercise: BENCH, weightLb: 135, done: true,
  });
  assert.equal(out.length, 4);
  assert.deepEqual(out[0], {
    date: "2026-12-12", day_key: "d1", exercise: "Bench Press",
    set_no: 1, weight: 135, reps: 8, done: 1,
  });
  assert.equal(out[3].set_no, 4);
  assert.ok(out.every((p) => p.done === 1 && p.weight === 135 && p.reps === 8));
});

test("untick keeps weights, done=0; timed exercise uses duration_seconds", () => {
  const out = exerciseTickPayloads({
    date: "2026-12-12", dayKey: "d3", exercise: PLANK, weightLb: null, done: false,
  });
  assert.equal(out.length, 3);
  assert.ok(out.every((p) => p.done === 0 && p.weight === null && p.reps === 45));
});

test("reps falls back to reps_min, then null", () => {
  const minOnly = exerciseTickPayloads({
    date: "2026-12-12", dayKey: "d1", done: true, weightLb: 50,
    exercise: { name: "Curl", sets: 1, reps_min: 10 },
  });
  assert.equal(minOnly[0].reps, 10);
  const none = exerciseTickPayloads({
    date: "2026-12-12", dayKey: "d1", done: true, weightLb: null,
    exercise: { name: "Carry", sets: 2 },
  });
  assert.equal(none[0].reps, null);
});

test("done state: all sets done = ticked, partial = not", () => {
  const saved = new Map([[1, { done: 1 }], [2, { done: 1 }], [3, { done: 0 }], [4, { done: 1 }]]);
  assert.equal(countDoneSets(BENCH, saved), 3);
  assert.equal(isExerciseDone(BENCH, saved), false);
  saved.set(3, { done: 1 });
  assert.equal(isExerciseDone(BENCH, saved), true);
  assert.equal(isExerciseDone(BENCH, new Map()), false);
  assert.equal(isExerciseDone({ name: "X", sets: 0 }, new Map()), false);
});

test("prefill takes the first logged weight among today's sets", () => {
  const saved = { 2: { weight: 95 }, 1: { weight: null } };
  assert.equal(prefillWeightLb(BENCH, saved), 95);
  assert.equal(prefillWeightLb(BENCH, {}), null);
  assert.equal(prefillWeightLb(BENCH, null), null);
});
